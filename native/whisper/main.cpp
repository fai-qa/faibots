#include "whisper.h"
#include "json.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fcntl.h>
#include <filesystem>
#include <fstream>
#include <intrin.h>
#include <io.h>
#include <memory>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace {
constexpr size_t max_bytes = 30 * WHISPER_SAMPLE_RATE * sizeof(int16_t);

// Probe from the baseline executable before launching the optional /arch:AVX2
// build. Match MSVC's companion instruction sets and the OS vector save state.
bool supports_fast_cpu() {
    int regs[4]{};
    __cpuid(regs, 0);
    if (regs[0] < 7) return false;
    __cpuid(regs, 1);
    constexpr int sse = (1 << 0) | (1 << 9) | (1 << 19) | (1 << 20) | (1 << 23); // through SSE4.2, POPCNT
    constexpr int avx = (1 << 12) | (1 << 26) | (1 << 27) | (1 << 28) | (1 << 29); // FMA, XSAVE, OSXSAVE, AVX, F16C
    if ((regs[2] & (sse | avx)) != (sse | avx)) return false;
    if ((_xgetbv(0) & 6) != 6) return false; // XMM and YMM
    __cpuidex(regs, 7, 0);
    constexpr int bmi_and_avx2 = (1 << 3) | (1 << 5) | (1 << 8); // BMI1, AVX2, BMI2
    if ((regs[1] & bmi_and_avx2) != bmi_and_avx2) return false;
    __cpuid(regs, static_cast<int>(0x80000000u));
    if (static_cast<unsigned>(regs[0]) < 0x80000001u) return false;
    __cpuid(regs, static_cast<int>(0x80000001u));
    return (regs[2] & (1 << 5)) != 0; // LZCNT
}

int reply(const std::string & text, double confidence) {
    const auto json = nlohmann::json{{"text", text}, {"confidence", confidence}}.dump();
    return std::fwrite(json.data(), 1, json.size(), stdout) == json.size() ? 0 : 1;
}

// Purely lexical. The main process supplies a verified model under the user's
// profile, which Windows may redirect to a file share. Never resolve a relative
// path against the helper's working directory or accept raw device namespaces.
std::filesystem::path model_path(std::wstring value) {
    std::replace(value.begin(), value.end(), L'/', L'\\');
    const bool unc = value.rfind(L"\\\\", 0) == 0;
    if (!unc && (value.size() < 3 || value[1] != L':' || value[2] != L'\\' ||
        !((value[0] >= L'A' && value[0] <= L'Z') || (value[0] >= L'a' && value[0] <= L'z')))) return {};

    std::wstring_view rest(value);
    rest.remove_prefix(unc ? 2 : 3);
    for (int index = 0; ; ++index) {
        const auto end = rest.find(L'\\');
        const auto part = rest.substr(0, end);
        if (part.empty() || part == L"." || part == L".." || part.back() == L' ' ||
            (part.back() == L'.' && !(unc && index == 0)) ||
            part.find_first_of(L":*?\"<>|") != part.npos ||
            std::any_of(part.begin(), part.end(), [](wchar_t c) { return c < 32; })) return {};

        std::wstring name(part);
        for (auto & c : name) if (c >= L'a' && c <= L'z') c -= L'a' - L'A';
        if (unc && index == 1 && (name == L"PIPE" || name == L"MAILSLOT" || name == L"IPC$")) return {};
        if (!unc || index >= 2) {
            // DOS devices remain reserved with an extension, such as NUL.bin.
            if (const auto dot = name.find(L'.'); dot != name.npos) name.resize(dot);
            while (!name.empty() && name.back() == L' ') name.pop_back();
            if (name == L"CON" || name == L"CONIN$" || name == L"CONOUT$" || name == L"AUX" ||
                name == L"PRN" || name == L"NUL") return {};
            if (name.size() == 4 && (name.compare(0, 3, L"COM") == 0 || name.compare(0, 3, L"LPT") == 0) &&
                std::wstring_view(L"0123456789¹²³").find(name.back()) != part.npos) return {};
        }
        if (end == rest.npos) {
            if (unc && index < 2) return {}; // server, share and a file are required
            break;
        }
        rest.remove_prefix(end + 1);
    }
    if (std::filesystem::path(value).extension() != L".bin") return {};
    // The native helper has no longPathAware manifest. Add an extended prefix
    // only after validating all components, including separators and dot names.
    if (value.size() >= 260) return unc ? L"\\\\?\\UNC\\" + value.substr(2) : L"\\\\?\\" + value;
    return value;
}

