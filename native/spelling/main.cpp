// Private pipe, one word per line. All paths are relative to the fixed resource
// directory. No settings, file names or executable commands from the renderer.
#include <hunspell.hxx>
#include <iostream>
#include <memory>
#include <string>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::unique_ptr<Hunspell> english, arabic;
    for (std::string line; std::getline(std::cin, line);) {
        if (line.size() < 3 || line.size() > 258 ||
            (line[0] != 'e' && line[0] != 'a') ||
            (line[1] != '.' && line[1] != '?')) return 1;
        bool ar = line[0] == 'a';
        auto& dict = ar ? arabic : english;
        if (!dict) {
            dict = std::make_unique<Hunspell>(ar ? "ar.aff" : "en_US.aff", ar ? "ar.dic" : "en_US.dic");
            if (!dict->spell(ar ? "مدرسة" : "school")) return 2;
        }
        auto word = line.substr(2);
        if (dict->spell(word)) {
            std::cout << '+';
        } else {
            std::cout << '-';
            if (line[1] == '?') {
                int count = 0;
                for (const auto& correction : dict->suggest(word)) {
                    if (correction.find_first_of("\r\n\t") != std::string::npos) continue;
                    std::cout << '\t' << correction;
                    if (++count == 6) break;
                }
            }
        }
        std::cout << std::endl;
    }
}
