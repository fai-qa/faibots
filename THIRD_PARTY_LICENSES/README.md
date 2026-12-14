# Third-party notices

- **Local Whisper** uses [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and multilingual [OpenAI Whisper](https://github.com/openai/whisper) models. The engine ships with the app. The selected model downloads separately. See the [voice licenses and source revisions](../native/whisper/LICENSE-whisper.txt) included in `resources/voice`.
- **Offline spelling** uses [Hunspell](https://github.com/hunspell/hunspell) and [US English and Arabic dictionaries](https://github.com/LibreOffice/dictionaries). Windows packages include the original Hunspell source archive, dictionary source files and license texts in `resources/spelling`. See [the spelling notice](../native/spelling/NOTICE.txt) for upstream revisions and credits.

- **Agent Trail (Clean)** by affectUI is integrated into the proposal workflow and chat. Its source file carries the affectUI Pro notice and remains under the [affectUI Pro license](https://www.affectui.com/license).
- **Approval Card (Clean)** by affectUI is integrated into chat approvals. Its source file carries the affectUI Pro notice and remains under the [affectUI Pro license](https://www.affectui.com/license).
- **Agent Graph (Clean)** by affectUI is integrated into the group overview map. Its source file carries the affectUI Pro notice and remains under the [affectUI Pro license](https://www.affectui.com/license).
- **Thinking Loader (Clean)** by affectUI is integrated into the chat activity line under the [included MIT license](affectui-MIT.txt).
- **Tool Call Card (Clean)** by affectUI is integrated into chat tool calls under the [included MIT license](affectui-MIT.txt).
- **unpdf** reads PDF text on the device. Its package includes its MIT license and the licenses for its bundled PDF.js and image decoders in `dist/licenses/`. The Windows distribution includes those files under `resources/app.asar.unpacked/node_modules/unpdf/`.

- **docx** and **PptxGenJS** create Word and PowerPoint files locally. Windows distributions include their MIT notices and notices for dependencies including **fflate**, **JSZip** (used under MIT) and **pako**.

Packages in `package-lock.json` retain their own licenses. See the packages' notices when preparing a binary distribution.