// Use the wide path directly without a conversion through a code page.
whisper_context * load(const std::filesystem::path & path) {
    std::ifstream model(path, std::ios::binary);
    if (!model) return nullptr;
    whisper_model_loader loader{
        &model,
        [](void * file, void * output, size_t size) {
            auto & input = *static_cast<std::ifstream *>(file);
            input.read(static_cast<char *>(output), size);
            return static_cast<size_t>(input.gcount());
        },
        [](void * file) { return static_cast<std::ifstream *>(file)->eof(); },
        [](void * file) { static_cast<std::ifstream *>(file)->close(); }
    };
    auto params = whisper_context_default_params();
    params.use_gpu = false;
    return whisper_init_with_params(&loader, params);
}

// Whisper picks one language per decode. In auto mode re-detect after a long
// pause, keeping the complete audio on either side and bounding total passes.
constexpr size_t frame = WHISPER_SAMPLE_RATE / 50; // 20 ms
std::vector<size_t> boundaries(const std::vector<int16_t> & pcm, bool automatic) {
    std::vector<double> rms;
    for (size_t i = 0; i + frame <= pcm.size(); i += frame) {
        double power = 0;
        for (size_t j = i; j < i + frame; ++j) power += double(pcm[j]) * pcm[j];
        rms.push_back(std::sqrt(power / frame));
    }
    if (rms.size() < 5) return {};
    auto sorted = rms;
    std::sort(sorted.begin(), sorted.end());
    const double floor = sorted[sorted.size() / 10];
    // Reject silence, steady background and clicks before loading the model.
    if (sorted[sorted.size() - 5] < std::max(8.0, 2 * floor)) return {};
    if (!automatic) return {pcm.size()};

    const double quiet = std::max(4.0, 2 * floor);
    std::vector<std::pair<size_t, size_t>> gaps;
    size_t previous = 0;
    for (size_t i = 0; i < rms.size();) {
        if (rms[i] > quiet) { ++i; continue; }
        const size_t begin = i;
        while (i < rms.size() && rms[i] <= quiet) ++i;
        if (i - begin < 38 || begin < previous + 25 || i + 25 > rms.size()) continue;
        gaps.emplace_back(i - begin, (begin + i) / 2 * frame);
        previous = i;
    }
    std::sort(gaps.rbegin(), gaps.rend());
    std::vector<size_t> ends;
    for (const auto & gap : gaps) {
        ends.push_back(gap.second);
        if (ends.size() == 2) break;
    }
    std::sort(ends.begin(), ends.end());
    ends.push_back(pcm.size());
    return ends;
}

struct Transcript {
    std::string text;
    double confidence = 1;
    int language = -1;
};

// Repeated phrases can be a decoder loop even when token scores look good.
// Keep the exact transcript available for editing, but require review.
bool repetitive(const std::string & text) {
    constexpr auto separators = " \t\r\n.,!?;:";
    std::vector<std::string_view> words;
    for (size_t pos = 0; (pos = text.find_first_not_of(separators, pos)) != std::string::npos;) {
        const auto end = text.find_first_of(separators, pos);
        words.push_back(std::string_view(text).substr(pos, end - pos));
        pos = end;
    }
    for (size_t span = 1; span <= 24 && span * 2 <= words.size(); ++span) {
        const auto length = span < 3 ? 3 * span : 2 * span;
        for (size_t i = 0; i + length <= words.size(); ++i) {
            if (std::equal(words.begin() + i, words.begin() + i + length - span, words.begin() + i + span)) return true;
        }
    }
    return false;
}

