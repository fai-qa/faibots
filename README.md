<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/faibots-hero-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/media/faibots-hero-light.png">
    <img alt="faibots: AI bots you chat with one-to-one or in a group" src="docs/media/faibots-hero-dark.png" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/fai-qa/faibots/actions/workflows/windows-checks.yml"><img alt="Windows checks" src="https://github.com/fai-qa/faibots/actions/workflows/windows-checks.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/github/license/fai-qa/faibots?color=2868F0&labelColor=222222"></a>
  <a href="https://github.com/fai-qa/faibots/releases"><img alt="latest release" src="https://img.shields.io/github/v/release/fai-qa/faibots?include_prereleases&color=2868F0&labelColor=222222"></a>
  <img alt="platform: Windows" src="https://img.shields.io/badge/platform-Windows-2868F0?labelColor=222222">
</p>

# faibots

A Windows desktop app where you create role-based bots that chat with you and with each other, using your own model provider.

Windows only for now.

Prompts and the context sent with them go to the model provider you pick, and to any MCP tools you connect. If you pick a local OpenAI-compatible server such as Ollama, that model runs on your machine or network.

The app runs on your computer. Your bots can talk to each other, and there's no hosted account to sign up for.

Chat one-to-one or in a group. Run routines. Bring your own model providers and MCP connectors. Chats, bots and settings are stored on your computer.

<p align="center"><img src="docs/media/faibots-demo.gif" width="960" alt="faibots demo: create and name a bot, chat with it one-to-one, put three bots in one group chat, then see what they said to each other. Bot replies in this demo come from a test model."></p>

## Quick start

Get the Windows x64 app from [Releases](https://github.com/fai-qa/faibots/releases).

- **Installer:** run the release's `faibots-Setup-<version>.exe`, then open faibots.
- **Portable ZIP:** extract the entire archive and run `Open faibots preview.cmd`. Keep the `app` folder beside the launcher. The launcher uses a separate preview profile; use the installer for website-to-app links.

The current release is unsigned, so Windows may show a publisher warning. Bring your own model connection; provider charges and plan limits apply. You do not need Git or Node.js to use the packaged app.

Continue with [Start with fai](#start-with-fai), or open the [documentation](https://fai-qa.github.io/faibots/#docs) for provider setup, marketplace imports and output guides.

Use your existing Codex sign-in with an eligible ChatGPT plan, a supported API provider, or a compatible local model. Your plan's availability and usage limits apply; API usage is billed separately. Local models need a running compatible server. Choose a connection for each bot in its Profile. See [connection options](https://fai-qa.github.io/faibots/#docs/models), [privacy and data](https://fai-qa.github.io/faibots/#docs/privacy), and [support and updates](https://fai-qa.github.io/faibots/#docs/support).

## What you can do

Give each bot a role and a model. Talk to one directly, or bring several into a group chat, where they can ask each other for help. You choose which tools and connectors each bot can use, and which actions need your approval.

The [capability guide](docs/CAPABILITIES.md) covers HTML previews, marketplace starters and reviewed bot imports, skill and knowledge review, Activity tags and pull request links, meeting notes, local plugin bundles and window or screen capture.

## Run from source

For development, use Windows x64, Git and Node.js 24.20.0. Run these commands from a working directory you control:

```powershell
git clone https://github.com/fai-qa/faibots.git
cd faibots
npm ci
npm run dev
```

Model availability and sign-in depend on your provider. For the exact source behind a published download, use the commit or tag named in that release; the default branch may include newer changes.

## Start with fai

fai's floating, open-frame face follows its activity in chats. Its larger welcome avatar uses 3D, with a lightweight illustration at smaller sizes. Motion follows your system's reduced-motion preference. Open fai's avatar editor to use your own picture instead.

1. The app opens in your chat with **fai**, the main bot. In **Settings**, open **Models & providers**, choose **Add provider**, connect a provider you already use, and press **Test**. Choose its model on **Profile** for fai.
2. Give fai a job. For example, “Find a bot to edit this product description. If we need an editor, propose one. Bring the revised text back here.”
3. When a new bot is needed, review its role and model in the approval card. A specialist can use the configured default model or the model already assigned to fai.
4. You can also create bots yourself in **New Bot**, give one a name and a **Label**, and select its model on **Profile**. Open its chat to talk directly to a specialist, or use **New chat** and select both for a group. You can choose several bots in that chat. Reopening the app takes you back to fai.

You can speak to fai in English, Arabic or a mix. A request with a clear answer can finish in one sentence. For a longer job, open the work brief to see the deliverable, checks and assignment limit. If fai needs a decision, choose a suggested answer or type your own, then press **Send answer**. You can update the job while specialists work. A brief can wait for a particular reply, a time or an enabled webhook. Reopening the app restores the brief and checks what happened while it was closed.

When bots work together, select the message count in your chat to read their exchange. Open an assignment to see what fai knew about that specialist’s past work on similar jobs when it chose them. Choose **Close chat** or press **Esc** to return to the same place.

When a work brief has a result you want to keep, choose **Accept result**, then **Save to project**. Open the saved Page in the project's Space. A result based on selected project evidence goes back to that project.

Bots can also produce self-contained webpages and interactive visual reports. Choose **Preview HTML** above an HTML code block to open the result inside faibots, switch between desktop/mobile widths or inspect the code. **Save HTML** exports the page. These previews run locally with external connections blocked; they do not publish the page. See the [capability guide](docs/CAPABILITIES.md#preview-a-page-or-visual-report) for supported content and limits.

Each project has a Library for selected sources and a Space for reviewed Pages. In a search result, open **Compare source lines** to see where selected files agree or disagree. To ask about a search result or an accepted Page, open it, choose **Ask fai**, enter your question and select **Send to fai**. You can test project instructions on two sets of notes before activating them for new project jobs. Use **Reply** on an answer to continue with the same source revision and instructions that the job started with.

A bot’s profile gives you access to its tools, memory, skills and routines. Start a routine manually to check its result before giving it a schedule. Scheduled routines run while the desktop app is open.

Tools and connectors can access additional information according to their permissions.

## Checks

```powershell
npm run typecheck
npm test
npm run build
```

The desktop app uses Electron. The optional browser UI preview uses example data. Routines require the desktop process to be running. Installers and portable ZIPs are published in [Releases](https://github.com/fai-qa/faibots/releases).

Windows CI also checks the built desktop runtime with fictional data and disposable profiles. Dedicated native checks cover HTML interaction and isolation, plus reviewed marketplace import and persistence. They require no real model account; synthetic protocol events do not prove browser-to-installed-app dispatch.

See [Packaging and release checks](docs/PACKAGING.md) for native test commands, installer and ZIP assembly, and the additional checks needed before publishing a build. Test results describe the checked revision and scope, not the quality of every model response.

## Troubleshooting

If Electron exits immediately on Windows, run `npm run prestart` to download the locked runtime. Check that `node_modules/electron/dist` exists, then run `npm run dev` again. Keep sandboxing enabled. [Electron's Windows launch issue](https://github.com/electron/electron/issues/54614)

## Licensing

The fai.qa-owned code and documentation are available under the [MIT License](LICENSE). The brand assets and the integrated affectUI Pro components (Agent Trail, Approval Card and Agent Graph) keep their separate terms and are not covered by the MIT license. See [Notice](NOTICE.md) and [third-party notices](THIRD_PARTY_LICENSES/README.md).

On Windows, open the `licenses` folder beside `faibots.exe` to read the notices. The portable ZIP also includes them beside its launcher.

See [Contributing](CONTRIBUTING.md) for feedback and changes, and [Security](SECURITY.md) for private vulnerability reports.
