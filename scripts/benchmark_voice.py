"""Measure local speech recognition on a fixed subset of the FLEURS test split.

Run from the faibots checkout on Windows after npm run build:whisper.
Only --download fetches data. Never reads the user's model folder or microphone.
FLEURS, Google, CC BY 4.0. https://huggingface.co/datasets/google/fleurs
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import statistics
import struct
import subprocess
import sys
import tarfile
import tempfile
import time
import unicodedata
import urllib.request
from array import array

ROOT = Path(__file__).resolve().parents[1]
DATASET = "70bb2e84b976b7e960aa89f1c648e09c59f894dd"
MODELS = "5359861c739e955e79d9a303bcbc70fb988958b1"
# The pinned Arabic archive contains one incomplete WAV (rank 24 by filename hash).
# Exclude only this known source defect before sampling. All other errors are fatal.
EXCLUDED_FROM_POOL = {
    "ar_eg": {"4248701110553593570.wav": "Truncated WAV: 147456 bytes, expected 151550"}
}
FILES = {
    "ar_eg.tsv": ("data/ar_eg/test.tsv", "af9b9aa3f99c39f90e7f8417f10f2f45a7f783441c6a27abfc2c1bededed4af1"),
    "en_us.tsv": ("data/en_us/test.tsv", "74c046239374deeb60fa63f258f907388093a32bcaa3140965f70ef05c79f7ca"),
    "ar_eg.tar.gz": ("data/ar_eg/audio/test.tar.gz", "787dc348725c0924ff58c8e379d4ef41a7e488dc2ab2990a0eba4a063856edb1"),
    "en_us.tar.gz": ("data/en_us/audio/test.tar.gz", "d9c2e37b41aacd41bc283554a0a82b5476b36887049774ecb2819dcaaa55a356"),
    "ggml-base.bin": ("ggml-base.bin", "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe"),
    "ggml-small.bin": ("ggml-small.bin", "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b")
}


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def prepare(cache, download):
    cache.mkdir(parents=True, exist_ok=True)
    for name, (suffix, expected) in FILES.items():
        file = cache / name
        if download and not file.exists():
            prefix = ("ggerganov/whisper.cpp/resolve/" + MODELS if name.endswith(".bin")
                      else "datasets/google/fleurs/resolve/" + DATASET)
            url = f"https://huggingface.co/{prefix}/{suffix}"
            print("Fetching", name, file=sys.stderr)
            with tempfile.TemporaryDirectory(dir=cache) as work:
                part = Path(work) / name
                with urllib.request.urlopen(url, timeout=90) as response, part.open("xb") as output:
                    while block := response.read(1 << 20):
                        if output.tell() + len(block) > 500_000_000:
                            raise ValueError("Unexpected file size")
                        output.write(block)
                if digest(part) != expected:
                    raise ValueError(f"Unexpected download hash for {name}")
                part.rename(file)
        if not file.is_file() or digest(file) != expected:
            raise ValueError(f"Missing or mismatched {name}. Use --download with an empty test directory.")


def words(text):
    # Apply the same normalization to the official transcription and the hypothesis.
    text = unicodedata.normalize("NFC", text).casefold()
    return "".join(" " if unicodedata.category(c).startswith("P") else c for c in text).split()


def distance(reference, observed):
    """Minimum word insertions, substitutions and deletions."""
    costs = list(range(len(observed) + 1))
    for i, word in enumerate(reference, 1):
        row = [i]
        for j, guess in enumerate(observed, 1):
            row.append(min(row[-1] + 1, costs[j] + 1, costs[j - 1] + (word != guess)))
        costs = row
    return costs[-1]


def pcm16(wav, frames):
    # The pinned FLEURS WAVs store 16 kHz mono float32 samples, with a fact chunk.
    if not (len(wav) == 58 + 4 * frames and len(wav) >= 58 and
            wav[:4] == b"RIFF" and struct.unpack_from("<I", wav, 4)[0] == len(wav) - 8 and
            wav[8:16] == b"WAVEfmt " and
            struct.unpack_from("<IHHIIHHH", wav, 16) == (18, 3, 1, 16000, 64000, 4, 32, 0) and
            wav[38:42] == b"fact" and struct.unpack_from("<II", wav, 42) == (4, frames) and
            wav[50:54] == b"data" and struct.unpack_from("<I", wav, 54)[0] == 4 * frames):
        raise ValueError("Unexpected FLEURS recording format")
    samples = array("h", (max(-32768, min(32767, round(x * 32768)))
                          for (x,) in struct.iter_unpack("<f", memoryview(wav)[58:])))
    if sys.byteorder != "little":
        samples.byteswap()
    return samples.tobytes()


def select_recordings(rows, language, count):
    excluded = EXCLUDED_FROM_POOL.get(language, {})
    eligible = [row for row in rows if row[1] not in excluded]
    eligible.sort(key=lambda row: hashlib.sha256(row[1].encode()).digest())
    selected = {"test/" + row[1]: (words(row[3]), int(row[5])) for row in eligible[:count]}
    if len(selected) != count:
        raise ValueError("Insufficient distinct recordings")
    return selected


def clips(cache, language, count):
    rows = (cache / (language + ".tsv")).read_text(encoding="utf-8").splitlines()
    selected = select_recordings([row.split("\t") for row in rows], language, count)
    audio = {}
    with tarfile.open(cache / (language + ".tar.gz"), "r|gz") as archive:
        for entry in archive:
            if entry.name in selected and entry.isfile():
                reference, frames = selected[entry.name]
                if entry.name in audio or not reference or not 8000 <= frames <= 480000:
                    raise ValueError("Invalid test example")
                audio[entry.name] = pcm16(archive.extractfile(entry).read(), frames)
    if audio.keys() != selected.keys():
        raise ValueError("Missing test example")
    return [(name, ref, audio[name]) for name, (ref, _) in selected.items()]


def invoke(helper, args, pcm=b""):
    start = time.perf_counter_ns()
    result = subprocess.run([helper, *args], input=pcm, stdout=subprocess.PIPE,
                            timeout=90, check=True, creationflags=subprocess.CREATE_NO_WINDOW)
    elapsed = (time.perf_counter_ns() - start) / 1e6
    return json.loads(result.stdout), round(elapsed, 2)


def summarize(samples):
    times = sorted(s["ms"] for s in samples)
    total = sum(s["words"] for s in samples)
    errors = sum(s["edits"] for s in samples)
    return dict(clips=len(times), words=total, edits=errors, wordErrorPercent=round(100 * errors / total, 2),
                medianMs=round(statistics.median(times), 2), p95Ms=times[math.ceil(.95 * len(times)) - 1],
                audioSeconds=round(sum(s["frames"] for s in samples) / 16000, 2),
                empty=sum(s["empty"] for s in samples), samples=samples)


def measure(cache, runtime, count):
    # Check both languages before starting even one timed model invocation.
    groups = {language: clips(cache, language, count) for language in ("en_us", "ar_eg")}
    baseline = runtime / "faibots-whisper.exe"
    helper = runtime / "faibots-whisper-avx2.exe" if invoke(baseline, ["--cpu"])[0]["avx2"] else baseline
    result = dict(dataset=DATASET, models=MODELS, helper=helper.name, sha256=digest(helper),
                  harness=digest(Path(__file__)), processor=os.getenv("PROCESSOR_IDENTIFIER"), os=platform.version(),
                  method="Fixed language. Time includes process start, model load and decoding. Excludes capture, download and hash verification.",
                  excludedFromPool=EXCLUDED_FROM_POOL, results={})
    for language, recordings in groups.items():
        runs = {"base": [], "small": []}
        for i, (name, reference, audio) in enumerate(recordings):
            # Alternate the order to avoid always giving one model the first run.
            for model in (list(runs) if i % 2 == 0 else list(reversed(runs))):
                data, ms = invoke(helper, [cache / f"ggml-{model}.bin", language[:2]], audio)
                hypothesis = words(data["text"])
                runs[model].append(dict(name=name, frames=len(audio) // 2, words=len(reference),
                                        edits=distance(reference, hypothesis), empty=not hypothesis, ms=ms))
            print(f"{language} {i + 1}/{count}", file=sys.stderr)
        result["results"][language] = {model: summarize(rows) for model, rows in runs.items()}
    return result


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("cache", type=Path, help="Dedicated benchmark directory")
    cli.add_argument("--runtime", type=Path, default=ROOT / "node_modules/.cache/faibots-whisper/runtime")
    cli.add_argument("--download", action="store_true", help="Fetch missing test data and models (about 1.17 GB)")
    cli.add_argument("--count", type=int, default=20, help="Clips per language, 1 to 100")
    args = cli.parse_args()
    if not 1 <= args.count <= 100:
        cli.error("Choose 1 to 100 clips per language")
    prepare(args.cache, args.download)
    print(json.dumps(measure(args.cache.resolve(), args.runtime.resolve(), args.count), indent=2))