bool transcribe(whisper_context * ctx, const char * language, const std::vector<float> & samples, Transcript & result) {
    auto params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.language = language;
    params.translate = false;
    params.n_threads = static_cast<int>(std::clamp(std::thread::hardware_concurrency(), 1u, 6u));
    params.print_timestamps = params.print_realtime = params.print_progress = false;
    params.suppress_nst = true;
    params.temperature_inc = 0; // No retries with increasingly random output.
    if (whisper_full(ctx, params, samples.data(), static_cast<int>(samples.size())) != 0) return false;

    std::string text;
    double & confidence = result.confidence;
    const int detected = whisper_full_lang_id(ctx);
    if (samples.size() < WHISPER_SAMPLE_RATE || (result.language != -1 && result.language != detected)) {
        confidence = std::min(confidence, 0.5);
    }
    result.language = detected;
    for (int i = 0; i < whisper_full_n_segments(ctx); ++i) {
        // Retain every phrase. Use the weakest segment's geometric mean over
        // text tokens only, with a ceiling for possible silence or poor tokens.
        double sum = 0;
        int count = 0;
        for (int j = 0; j < whisper_full_n_tokens(ctx, i); ++j) {
            if (whisper_full_get_token_id(ctx, i, j) >= whisper_token_eot(ctx)) continue;
            const double p = whisper_full_get_token_p(ctx, i, j);
            if (!std::isfinite(p) || p < 0 || p > 1) return false;
            if (p < 0.2) confidence = std::min(confidence, 0.5);
            sum += std::log(std::max(p, 1e-10));
            ++count;
        }
        const double silence = whisper_full_get_segment_no_speech_prob(ctx, i);
        if (!std::isfinite(silence) || silence < 0 || silence > 1) return false;
        confidence = std::min({confidence, 1 - silence, count ? std::exp(sum / count) : 0.0});
        text += whisper_full_get_segment_text(ctx, i);
    }
    const auto start = text.find_first_not_of(" \t\r\n");
    if (start == std::string::npos) {
        confidence = 0; // Another phrase may still be usable for review.
    } else {
        if (!result.text.empty()) result.text += ' ';
        result.text += text.substr(start, text.find_last_not_of(" \t\r\n") - start + 1);
    }
    return true;
}
}

int wmain(int argc, wchar_t ** argv) try {
    if (argc == 2 && std::wstring(argv[1]) == L"--cpu") {
        std::puts(supports_fast_cpu() ? R"({"avx2":true})" : R"({"avx2":false})");
        return 0;
    }
    if (argc != 3) return 1;
    const std::wstring option(argv[2]);
    const char * language = option == L"en" ? "en" : option == L"ar" ? "ar" : "auto";
    if (option != L"en" && option != L"ar" && option != L"auto") return 1;
    const auto path = model_path(argv[1]);
    if (path.empty()) return 1;
    if (_setmode(_fileno(stdin), _O_BINARY) < 0) return 1;

    // One extra byte distinguishes an exact 30 second recording from overflow.
    std::vector<int16_t> pcm(max_bytes / sizeof(int16_t) + 1);
    const auto bytes = std::fread(pcm.data(), 1, max_bytes + 1, stdin);
    if (std::ferror(stdin) || bytes < WHISPER_SAMPLE_RATE / 2 || bytes > max_bytes || bytes % 2) return 1;
    pcm.resize(bytes / sizeof(int16_t));
    const auto ends = boundaries(pcm, option == L"auto");
    if (ends.empty()) return reply("", 0);

    whisper_log_set([](ggml_log_level, const char *, void *) {}, nullptr);
    std::unique_ptr<whisper_context, decltype(&whisper_free)> ctx(load(path), whisper_free);
    if (!ctx) return 1;
    Transcript result;
    size_t start = 0;
    for (const size_t end : ends) {
        // Limit gain independently so a loud phrase cannot drown out a quiet one.
        int peak = 1;
        for (size_t i = start; i < end; ++i) peak = std::max(peak, std::abs(int(pcm[i])));
        const float gain = std::clamp(8192.0f / peak, 1.0f, 80.0f) / 32768.0f;
        std::vector<float> samples(end - start);
        for (size_t i = start; i < end; ++i) samples[i - start] = pcm[i] * gain;
        if (!transcribe(ctx.get(), language, samples, result)) return 1;
        start = end;
    }
    if (repetitive(result.text)) result.confidence = std::min(result.confidence, 0.5);
    return reply(result.text, result.confidence);
} catch (...) {
    // Do not log model paths, audio, tokens, or transcripts.
    return 1;
}
