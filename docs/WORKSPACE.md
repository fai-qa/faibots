# Your faibots workspace

Version 1.2 brings specialist bots, app connections and plugin bundles together in **Marketplace**. You can try a draft with your own model, keep the result in a dashboard or Library, and reuse a workflow for the next job.

## Start with a marketplace bot

1. In **Settings → Models & providers**, connect and test your preferred model. **Default model for new bots** sets the starting choice. To try a report before connecting a model, open **Dashboard → Import CSV → Load sample data**. The preview selects the four Doha rows and shows 196 of 200 planned deliveries (98%). You can change the filter before publishing. [Weekly delivery walkthrough](client-kit/README.md)
2. Open **Marketplace → Bots**. Search by job or choose **Business User**, **Vibe Coder** or **Product Strategist**. Select **Review bot**, read its instructions and permissions, and choose **Create bot with sample draft** when offered. Edit the draft and send it when ready. **Create bot** opens the new bot without the draft.
3. For a coding task, try “Build a self-contained page with a counter and show me the working preview.” In **Settings → Permissions**, choose **Review actions** to approve file changes and previews in chat. Open the finished preview, click the counter to check it, and choose **Save HTML** for an offline copy.

## Choose the model for a chat

Open the model control in a bot’s chat. Select an enabled provider, search its model list and choose **Use this model**. In a group, choose the member first. Your choice applies to that bot’s future replies across its chats.

Open **More options** for effort and speed when your model supports them, or to enter a custom model ID. **Provider default** uses the provider’s own setting. To add a connection, open **Settings → Models & providers**.

## Choose a permission mode

| Workspace mode | What happens |
| --- | --- |
| **Configured tools** | Uses the existing tool settings and workspace rules. This is the default for existing profiles. |
| **Review actions** | Asks before file changes, commands, delegating work or using a connected tool, including changes inside the bot’s workspace. |
| **Explore only** | Allows permitted reads and discussion. File changes, commands, delegation and connected tools are blocked. |

For one specialist, open its **Tools** tab and choose **Bot permission mode**. The stricter workspace or bot mode applies. Individual tool settings are kept when you switch. Choose **Use workspace mode** to remove the bot-specific choice.

A pending approval shows the active permission mode. Select it to open **Settings → Permissions**. On a browser request, review the proposed action, such as opening a site, selecting a filter or submitting text. **Allow once** applies to that call. **Deny** leaves the action undone.

To add public documentation, a work account or a plugin to that bot, follow [Connect your work apps](CONNECTIONS.md).

## Arrange the sidebar

Open **All modules** beside the Workspace heading. Toggle a pin or select a module name to open it. **Restore default pins** restores all eight workspace shortcuts. An unpinned module stays available through **All modules** or **Ctrl+K**. Pin choices are saved locally.

## Find your settings

Select **Settings** in the sidebar or press **Ctrl+,**. Search for a preference or select a section. The workspace sidebar stays available. **Back** or **Esc** takes you to the conversation or page you came from. **Codex account** opens Models & providers directly.

![Settings open inside the faibots workspace](media/workspace-settings-light.png)

[View Settings in the dark theme](media/workspace-settings-dark.png)

## Try it with a short brief

For a first run, use this fictional input.

> North Gate can deliver on Tuesday at 10 AM. West Gate can deliver on Wednesday at noon. We need the shipment by Tuesday evening. The operations lead must confirm the pickup location.

1. Open **Settings → Models & providers**. Connect a provider and assign a model to the bot that will read the brief. For ChatGPT, choose the Codex route and check the account. If sign-in is needed, follow the displayed Codex command and finish the official browser sign-in. In Models & providers, **Default model for new bots** sets the starting route. Each bot’s profile can choose its own.
2. Open **Workflows** and choose **Use brief template**. Select the bots for the summary and the action list. Save the workflow, enter the brief and run it. Each bot gets the input selected for its step.
3. Read the output at the review step. Approve the handoff when the date and owner are correct. The run history keeps the result and links back to the chat that produced it.
4. Open **Dashboard → Create with a bot**. Ask for a note naming the delivery deadline and the remaining decision. Review the draft in chat, send it and approve the card action if prompted. The resulting card links to that conversation.

![A workflow in faibots waiting at a review step](media/workspace-workflow.png)

## Reuse a workflow

Start with a blank canvas or pick a template for a brief, urgent request or reviewed handoff. Select a step in the diagram to edit it. Duplicate a saved definition to try a variation. Export a workflow to share its steps, or import one, review the prompts and choose the bots that will run it. A folder keeps related workflows together. **Pause new runs** lets the current run finish while preventing another from starting.

![Four starting points in the faibots workflow gallery](media/workspace-templates.png)

## Schedule a delivery review

Open **Schedule**, choose the bot and click the plus on the date you want. Name the routine, enter its instructions, choose **Once**, and set the time. Week and Month show its name and time. Select the date to see its agenda, or use **Upcoming routines** to edit it. After execution, open the recorded run to read the result in the bot’s conversation. The calendar displays your computer’s time zone. Keep faibots running at the scheduled time.

