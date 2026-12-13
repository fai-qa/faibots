# Talk to fai on Windows

Open a direct chat with **fai** in the main app. Make sure the chat has a model. Click the microphone beside the attachment controls to open **Talk to fai**. Voice starts off, including after upgrading from the old Windows dictation preview.

## Choose how to transcribe

**Local Whisper** is the default. It’s free and processes audio on your computer. Pick a model, then choose **Enable voice**. The first use needs an internet connection to download that model. Watch the progress bar or choose **Cancel download**. Use **Retry download** to start again. No account, separate installer or Windows dictation language pack is needed.

| Model | Download | When to use it |
| --- | --- | --- |
| Faster · base | 148 MB | Start here for quick messages or an older PC. |
| Higher accuracy · small | 488 MB | Try this for Arabic, accents or names. It takes longer and uses more memory. |

The model is ready when the download passes verification. It stays in the app’s data folder under `voice-models`. Both models can stay installed. Switch between them using the arrow next to the microphone, then **Save**. Changing models downloads only a missing or damaged model. After setup you can dictate offline. Sending a message can still require a connection to your chat model.

**OpenAI** is optional. Select it, enter your own OpenAI API key and save. This uses [gpt-transcribe](https://developers.openai.com/api/docs/guides/speech-to-text) and needs internet access. Each completed recording goes to OpenAI when you release the shortcut, before you review the text. API charges can apply even if you discard the transcript. This uses a separate key from chat and does not use a Codex sign-in. The key is protected by Windows on this device. Choose **Forget key** to remove it. Switching to Local Whisper stops cloud transcription. faibots never switches to OpenAI automatically.

**Speech language** starts on **Auto · mixed speech**. For English and Arabic in the same message, pause about a second when switching languages. Names can be spelled phonetically and quick language switches may be missed or translated. If you speak only one language, choosing **English** or **Arabic** can help.

## Speak, review and listen

1. Focus the message box. Hold **Ctrl+Space** or the microphone. Choose **F8** in **Voice settings** if another program uses that shortcut.
2. Speak when **Listening** appears. The level bar should move with your voice. Keep holding while you pause. Release when finished. Keep messages under 30 seconds, as longer holds are discarded.
3. Read the text, edit mistakes and choose **Send to fai** or press Enter. **Shift+Enter** adds a line. **Esc** discards the preview. Check names, numbers and important instructions even when the text looks confident.
4. Keep the chat in front to hear the reply. **Esc**, **Stop readout** or another hold interrupts playback. Stopping readout leaves the chat task running. Use the ordinary **Stop** button to stop the task.

**Send on release** starts off. If enabled for Local Whisper, short or uncertain recordings still open for review. Confidence is an estimate and errors can slip through. OpenAI transcripts always open for review.

**Read replies aloud** starts on. A matching Windows desktop voice is needed for playback only. People nearby may hear the answer. Turn this off for private conversations. Long answers start with an excerpt. Code, project-specific content and some likely secrets stay on screen. Replies with five or more consecutive digits, including digits separated by spaces or punctuation, also stay on screen. These safeguards can miss sensitive details.

## Privacy and controls

- There is no wake word or global listener. Only a hold in the active direct chat opens the microphone. **Esc**, switching windows, leaving the chat or moving focus to search cancels capture. A recording already sent to OpenAI cannot be recalled.
- faibots keeps recordings and unsent previews in memory. The local model download contacts Hugging Face for the weights. Voice preferences are saved on this device. **Turn off voice** disables the shortcut and capture. It keeps downloaded models and any saved key.
- Sending adds text to the chat with the usual context and permissions. Chat receives no recording. Drafts, attachments and reply selections stay separate. [How connections handle data](CONNECTIONS.md#your-credentials-and-data)

## Troubleshooting

| What happens | What to try |
| --- | --- |
| The microphone is unavailable | Open the main Windows app and a direct chat with fai. Connect a chat model, finish the current turn and clear any draft or attachment. |
| The bar stays flat | Check your hardware mute switch and **Windows Settings → System → Sound → Input**. Check **Privacy & security → Microphone** and allow desktop apps to use the microphone. |
| The download stops | Check internet access and free disk space. Retry or choose the smaller download. A cancelled or interrupted file cannot be used as a model. |
| A local engine is missing | Repair or reinstall the official Windows x64 build. The engine must be present in the app’s resources. |
| The words are wrong | Wait for **Listening**, move closer, choose a language or try the higher accuracy model. Review the text before sending. |
| OpenAI rejects the request | Check your API key, access and billing. Choose Local Whisper to stay offline. |
| The reply is silent | Check the readout switch, output volume and installed Windows voice for the reply language. Protected replies stay on screen. |

## Developer verification

Build the app and native helpers as described in [Packaging](PACKAGING.md). Use a disposable profile. The desktop smoke test needs a foreground Windows session, a local English readout voice and access to the model host and public test recordings.

```powershell
npm run build:whisper
npm run build
npm test -- src/main/voice src/main/secrets/vault.test.ts src/renderer/src/components/voice
$env:FAIBOTS_SMOKE_ASAR = (Resolve-Path 'dist/win-unpacked/resources/app.asar').Path # omit for a source build
node tests/windows-voice-smoke.cjs
```

The test feeds hash-checked [human digit recordings](https://github.com/Jakobovski/free-spoken-digit-dataset) into a virtual microphone, uses a loopback chat fixture and mutes playback. It checks cancellation, retry, the level meter, review, sending, readout and focus changes. The installer job compares the extracted helpers with the build and runs real recognition with an empty PATH. The hosted test does not use a personal microphone or a paid API key.

The main process verifies the model’s SHA-256 before publishing a download and on first use in a fresh session. It rechecks the file identity, size and timestamps before each use. A change or insufficient file metadata requires another full check. The verification cache stays in memory. Redirected Windows profiles can use UNC paths. If your model lives on a network share, that share must be reachable for local recognition.

Audio reaches the local helper over standard input. Only the selected cloud engine builds an in-memory WAV for OpenAI. The Windows Core Audio mute query runs only after a quiet hold. Windows PowerShell and SAPI handle optional reply playback. If either is blocked, transcription and typed chat remain available.
