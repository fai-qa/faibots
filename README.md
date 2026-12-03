<p align="center">
  <img alt="faibots: Your AI team. One conversation. With fai, the floating open-frame companion." src="docs/media/faibots-fai-hero.svg" width="100%">
</p>

<p align="center">
  <a href="https://github.com/fai-qa/faibots/actions/workflows/windows-checks.yml"><img alt="Windows checks" src="https://github.com/fai-qa/faibots/actions/workflows/windows-checks.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/github/license/fai-qa/faibots?color=2868F0&labelColor=222222"></a>
  <a href="https://github.com/fai-qa/faibots/releases"><img alt="latest release" src="https://img.shields.io/github/v/release/fai-qa/faibots?include_prereleases&color=2868F0&labelColor=222222"></a>
  <img alt="platform: Windows" src="https://img.shields.io/badge/platform-Windows-2868F0?labelColor=222222">
</p>

# faibots

**Keep the AI you already use. Give the work to a team.**

A Windows desktop app for putting specialist bots to work in one conversation. Start with **fai** or create a group to research a question, build an app, review code and run tests. Follow the bots' exchanges and open the result inside faibots. Use your eligible Codex/ChatGPT sign-in, a supported API connection or a compatible local model. Choose the role, context and tools each bot can use.

[Website and demo](https://fai-qa.github.io/faibots/) · [Download for Windows](https://github.com/fai-qa/faibots/releases/latest) · [Marketplace](https://fai-qa.github.io/faibots/#marketplace) · [Documentation](https://fai-qa.github.io/faibots/#docs)

## Download

The app is Windows x64 only. Open the [latest release](https://github.com/fai-qa/faibots/releases/latest) and open **Assets**.

1. Download `faibots-Setup-<version>.exe`. A portable ZIP is also in Assets if you do not want an installer. Use `faibots-windows-x64-<version>.zip`, not GitHub's Source code (zip).
2. Run the installer. The file is unsigned, so Windows SmartScreen can warn you. Choose **More info**, then **Run anyway**.
3. Open the app. For the ZIP, extract the entire archive and run `Open faibots.cmd`. Keep the `app` folder beside the launcher.

Check the download with `Get-FileHash -Algorithm SHA256` and the matching line in `SHA256SUMS.txt` from the same release.

The app runs on your PC. Chats, bot profiles and settings are stored on your computer, with no faibots account to create. Use your existing Codex sign-in, your own API provider or a compatible local model. Prompts and selected context go to the model you choose; connected tools receive the data needed for their actions.

## What you can do

| Start with a goal | Work toward a useful result |
| --- | --- |
| **Build a small team** | Give a developer, researcher, reviewer or QA engineer its own role and model. Chat directly or bring bots into a group. |
| **Let fai coordinate** | Review proposed specialists, follow their assignments and open their exchanges to see what contributed to the answer. |
| **Open the output** | Build a self-contained webpage, interactive app or visual report. Interact with it inside faibots, inspect the code and save the HTML. |
| **Keep project context** | Organize selected sources in a Library and save reviewed results as Pages in the project's Space. |
| **Choose access** | Connect MCP tools, set permissions and review actions that require approval. |
| **Bring your work apps** | Browse apps by category, follow a setup guide and use your own Composio sign-in. Authorize each service you need separately. |
| **Share a useful answer** | Ask for a summary, select completed messages, edit the text and copy or save Markdown. Nothing is published automatically. |
| **Reuse what works** | Add reviewed marketplace recipes, keep instructions as skills and run repeat tasks as routines. Scheduled routines need the app to stay open. |

The [capability guide](docs/CAPABILITIES.md) also covers recipe import and export, skill reviews, activity, meeting notes, local plugin bundles and screen capture. Availability depends on your model, enabled tools and permissions.

## Meet fai

fai is your main bot and the floating companion you see across faibots. Its open frame and blue eyes give the app a familiar face while you work. In the desktop app, its pose follows activity such as waiting, processing and writing. On the website, its gaze responds to your pointer on supported devices.

The larger app avatar is rendered in 3D, with a lightweight vector version at smaller sizes and when 3D is unavailable. Motion respects your system's reduced-motion setting. You can use your own image through fai's avatar editor. The character complements the faibots logo; it does not replace it.

For developers, see the [character component and integration notes](src/renderer/src/components/avatar/fai/README.md). The renderer and motion source are included in this repository. The character and other brand assets retain the terms in [Notice](NOTICE.md).

## See it in action

[Watch the 84-second team demo](https://fai-qa.github.io/faibots/assets/proof/faibots-field-supply-demo.mp4) · [Try the repaired Field Supply shop](https://fai-qa.github.io/faibots/assets/proof/field-supply-repaired.html)

**One broken shop. Three bots. A working result.** Nova repaired a fictional shop's cart while Rook reviewed the code and Pixel independently ran the eight unchanged tests. The baseline had three failures; the repaired core passed all eight. Rook also found two usability bugs: quantity changes lost keyboard focus, and cart updates erased an unfinished discount code. Nova fixed those and produced an interactive HTML preview.

The recording shows the real group, edit approval, bot exchange, test result and corrected shop inside faibots. Apply SAVE10 to a $48 cart and the total becomes $43.20; changing quantity recalculates the discount.

The 84-second video is an edited, time-compressed source-build run using an existing Codex sign-in. It includes operator follow-ups, an app-adapter correction included in 1.0.2 and a fix after testing the preview. It is not a speed benchmark. [Demo scope and setup](https://fai-qa.github.io/faibots/#docs/methodology).

Try a small build, research, review or testing task of your own. We are looking for our first five outside testers: [tell us the first confusing step](https://github.com/fai-qa/faibots/issues/new) and whether you kept a useful result. Please leave private notes and credentials out of public feedback.

## Quick start

Get the Windows x64 app from [Releases](https://github.com/fai-qa/faibots/releases).

- **Installer:** run the release's `faibots-Setup-<version>.exe`, then open faibots.
- **Portable ZIP:** extract the entire archive and run `Open faibots.cmd`. Keep the `app` folder beside the launcher. The launcher uses a separate preview profile; use the installer for website-to-app links.

The current release is unsigned, so Windows may show a publisher warning. Bring your own model connection; provider charges and plan limits apply. You do not need Git or Node.js to use the packaged app.

Continue with [Start with fai](#start-with-fai), or open the [documentation](https://fai-qa.github.io/faibots/#docs) for provider setup, marketplace imports and output guides.

Use your existing Codex sign-in with an eligible ChatGPT plan, a supported API provider, or a compatible local model. Your plan's availability and usage limits apply; API usage is billed separately. Local models need a running compatible server. Choose a connection for each bot in its Profile. See [connection options](https://fai-qa.github.io/faibots/#docs/models), [privacy and data](https://fai-qa.github.io/faibots/#docs/privacy), and [support and updates](https://fai-qa.github.io/faibots/#docs/support).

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

Browse the [marketplace](https://fai-qa.github.io/faibots/#marketplace), choose a role and review its instructions. Select **Add to faibots** to open the installed app, review the import and choose **Create bot from recipe**. Assign a model in the new bot's **Profile** before chatting.

The catalogue currently contains eight original starter recipes. Imports create local bots; they do not run a task or connect an account. If the browser cannot open the app, use **Add it another way → Download recipe JSON**, then **Profile → Import recipe**. This also supports the portable app. See the [marketplace guide](docs/CAPABILITIES.md#add-a-marketplace-bot).

## Connect your work apps

Open **Settings → Apps & connections → Discover apps**. Search by app or task, or choose a category such as Communication, Documents or Planning. Each guide explains what the app adds and gives you a starter request.

The Composio option uses **your own account** through browser sign-in. A ready connection means faibots can reach Composio; Gmail, Slack, Drive and other services still need their own authorization. Availability, permissions and plan limits come from Composio and the services you connect. Custom MCP connections and imports remain available under **Advanced setup**. See the [connection guide](docs/CONNECTIONS.md).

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