![A one-time delivery review in the faibots weekly calendar](media/workspace-calendar.png)

## Keep a result in sight

A dashboard card can show a note, a number with a unit, a chart, or live workspace activity. Use **Add card** to enter a value yourself. To create a chart from a conversation, give the bot the figures and say what the axes mean. For the chart below, ask for grouped bars comparing four weeks of planned deliveries (40, 48, 52, 60) and actual deliveries (38, 46, 54, 58). Ask for a separate attainment card. It should show 196 out of 200, or 98%. Use the arrow keys on the chart to inspect each week, or expand **Chart values** for a table. Use bars, lines or areas for comparisons and trends. Use a donut to show how parts contribute to one total. A bot-authored card is a saved result. Follow its source chat to request a revision. Live activity cards update from the workspace.

![A dashboard chart created through a faibots conversation](media/workspace-dashboard.png)

**Refresh** reloads the board, its live workspace feeds and any linked CSV charts. Activity, upcoming runs and usage also update after relevant workspace events. Under **Import CSV**, use **Link a CSV file** to keep a chart connected to a file on this computer. While the dashboard is visible, fai checks the file once a minute and applies the saved columns, grouping and filters. If the file is missing or the columns have changed, the chart keeps its last successful values and shows the problem.

A **Saved snapshot** keeps the figures last saved by you or a bot. To update a bot’s card, choose **Ask for an update** and send the draft in its source chat. Each published Library report keeps the snapshot you shared.

## Import data and publish a report

Open **Dashboard → Import CSV** to paste data or choose a local file. Pick a category column and up to four numeric series. Choose how to combine repeated categories and filter rows before publishing a chart. Check the matched row count and per-series totals in the preview. Blank measurements stay unavailable. A local CSV import creates a saved chart with its source and transformation details.

Use the type filters or search by title to find cards. **Publish report** opens a page preview with the matching saved cards. Give the report a title, write an optional executive summary and choose the cards to include. **Publish to Library** freezes those values. Later dashboard edits leave that report intact. A bot can also publish its own saved cards from its current chat using the workspace permission prompt.

**Library** collects published reports, saved project Pages and supported file outputs. Open a report to download one self-contained HTML page with its figures and readable data tables. Open the HTML in your browser to print or save a PDF. The Library is local to your workspace.

![Delivery attainment, exceptions and the source chart on the Windows dashboard](media/client-dashboard.png)

[Try the first-dashboard client kit](client-kit/README.md) · [دليل التقرير بالعربية](client-kit/quickstart-ar.md)

## When a bot needs your input

A bot can ask a question while it works. Pick an option or write your own answer in the conversation. The answer goes back to the waiting bot so it can continue the same task. A tool permission prompt is a separate decision about what the bot may do.

![Answering an agent’s question in a faibots conversation](media/workspace-question.png)

The Windows companion shows fai and the current activity at the screen edge. Drag the character to either edge at a comfortable height. With fai focused, use **Alt+Left/Right** to switch edges, **Alt+Up/Down** to move vertically, or **Alt+Home** to center its height. Its dock position is saved.

Click fai to read the compact conversation, reply or answer a pending question. **Open full chat** returns to the main workspace and **+** starts a new chat. After a reply preview fades, fai stays available until you dismiss it. In **Settings → Background & routines**, switch **Reply previews on the desktop** or **Desktop activity companion** on or off. The companion follows your app theme.

![A completed reply beside the fai character on Windows](media/workspace-companion.png)

![Reading and replying beside the floating fai character in the dark theme](media/workspace-companion-chat.png)

![Answering a question beside the character in the light theme](media/workspace-companion-question-light.png)

[View the light chat](media/workspace-companion-chat-light.png) · [View the dark question prompt](media/workspace-companion-question.png)

## Find activity and upcoming work

| Open | What you can do |
| --- | --- |
| Threads | Search bot and group conversations, filter unread threads, or open task activity and follow a handoff. |
| Schedule | Choose a bot, create a routine and browse its planned runs in your local time zone. Select a date to review the agenda and recorded runs. Open an existing routine to change its cadence. |
| Analytics | Filter by bot and period to inspect usage by day, model or bot. Token totals depend on what the provider reports. |
| Codex account | Read the account status and the allowance windows reported by the signed-in local Codex harness. A reset applies to the provider’s window. Workspace analytics cover activity recorded by faibots. |
| Marketplace | Review a bot’s instructions, sample task and permissions. Open Apps to connect services, Plugins for local plugins, and Skills to choose what a bot can do. |
| Help | Find the relevant workspace guide, release notes, downloads and issue tracker. |

Scheduled runs require faibots to be running. Configure tray behavior in **Settings → Background & routines**. Workflows support text handoffs, conditions and human review. Inspect the recorded output before using it with a client. Each client uses their own provider account and permissions.

## Download

The Windows x64 installer and portable ZIP are available with SHA-256 checksums. The Windows installer is unsigned. [Download faibots](https://github.com/fai-qa/faibots/releases/latest)
