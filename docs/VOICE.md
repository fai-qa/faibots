# Talk to fai on Windows

Open your direct chat with **fai** and make sure it has a model. Select the microphone beside the attachment controls. Choose a Windows speech language, review the two switches, then select **Enable voice**. Voice starts off.

1. Hold **Ctrl+Space** or press and hold the microphone. If another program uses that shortcut, choose **F8** in **Voice settings**.
2. Wait for **Listening**. Speak a short message, then let go. The microphone stops immediately.
3. Check the text, edit any mistakes and choose **Send to fai** or press Enter. **Shift+Enter** adds a line. **Esc** discards the draft.
4. Keep the chat in front to hear fai's answer. Press **Esc**, choose **Stop readout** or start another recording to interrupt playback.

The arrow beside the microphone opens **Voice settings**. **Turn off voice** removes the shortcut and disables the microphone button until you enable voice again.

## Choose what happens on release

**Send on release** is off by default. Turn it on to send a confident transcription immediately. If Windows is less certain, fai still asks you to review the text. Recognition can get names, numbers or instructions wrong even with high confidence. Leave review on for important requests.

**Read replies aloud** is on by default when a matching local voice is available. People nearby can hear the reply. Turn this off for private conversations. Long answers start with a short excerpt. Code, project-specific content and some possible credentials stay on screen. Replies with five or more digits in a row, even across spaces or punctuation, also stay on screen. This can include dates. These checks cannot identify every sensitive detail.

## What stays on your device

- The microphone opens only during a hold in the active direct chat. There is no wake word or system-wide shortcut. Group chats, other bots and the desktop companion do not listen.
- Use the shortcut in the message box. Moving focus to search, Find, Details or another window cancels recording or readout, as does pressing **Esc**. Recordings are discarded at 30 seconds. After sending, **Stop readout** leaves the chat task running. Use the ordinary **Stop** control to interrupt the task and cancel its readout.
- Windows desktop speech processes the audio locally. faibots keeps recordings and unsent voice previews in memory. It remembers your voice preferences on this device. Voice requires no separate account or speech service.
- **Sending** adds the text to your chat and sends it to your selected model with the usual context and permissions. The microphone recording is excluded. Existing typed drafts, attachments and reply selections stay separate. [How connections handle data](CONNECTIONS.md#your-credentials-and-data)

## If it doesn't work

| What you see | What to check |
| --- | --- |
| No microphone button | Use the main Windows app and open a direct chat with fai. |
| Voice is unavailable in this chat | Connect a model, finish the current turn and send or clear any typed draft or attachment. |
| No desktop speech language | Check **Windows Settings → Time & language → Speech**. Only installed languages available to Windows desktop dictation appear. Language availability varies by PC. |
| Microphone access denied | Check **Settings → Privacy & security → Microphone** and desktop app access. Check **System → Sound → Input** for the active microphone. |
| Your default microphone is muted | Unmute the input with your microphone key or under **Windows Settings → System → Sound → Input**. Hold to talk again. faibots never changes your mute setting. |
| I couldn’t hear you | Check your headset’s mute switch, the selected input and its level. Try **Start test** in the microphone’s Windows sound settings. |
| No words or wrong words | Wait for **Listening**, select the correct language and try a short sentence in a quiet room. |
| I can speak but hear no reply | Check **Read replies aloud**, the selected language's desktop voice and Windows sound output. Readout stops after a two-minute wait or when the chat loses focus. The written reply remains available. |
| Windows speech could not start | The app uses Windows PowerShell and System.Speech. If your organization blocks them, use typed chat or ask your administrator. |

## Developer checks

The Windows-only preload exposes five functions to the main frame. The main process runs fixed PowerShell source embedded in `out/main/index.js` without a shell wrapper or profile. Speech requests use standard input, a 15-second timeout and a bounded response. Both the installer and the portable build use the existing `out/**` packaging rule. No loose speech scripts or external speech downloads are needed.

Only after releasing a quiet recording does faibots check the current default input through Windows Core Audio. This read-only check takes no audio, stops after three seconds and reports a mute only if Windows confirms it. A hardware switch may be invisible to Windows. An unavailable check, including a blocked PowerShell compiler, leaves the usual quiet-input guidance in place. Set `FAIBOTS_TEST_MIC_STATE=1` to exercise the native query on a PC with a default input.

Run the focused suite with `npm test -- src/main/voice src/renderer/src/components/voice`. To exercise native recognition and synthesis on a PC with an English (United States) desktop recognizer and voice, use the existing [Windows test runtime](PACKAGING.md#check-the-production-build) after building.

```powershell
$env:FAIBOTS_VOICE_LOOPBACK = '1'
npm test -- src/main/voice/windows-speech.test.ts
node tests/windows-voice-smoke.cjs
```

The first test passes synthesized samples back into the recognizer in memory. The desktop check uses a disposable profile, a virtual microphone stream, muted Web Audio and a local model fixture. It needs the test window in front while exercising the shortcut. These checks leave physical microphone quality, speaker output and recognition of individual voices for device testing.
