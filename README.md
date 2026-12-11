# faibots

Your AI team. One conversation.

faibots is an open-source (MIT) Windows x64 app. Use a supported AI provider or a local model, and give the work to a team of specialist bots in one conversation.

[![Recorded in a faibots development build with a test model.](docs/media/faibots-demo-film.gif)](https://github.com/fai-qa/faibots/releases/latest)

**New in 1.2** · Start from a specialist’s sample task, connect a work app directly, and choose which actions need your approval. Pin the modules you use and dock fai on either screen edge. [Try the 1.2 workspace guide](docs/WORKSPACE.md#start-with-a-marketplace-bot)

**From a task to work you can use.**

Recorded in a faibots development build with a test model.

Download the latest release from the [Releases page](https://github.com/fai-qa/faibots/releases/latest). [Watch the 33-second film](https://fai-qa.github.io/faibots/assets/proof/faibots-demo-film.mp4)

The installer is unsigned, so Windows SmartScreen may warn you: choose More info, then Run anyway.

Check the SHA-256 against [SHA256SUMS.txt](https://github.com/fai-qa/faibots/releases/latest/download/SHA256SUMS.txt).

Your messages and the context sent with them go to the model provider you choose. They also go to any MCP tools you connect.

Hosted providers' costs and limits apply; local models have no provider bill.

<p align="center">
  <img alt="faibots: Your AI team. One conversation. With fai, the floating open-frame companion." src="docs/media/faibots-fai-hero.svg" width="100%">
</p>

<p align="center">
  <a href="https://github.com/fai-qa/faibots/actions/workflows/windows-checks.yml"><img alt="Windows checks" src="https://github.com/fai-qa/faibots/actions/workflows/windows-checks.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/github/license/fai-qa/faibots?color=2868F0&labelColor=222222"></a>
  <a href="https://github.com/fai-qa/faibots/releases"><img alt="latest release" src="https://img.shields.io/github/v/release/fai-qa/faibots?include_prereleases&color=2868F0&labelColor=222222"></a>
  <img alt="platform: Windows" src="https://img.shields.io/badge/platform-Windows-2868F0?labelColor=222222">
</p>

**Keep the AI you already use. Give the work to a team.**

Build a small app, research a question or improve a draft. Bring specialist bots together in one Windows conversation, with the AI connection you choose. Choose their roles and tools, then keep useful code, research and interactive pages.

Connect Codex with an eligible ChatGPT account, use a supported API provider, or connect a compatible local model.

## Download

The app runs on Windows x64. Open the [latest release](https://github.com/fai-qa/faibots/releases/latest) and choose the installer or portable ZIP from Assets.

1. Run the installer, then open faibots.
2. For the portable version, extract the entire ZIP and run `Open faibots.cmd`. Keep the `app` folder beside it.
3. Connect your model and give your first task to fai.

[Installation help](https://fai-qa.github.io/faibots/#docs/getting-started) · [Website](https://fai-qa.github.io/faibots/)

Connect Codex with an eligible ChatGPT account, use a supported API provider, or connect a compatible local model. Hosted providers' costs and limits apply; local models have no provider bill.

## What you can do

| Start with a goal | Work toward a useful result |
| --- | --- |
| **Build a small team** | Give a developer, researcher, reviewer or QA engineer its own role and model. Chat directly or bring bots into a group. |
| **Let fai coordinate** | Review proposed specialists, follow their assignments and open their exchanges to see what contributed to the answer. |
| **Open the output** | Build a self-contained webpage, interactive app or visual report. Interact with it inside faibots, inspect the code and save the HTML. |
| **Keep project context** | Organize selected sources in a Library and save reviewed results as Pages in the project's Space. |
| **Choose access** | Connect MCP tools, set permissions and review actions that require approval. |
| **Bring your work apps** | Connect supported apps directly through MCP, use Composio where offered, or add your team’s own server. |
| **Share a useful answer** | Ask for a summary, select completed messages, edit the text and copy or save Markdown. Nothing is published automatically. |
| **Reuse what works** | Add reviewed marketplace bots, keep instructions as skills and run repeat tasks as routines. Scheduled routines need the app to stay open. |

The [capability guide](docs/CAPABILITIES.md) also covers sharing and importing bots, skill reviews, activity, meeting notes, local plugin bundles and screen capture. Availability depends on your model, enabled tools and permissions.

## Meet fai

fai is your main bot and the floating companion you see across faibots. Its open frame and blue eyes give the app a familiar face while you work. In the desktop app, its pose follows activity such as waiting, processing and writing. On the website, its gaze responds to your pointer on supported devices.

The larger app avatar is rendered in 3D, with a lightweight vector version at smaller sizes and when 3D is unavailable. Motion respects your system's reduced-motion setting. You can use your own image through fai's avatar editor. The character complements the faibots logo; it does not replace it.

For developers, see the [character component and integration notes](src/renderer/src/components/avatar/fai/README.md). The renderer and motion source are included in this repository. The character and other brand assets retain the terms in [Notice](NOTICE.md).

## Give your next task a team

Bring a project you want to move forward. Ask your team to build a small app, research a question or improve a draft. Keep their work together, review the result and save what you need.

## Quick start

1. [Download faibots for Windows](https://github.com/fai-qa/faibots/releases/latest).
2. Connect a model in **Settings → Models & providers** and choose it in your bot’s **Profile**.
3. Give fai a task, then bring in specialists for the parts you want researched, created or reviewed.

You do not need Git or Node.js to use the packaged app. [Setup guide](https://fai-qa.github.io/faibots/#docs) · [Website](https://fai-qa.github.io/faibots/)

## Start with fai

1. The app opens in your chat with **fai**, the main bot. In **Settings**, open **Models & providers**, choose **Add provider**, connect a provider you already use, and press **Test**. Choose its model on **Profile** for fai.
2. Give fai a job. For example, “Help repair this local app. Ask a developer to fix the bug, a reviewer to check the change and a tester to run the existing tests. Show me what changed and the result.”
3. When a new bot is needed, review its role and model in the approval card. A specialist can use the configured default model or the model already assigned to fai.
4. You can also create bots yourself in **New Bot**, give one a name and a **Label**, and select its model on **Profile**. Open its chat to talk directly to a specialist, or use **New chat** and select both for a group. You can choose several bots in that chat. Reopening the app takes you back to fai.

You can speak to fai in English, Arabic or a mix. A request with a clear answer can finish in one sentence. For a longer job, open the work brief to see the deliverable, checks and assignment limit. If fai needs a decision, choose a suggested answer or type your own, then press **Send answer**. You can update the job while specialists work. A brief can wait for a particular reply, a time or an enabled webhook. Reopening the app restores the brief and checks what happened while it was closed.

When bots work together, select the message count in your chat to read their exchange. Press **Esc** to close it. In a group, choose **Who said what**. Use **Summary & share** to copy or save the messages you pick.

When a work brief has a result you want to keep, choose **Accept result**, then **Save to project**. Open the saved Page in the project's Space. A result based on selected project evidence goes back to that project.

Bots can also produce self-contained webpages and interactive visual reports. Choose **Preview HTML** above an HTML code block to open the result inside faibots, switch between desktop/mobile widths or inspect the code. **Save HTML** exports the page. These previews run locally with external connections blocked; they do not publish the page. See the [capability guide](docs/CAPABILITIES.md#preview-a-page-or-visual-report) for supported content and limits.

Each project has a Library for selected sources and a Space for reviewed Pages. In a search result, open **Compare source lines** to see where selected files agree or disagree. To ask about a search result or an accepted Page, open it, choose **Ask fai**, enter your question and select **Send to fai**. You can test project instructions on two sets of notes before activating them for new project jobs. Use **Reply** on an answer to continue with the same source revision and instructions that the job started with.

A bot’s profile gives you access to its tools, memory, skills and routines. Start a routine manually to check its result before giving it a schedule. Scheduled routines run while the desktop app is open.

Tools and connectors can access additional information according to their permissions.

## Add a bot from the marketplace

Browse the [marketplace](https://fai-qa.github.io/faibots/#marketplace), choose a role and review its instructions. Select **Add to faibots** to open the installed app, choose **Create bot**, or **Create bot with sample draft** to edit its example in chat. Open its **Profile** to review the model before chatting.

Choose a bot for the work you have. Business User turns notes into a decision brief, Vibe Coder builds a small feature, and Product Strategist compares ideas before you invest. Imports create local bots; they do not run a task or connect an account. If a bot is newer than your installed app, or the browser cannot open the app, choose **Download bot file** on its detail page, then **Profile → Import bot** in faibots. Review it and choose **Create bot**. This also supports the portable app. See the [marketplace guide](docs/CAPABILITIES.md#add-a-marketplace-bot).

## Connect your work apps

Open **Marketplace → Apps** or **Settings → Apps & connections → Discover apps**. For a first connection, select **Microsoft Learn → Connect and check tools** to search public documentation. For a reusable set of tools and instructions, open **Marketplace → Plugins** and review an included bundle.

Notion and Linear offer browser sign-in. GitHub and Google Workspace require scoped tokens for their direct connections. Figma Desktop uses its local server. Composio users authorize each upstream service separately. Use **Add MCP server** for your own connector. [Connection guide](docs/CONNECTIONS.md)

The download contains application code and provider clients, **not the developer's Codex subscription, API keys, chats or account profile**. Connect your own model account after installing. OAuth credentials are stored in the local encrypted vault; custom MCP header values are local configuration, so prefer environment-variable references for secrets. A release check scans packaged files for credential formats and profile files before publication.

## Keep the conversation manageable

Use the sidebar button or **Ctrl+B** to collapse and reopen navigation. Settings has a search field for finding controls by app, provider or task.

Choose **Summary & share** in a chat. **Summarize in chat** explicitly sends a request to the selected bot's model and preserves your unsent draft. Select the resulting reply or other completed messages, review and edit the exact text, then **Copy text** or **Save Markdown**. Tool activity, attachments and internal metadata are omitted. Common credential formats are masked, but review business information yourself before sharing the file or text.

## Website and hosting

The public website, marketplace and documentation are live at **[fai-qa.github.io/faibots](https://fai-qa.github.io/faibots/)**, hosted on GitHub Pages from this repository's `gh-pages` branch. Windows installers and portable downloads are hosted in [GitHub Releases](https://github.com/fai-qa/faibots/releases). The desktop app runs on your computer; the website is not a hosted version of your workspace.

## Run from source

For development, use Windows x64, Git and Node.js 24.20.0. Run these commands from a working directory you control:

```powershell
git clone https://github.com/fai-qa/faibots.git
cd faibots
npm ci
npm run dev
```

Model availability and sign-in depend on your provider. For the exact source behind a published download, use the commit or tag named in that release; the default branch may include newer changes.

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
