# Packaging and release checks

Build the Windows x64 installer and portable ZIP from the same reviewed source revision. A successful build produces files; release acceptance also requires checking their behavior and identity.

## Prerequisites

- Windows x64 and Node.js 24.20.0, matching the Windows workflows.
- Dependencies installed from the checkout's lockfile with `npm ci`.
- For building the voice and spelling engines, Visual Studio 2022 or 2026 with Desktop development with C++, CMake and the Windows SDK. The build fetches pinned, hash-verified whisper.cpp and Hunspell sources and English and Arabic dictionaries. Installed users need none of these tools.
- Python 3.12 or later for the portable ZIP assembler.
- A clean, reviewed source revision with the intended package version. Use a new version when the distributed application changes; do not overwrite an existing release's tag or binaries.

`npm run prestart` and the development/distribution pre-scripts obtain the locked Electron runtime. The native checks below use an existing executable and disposable data. They do not need a model account or a paid API key.

## Check the production build

`npm run dist` builds all three static x64 helpers automatically. For local development run `npm run build:whisper` once before testing voice. The installer and portable app include both voice helpers and their notice in `resources/voice`, outside the Electron archive. The model download happens on first enablement. See [Voice verification](VOICE.md#developer-verification) for the foreground speech test.

For local spelling, run `npm run build:spelling` before `npm run build`, then `node tests/windows-spelling.cjs`. The helper, unmodified source archive, dictionaries and licenses ship in `resources/spelling`. The build verifies checksums, checks the Windows dependencies and exercises both dictionaries. The smoke test opens the real editor with networking disabled, drives choices on the native menu and checks edits and learned words through restart. The installer check compares every spelling file with the prepared runtime.

Run from the repository root:

```powershell
npm audit --omit=dev --audit-level=moderate
npm audit --audit-level=high
node --test scripts/check-release-content.test.mjs scripts/check-packaged-credentials.test.mjs
node scripts/check-release-content.mjs
npm run typecheck
npm test -- --maxWorkers=1
npm run build:spelling
npm run build
npm run prestart
$env:FAIBOTS_SMOKE_ELECTRON = (Resolve-Path 'node_modules/electron/dist/electron.exe').Path
$env:FAIBOTS_SMOKE_POWERSHELL = (Get-Command pwsh.exe).Source
node tests/windows-spelling.cjs
node tests/windows-desktop-smoke.cjs
node tests/windows-delegation-restart.cjs
node tests/windows-bot-availability.cjs
node tests/windows-composer.cjs
node tests/windows-commands.cjs
node tests/windows-selected-skills.cjs
node tests/windows-marketplace-journey.cjs
node tests/windows-local-documents.cjs
node tests/windows-extension-lifecycle.cjs
node tests/windows-specialist-access.cjs
node tests/windows-result-access.cjs
node tests/windows-workspace-identity.cjs
node tests/windows-project-instructions.cjs
node tests/windows-capabilities.cjs
node tests/windows-html-preview-smoke.cjs
node scripts/windows-marketplace-smoke.cjs
node tests/windows-fai-character-smoke.cjs
node tests/windows-business-ui.cjs
node tests/windows-workspace-smoke.cjs
node tests/windows-companion-smoke.cjs
node tests/windows-theme-smoke.cjs
node tests/windows-titlebar-smoke.cjs
```

Check each command's exit code before continuing. `.github/workflows/windows-checks.yml` also runs dependency audits and release-content checks. It copies the locked Electron runtime into the runner's temporary directory and uses it for the native checks.

The HTML harness starts a loopback model fixture, renders a fictional page, checks local interaction and export, and probes isolation and blocked external requests. The marketplace harness uses synthetic protocol events to check review, cancellation, import and persistence after reopening. Each creates its own temporary profile. The marketplace harness explicitly forbids OS protocol registration. Neither harness establishes real-model quality, installer lifecycle or browser-to-installed-app dispatch.

The Windows app and installer share the fai character used in chat. After changing its silhouette, run `node scripts/make-icon.mjs` to regenerate the checked-in artwork. The packaging check compares the Windows shell icon group at all seven sizes against the source icon.

## Build the installer

```powershell
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
npm run dist -- --publish never
node scripts/check-packaged-credentials.mjs dist/win-unpacked
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
node scripts/check-windows-icons.mjs dist/win-unpacked/faibots.exe "dist/faibots-Setup-$version.exe"
```

`electron-builder.yml` defines the unsigned, per-user NSIS installer at `dist/faibots-Setup-<version>.exe`. It also produces `dist/win-unpacked`, the application used by the portable assembler. `--publish never` prevents the build command from uploading a release.

The `afterPack` hook adds distribution notices. The installer workflow runs `scripts/windows-notices.cjs` against the resulting installer and checks that Authenticode reports `NotSigned`. It tests spelling, document creation and other workflows against the packaged app. Separate Windows jobs exercise a clean installation and upgrades from 1.0.0, 1.1.0, 1.2.0, 1.3.0, 1.3.1, 1.3.2 and 1.3.3 using the same installer. Check every job before staging a release.

The installer workflow and portable assembler also scan the packaged tree, including ASAR payloads and unpacked binaries, for personal profile paths and common credential formats. Failures report paths and rule names without printing matched secret values. The only credential-shaped dependency fixture exception is pinned to its exact path and file hash. This is a release safeguard, not proof against every possible secret format; never copy user-data or provider sign-in directories into build inputs.

The configuration enables Electron fuses for the packaged executable, including ASAR integrity validation and disabling Node runtime/inspection options. These settings do not cover every threat or replace package verification. Keep the app's privileged renderer policy and generated-HTML preview isolation intact.

## Assemble the portable ZIP

Use the `win-unpacked` output from the same build. Replace `<version>` with that build's version and choose a new destination filename:

```powershell
python -B scripts/package-windows-preview.py dist/win-unpacked 'dist/faibots-windows-x64-<version>.zip'
```

The destination directory must exist on the local NTFS volume. The script refuses to replace an existing ZIP, checks required files and notices, includes the capability guide and records the source commit in `Read me.txt`. It prints the completed ZIP's SHA-256 hash.

Users extract the entire archive and run `Open faibots.cmd`. The launcher opens a separate preview profile under `%LOCALAPPDATA%\faibots Preview`, retaining the previous preview profile where supported. It does not move or combine the installed app's profile. Use the installed app for registered marketplace links; the portable app supports recipe-file import.

## Database ownership during upgrades

The app locks its profile before opening SQLite. Keep a single writer throughout startup, backup and restore. On an upgrade it checkpoints committed WAL records, verifies the backup hashes and publishes the main backup last. Reserve room on the profile drive for a backup and a working copy. The local filesystem must support hard links and same-directory replacement, as NTFS does.

All upgrade SQL runs on a private copy. Restore also stages the verified, checkpointed database with the live connection closed. Both operations check integrity and foreign keys, reject outstanding journals and publish with one rename. Reopening after a forced exit uses the complete version at the live filename, discards abandoned working files and retries pending upgrades. SQLite recovers its own live WAL. Never copy old WAL or SHM files onto a restored database.

If startup stops, close other database tools, check disk space and permissions, then retry. If the live file is missing alongside recovery files, keep the whole folder intact for support. The app will not guess which backup to use. These checks cover app crashes and forced exits. Sudden power loss and external concurrent writers require separate validation.

## Qualify the exact artifacts

Before publication, record the source commit, package version, file sizes and SHA-256 hashes of the final installer and ZIP. For example:

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath 'dist/faibots-Setup-<version>.exe'
Get-FileHash -Algorithm SHA256 -LiteralPath 'dist/faibots-windows-x64-<version>.zip'
```

Verify that both distributions contain the intended application and notices. Check the packaged native HTML and recipe-import paths, the installer launch and relevant upgrade path, and persistence after reopening using disposable test data. Check OS protocol dispatch separately from the synthetic marketplace harness; browsers can block app links, so retain the download/import fallback.

Use only explicitly authorized accounts and data for any real-model trial. Label fixture results, real-model observations and authored demonstrations separately in the release notes. A fixture that returns HTML proves the app can handle that input; it does not prove a model generated it.

Publish only after the required review and artifact checks. The release should name its exact source, explain unsigned-preview and provider-cost limits, and include matching checksums. After publication, verify the public tag, asset digests and download links before updating website or documentation version pointers.
