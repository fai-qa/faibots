# Repeating the Windows measurements

Start with a clean checkout of the version you want to check, Node 24.20.0, Python 3.12+ and Windows x64. Follow the [build prerequisites](PACKAGING.md). The desktop tests use disposable profiles and a loopback model with fixed answers. They need no account, paid service or personal conversation. Keep the reports and temporary profiles out of Git.

## Startup, memory and first reply

```powershell
npm ci
npm run prestart
npm run build
node tests/windows-completed-task-metrics.cjs 1
```

For a release comparison, extract both official portable ZIPs into separate directories. Check each ZIP against its release checksum first. Keep the unpacked files with each archive. Select the two app payloads in the same test shell and use an even number of samples to balance execution order.

```powershell
$env:FAIBOTS_SMOKE_ASAR = (Resolve-Path 'candidate/faibots preview/app/resources/app.asar').Path
$env:FAIBOTS_METRICS_BASELINE = (Resolve-Path 'previous/faibots preview/app/resources/app.asar').Path
node tests/windows-completed-task-metrics.cjs 20
```

The [test](../tests/windows-completed-task-metrics.cjs) prints the path to a JSON report. Each sample launches a fresh Electron process and profile for each task and build. It repeats the task in that process before closing. The next sample reverses the order of the builds. Keep the runtime, machine, power mode and background load comparable. Compare the same task and run position. For each distribution report the sample count, median and 95th percentile (rank rounded up). Inspect paired differences before calling a small change a regression.

- **Startup** runs from the Electron test entry after imports until the main chat has a laid-out, enabled composer. It polls at 25 ms intervals. This excludes operating system launch and work before the fixture starts. A fresh profile does not clear the system disk cache.
- **Memory** is the highest sampled sum of Electron process working sets during the interval, measured in MiB. Sampling starts at the first browser window for startup. Shared pages can be counted twice, and 20 ms sampling can miss short peaks. This excludes the separate model fixture.
- **C00, first reply** measures from the renderer’s send invocation to the expected reply text in a laid-out chat bubble. The [local fixture](../tests/fixtures/desktop-metrics-model.cjs) sends one text chunk. The result includes app work and local transport. It cannot predict an online model’s time to first token or the exact display refresh.
- **C01, read a brief** attaches a file, validates the approval target, approves once, checks a specific budget and pending approval, and verifies that no specialist assignment was added.
- **C15, repair a draft** requires the first attempt to be incomplete. A rerun must finish, save the corrected text in the private project space and retain the expected source hash and passing evaluation.

Changing the fixture can change both the work and the timing. Record the harness revision, app version and SHA-256 values. The optional `--local-release-limits` switch enforces the existing local task and memory budgets. Shared CI checks task outcomes and the measurement path without treating variable runner time as a speed score.

## Local speech

```powershell
npm run build:whisper
python -B scripts/test_benchmark_voice.py
python -B scripts/benchmark_voice.py "$env:TEMP/faibots-speech-test" --download --count 20 > voice-results.json
```

Use a dedicated test folder outside the app profile. The first download is about 1.17 GB. Later runs can omit `--download`. Use `--runtime` with the path to the extracted `app/resources/voice` directory to measure packaged helpers. Only use binaries from a verified distribution or your own build.

The [script](../scripts/benchmark_voice.py) verifies the two multilingual models and the Arabic and US English test archives from [Google FLEURS](https://huggingface.co/datasets/google/fleurs) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). It selects the first N eligible file names per language in ascending SHA-256 order, converts mono 16 kHz float audio to signed 16-bit PCM and alternates model order. Every clip goes to both engines with its language specified. No recordings or transcripts are included in the report.

One Arabic source file in the hash-verified archive is incomplete. `4248701110553593570.wav` ranks 24th and contains 147,456 bytes instead of the 151,550 declared in its header. The script excludes this file before selection and lists it in `excludedFromPool`. A request for 40 Arabic recordings therefore includes the 41st file. Both models receive the same 40 clips. No recognition result affects selection. Other malformed or missing selected inputs stop the run before any timing starts.

- Word error rate is the sum of word insertions, deletions and substitutions divided by the number of reference words. Lower is better. Compare with the dataset’s normalized transcription after NFC normalization, case folding, punctuation replacement and whitespace splitting on both sides. Diacritics and differences in spelling can count. An empty result counts as missing every word.
- Time covers starting a helper, loading its model and decoding one recording. It excludes recording, download, file verification and the later chat reply. Report clip counts, duration and timing separately per language and model.
- This is a sample of read speech. It cannot establish performance for a particular microphone, dialect, mixed-language conversation or speaker. The separate [voice smoke test](VOICE.md#developer-verification) exercises the app controls.

## Long conversations

```powershell
npm test -- src/main/agent/compaction.test.ts src/main/agent/native-engine.test.ts
```

The [48-message test](../src/main/agent/native-engine.test.ts) crosses the native engine’s normal threshold with English and Arabic text. It checks the summary boundary, the exact newest 12 messages delivered to the adapter and the saved transcript. Other cases cover an oversized message, summary failures and a length-error retry keeping six. A scripted summary cannot score a live model’s memory, quality or cost. See [context management](ARCHITECTURE.md#history).

## What an external benchmark would measure

[Microsoft Windows Agent Arena](https://github.com/microsoft/WindowsAgentArena) evaluates agents that control a Windows environment against desktop tasks. The tests here exercise faibots itself and verify specific saved outcomes. They do not run the Arena or score an autonomous Windows operator. Live model evaluations would need a named model, reproducible environment, scoped permissions and a separate cost budget.
