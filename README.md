<p align="center">
  <img alt="faibots: Your AI team. One conversation. With fai, the floating open-frame companion." src="docs/media/faibots-fai-hero.svg" width="100%">
</p>

# faibots

Your AI team. One conversation.

faibots is a Windows x64 desktop app for working with a team of specialist bots. Connect a model you already use, or start offline with a document, spreadsheet, presentation or chart.

[Website](https://fai-qa.github.io/faibots/) · [Docs](https://fai-qa.github.io/faibots/#docs) · [Marketplace](https://fai-qa.github.io/faibots/#marketplace) · [Releases](https://github.com/fai-qa/faibots/releases)

<p align="center">
  <a href="https://github.com/fai-qa/faibots/actions/workflows/windows-checks.yml"><img alt="Windows checks" src="https://github.com/fai-qa/faibots/actions/workflows/windows-checks.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="Apache-2.0 license" src="https://img.shields.io/badge/license-Apache--2.0-2868F0?labelColor=222222"></a>
  <a href="https://github.com/fai-qa/faibots/releases/latest"><img alt="latest stable release" src="https://img.shields.io/github/v/release/fai-qa/faibots?color=2868F0&labelColor=222222"></a>
  <img alt="platform: Windows" src="https://img.shields.io/badge/platform-Windows-2868F0?labelColor=222222">
</p>

[![faibots 1.3.0 demo showing the Dashboard and a connected product launch workflow](docs/media/faibots-dashboard-workflows-v1-3.gif)](https://fai-qa.github.io/faibots/assets/proof/faibots-dashboard-workflows-v1-3.mp4)

[Download faibots for Windows](https://github.com/fai-qa/faibots/releases/latest) · [Watch the workflow demo](https://fai-qa.github.io/faibots/assets/proof/faibots-dashboard-workflows-v1-3.mp4) · [Try the delivery example](docs/client-kit/README.md)

This GIF shows faibots 1.3.0. The launch in it is fictional. Build a workflow on the canvas, add an approval and test a saved step with sample input. [Try it with a short delivery brief](docs/WORKSPACE.md#try-it-with-a-short-brief)

Your chosen model receives your messages and the context included with them. When a bot calls a connected service, that service receives the data used in the action. [Connection permissions and data](docs/CONNECTIONS.md#your-credentials-and-data)

## What you can do

| Start with a goal | Work toward a useful result |
| --- | --- |
| **Build a small team** | **Separate roles in one conversation.** Give a developer, researcher, reviewer or QA engineer its own role and model. Chat directly or bring bots into a group. [Add or import a bot](docs/CAPABILITIES.md#share-or-import-a-bot) |
| **Let fai coordinate** | **Review the plan before work starts.** Review proposed specialists and follow their assignments. Pin a live task board on the Dashboard to answer questions or accept finished work. [When a bot needs your input](docs/WORKSPACE.md#when-a-bot-needs-your-input) |
| **Open the output** | **See the page before you save it.** Build a self-contained webpage, interactive app or visual report. Interact with it inside faibots, inspect the code and save the HTML. [Preview a page](docs/CAPABILITIES.md#preview-a-page-or-visual-report) |
| **Keep project context** | **Keep sources and reviewed pages together.** Organize selected sources in a Library and save reviewed results as Pages in the project's Space. [Library and reports](docs/WORKSPACE.md#import-data-and-publish-a-report) |
| **Choose access** | **Approve the sensitive step.** Connect MCP tools, set permissions and review actions that require approval. [Permission modes](docs/WORKSPACE.md#choose-a-permission-mode) |
| **Bring your work apps** | **Use an account you already have.** Connect supported apps directly through MCP, use Composio where offered, or add your team’s own server. [Connection guide](docs/CONNECTIONS.md) |
| **Automate a handoff** | **Repeat a reviewed sequence.** Arrange bot tasks, decisions and app actions on the workflow canvas. Use a manual start or receive an event from another local app. [How to connect steps](docs/WORKSPACE.md#reuse-a-workflow) |
| **Share a useful answer** | **Copy only the text you reviewed.** Ask for a summary, select completed messages, edit the text and copy or save Markdown. Nothing is published automatically. [Summary and share](#keep-the-conversation-manageable) |
| **Reuse what works** | **Run a saved task again.** Add reviewed marketplace bots, keep instructions as skills and run repeat tasks as routines. Scheduled routines need the app to stay open. [Routines](docs/CAPABILITIES.md#retry-a-routine-task) |
| **Review a delivery or team report** | **Check the figures, then publish.** Chart a local CSV, check the figures and publish a fixed report to your Library. [Try the weekly delivery example](docs/client-kit/README.md) |
| **Understand model usage** | **See what this workspace used.** Open **Analytics** to see turns, token counts, errors and any USD costs your providers reported for this workspace. [Read usage](docs/WORKSPACE.md#read-workspace-usage-in-analytics) |

The [capability guide](docs/CAPABILITIES.md) also covers sharing and importing bots, skill reviews, activity, meeting notes, local plugin bundles and screen capture. Availability depends on your model, enabled tools and permissions.

## More ways to work with fai

- **Write in English and Arabic together.** Right-click an underlined word for suggestions or choose **Learn Spelling**. Both dictionaries work locally. Remove saved words in **Settings → General → Personal dictionary**.
- **Ask someone outside the chat.** Type `@`, choose a specialist and review its brief and files. Use `$` to choose an assigned skill or `/` to find an action or saved workflow. [Try a reviewed assignment](#ask-a-specialist)
- **Make a file without an account.** Type `/file` for [Word, Excel, PowerPoint or PDF](docs/OFFICE-EXPORT.md). Export [charts and diagrams](docs/VISUAL-EXPORT.md) as PNG or SVG, or include them in a document or presentation. [PowerPoint example](#examples)
- **Talk to fai.** Enable [push-to-talk](docs/VOICE.md) in a direct chat and hold **Ctrl+Space**. Local Whisper runs on your computer after a one-time model download. Optional OpenAI transcription uses your own API key and may incur charges.
- **Check and resume work.** See missing values and stale data before publishing a report. Reopen the exact workflow run from **Threads → Task activity**. A failed database upgrade or interrupted restore now has a [recovery path](docs/PACKAGING.md#database-ownership-during-upgrades).

New specialists start without connector access. Review grants in the bot's profile. Your local display name stays off model requests by default. Keep private names, file paths and sensitive data out of anything you choose to send.

## What's new in 1.3.4

- **Follow the work in chat.** When a tool needs your permission, you still get a request. After you allow it, the chat shows the work in progress. Expand a declined request to see the details.
- **Read a direct answer without the repeated question.** A reply to your last message usually stands on its own. Quotes still help you follow group conversations, handoffs and replies to earlier messages.
- **Set up your first chat.** Open fai and choose **Set up a model** to connect an account or choose a local model. The details panel stays out of the way on a fresh profile. Existing preferences are preserved.
- **Find a starting point.** Help groups related tasks together. Dashboard previews show sample charts before you add one. If part of Marketplace fails to load, you can retry it and keep browsing the rest.

## Also available since 1.3.3

- **Reach fai without leaving your work.** Choose **View → Show fai on desktop → Always**. Click fai when it says **Ready** to open a compact chat, even with the main window minimized. **During activity** remains the default. Choose **Off** to hide it.
- **Start a separate conversation.** Choose **+** in the popup. Sending the first message saves a new chat with only fai under **Groups**. Press **Esc** before sending to cancel without creating a chat. [Desktop controls and privacy](docs/WORKSPACE.md)
- **Follow a message through the app.** See [how faibots routes a request, checks tools and handles long chats](docs/ARCHITECTURE.md). The [Windows benchmarks](docs/BENCHMARKS.md) explain how to repeat the tests.

## Also available since 1.3.2

- **Find apps and plugins together.** Open **Marketplace → Plugins & apps** to search 29 services, the local Browser and five built-in plugins. Browse offline, filter by category or search by task.
- **Set up Composio once.** Open its own plugin, review bot access and sign in. Approve each app separately. If you already use Composio, you can keep your saved connection.
- **Go straight to the right account.** Open a service in your browser or follow its [connection guide](docs/CONNECTIONS.md). Google Docs and Stripe now have direct setup. Each service still needs your permission before a bot can use it.
- **Manage a plugin's connections.** Open an installed bundle and select the connection you want to review. Return to the same bundle when you're done.
- **Upgrade older workspaces with fewer disk writes.** faibots applies pending database changes in one transaction on a separate copy and checks it before replacing the original.

## Quick start

1. **Download and install.** Open the [latest release](https://github.com/fai-qa/faibots/releases/latest), quit faibots from the tray, and run the Setup executable. You can upgrade the installed app in place and keep your existing workspace. For a portable copy, extract the entire ZIP and run `Open faibots.cmd`. [Checksums and the unsigned installer note](#download)
2. **Connect a model in Settings.** Open **Settings → Models & providers**, choose **Add provider**, connect a provider you already use, and press **Test**. Choose its model on **Profile** for fai. [Model setup](#start-with-fai)
3. **Give fai a task.** Ask fai for a result in chat. When a new bot is needed, review its role and model before it starts. [Example task](#start-with-fai)

You do not need Git or Node.js to use the packaged app. [Setup guide](https://fai-qa.github.io/faibots/#docs) · [Website](https://fai-qa.github.io/faibots/)

## Download

The app runs on Windows x64. Open the [latest release](https://github.com/fai-qa/faibots/releases/latest) and choose the installer or portable ZIP from Assets.

- **Install or update.** Quit faibots from the tray and run the Setup executable. You can upgrade the installed app in place. Keep your existing workspace.
- **Portable.** Extract the entire ZIP and run `Open faibots.cmd`. Keep the `app` folder beside it. The portable app uses a separate workspace.

These downloads are unsigned. Windows may show a warning. Use the official GitHub release and compare your file with its [SHA-256 checksums](https://github.com/fai-qa/faibots/releases/latest/download/SHA256SUMS.txt) before opening it. For example, run the following in PowerShell in the folder containing the 1.3.4 installer.

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\faibots-Setup-1.3.4.exe
```

[Installation help](https://fai-qa.github.io/faibots/#docs/getting-started) · [Website](https://fai-qa.github.io/faibots/)

In the desktop app, open **Settings → About → Check for updates** to compare your installed version with the latest stable GitHub release. If a newer version is available, choose **View update** to open the release page and download the Windows installer or portable ZIP.

For chat, connect Codex with an eligible ChatGPT account, use a supported API provider or connect a compatible local model. Hosted providers apply their own prices and limits.

## Examples

### Create a PowerPoint deck with /file

1. In a chat, type `/file` and choose **Create a file → New PowerPoint presentation**. You can also press **Ctrl+K** and search for PowerPoint.
2. Choose **Use example** and edit the outline. Start each section with `## ` followed by a heading.
3. Choose **Review contents**, check the text, then choose **PowerPoint** under **Save as**. Save before closing the editor. The file draft is temporary.

Use `/export` to select existing chat messages instead. Review private information before saving or sharing any output. [Word, Excel, PowerPoint and PDF](docs/OFFICE-EXPORT.md)

## Meet fai

fai is your main bot and the floating companion you see across faibots. Its open frame and blue eyes give the app a familiar face while you work. In the desktop app, its pose follows activity such as waiting, processing and writing. On the website, its gaze responds to your pointer on supported devices.

The fai character identifies the Windows app, installer, shortcuts and tray icon. Larger avatars use 3D when available. Smaller icons use a vector rendering, and motion respects your system’s reduced-motion setting. You can choose your own image in fai’s avatar editor.

For developers, see the [character component and integration notes](src/renderer/src/components/avatar/fai/README.md). The renderer and motion source are included in this repository. The character and other brand assets retain the terms in [Notice](NOTICE.md).

## Ask a specialist

1. [Connect a model](#start-with-fai) for fai and choose a default for new bots. In chat, type `/marketplace`, choose **Marketplace** and search for **Business User**. Review the bot and choose **Create and return to chat**.
2. Type `@`, select Business User and choose **Assign a task**. Write “We delivered 196 of 200 orders. Check the percentage and suggest one next step.”
3. Type a space, then `$`. Select **prepare-decision-brief** for Business User. Press Enter to review the task, the expected answer and the files you want that specialist to receive.
4. Choose **Send requests**. Open the request in the original chat to check progress and read the result. The delivery rate is 98%. Check the four-order shortfall against the source before acting.

The coordinator receives your original message and attachments. Each specialist gets its own reviewed brief and checked files, with its existing memory and tool permissions. Asking a specialist does not permanently add it to the conversation. Each bot may use a separate model turn.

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

Open **Marketplace → Plugins & apps**. Search by name or task, such as “overdue invoices” or “draft replies”. Choose **+** to review an app or plugin. You can browse offline. Connecting a service or installing a bundle takes a separate step.

For a first connection, choose **Microsoft Learn → Connect and check tools** to search public documentation. Notion, Linear and Stripe offer browser sign-in. GitHub and Google Workspace require scoped tokens for their direct connections. Figma Desktop uses its local server. Composio users authorize each service separately. [Connection guide](docs/CONNECTIONS.md)

Connect your own model account after installation. The connection guide explains local credential storage, browser sign-in and which data goes to each provider. [Credentials and data](docs/CONNECTIONS.md#your-credentials-and-data)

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

For local spelling and voice in a source checkout, run `npm run build:spelling` and `npm run build:whisper` after installing dependencies. See [Windows build prerequisites](docs/PACKAGING.md#prerequisites). Windows downloads include the native engines.

Model availability and sign-in depend on your provider. For the exact source behind a published download, use the commit or tag named in that release; the default branch may include newer changes.

## Checks

```powershell
npm run typecheck
npm test
npm run build
```

The desktop app uses Electron. The optional browser UI preview uses example data. Routines require the desktop process to be running. Installers and portable ZIPs are published in [Releases](https://github.com/fai-qa/faibots/releases).

Windows CI also checks the desktop app with fictional data and disposable profiles. It exercises bilingual spelling, reviewed assignments and skills, offline file creation, Marketplace, HTML isolation, workflows and restart recovery. The installer workflow tests upgrades and reopens the app with the same sample workspace. Scripted replies exercise application behavior without measuring a live model's accuracy.

See [Packaging and release checks](docs/PACKAGING.md) for native test commands, installer and ZIP assembly, and the additional checks needed before publishing a build. Test results describe the checked revision and scope, not the quality of every model response.

## Troubleshooting

If Electron exits immediately on Windows, run `npm run prestart` to download the locked runtime. Check that `node_modules/electron/dist` exists, then run `npm run dev` again. Keep sandboxing enabled. [Electron's Windows launch issue](https://github.com/electron/electron/issues/54614)

## Licensing

The fai.qa-owned code and documentation are available under the [Apache License, Version 2.0](LICENSE). The brand assets and the integrated affectUI Pro components (Agent Trail, Approval Card and Agent Graph) keep their separate terms and are not covered by the Apache License. See [Notice](NOTICE.md) and [third-party notices](THIRD_PARTY_LICENSES/README.md).

On Windows, open the `licenses` folder beside `faibots.exe` to read the notices. The portable ZIP also includes them beside its launcher.

See [Contributing](CONTRIBUTING.md) for feedback and changes, and [Security](SECURITY.md) for private vulnerability reports.
