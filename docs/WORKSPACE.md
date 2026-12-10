# Your faibots workspace

Use your Windows workspace to turn a recurring job into a workflow, keep the result on a dashboard and see which bot did the work. Version 1.1 introduces these views alongside your existing bots, projects and chats.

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

## Import data and publish a report

Open **Dashboard → Import CSV** to paste data or choose a local file. Pick a category column and up to four numeric series. Choose how to combine repeated categories and filter rows before publishing a chart. Check the matched row count and per-series totals in the preview. Blank measurements stay unavailable. A local CSV import creates a saved chart with its source and transformation details.

Use the type filters or search by title to find cards. **Publish report** opens a page preview with the matching saved cards. Give the report a title, write an optional executive summary and choose the cards to include. **Publish to Library** freezes those values. Later dashboard edits leave that report intact. A bot can also publish its own saved cards from its current chat using the workspace permission prompt.

**Library** collects published reports, saved project Pages and supported file outputs. Open a report to download one self-contained HTML page with its figures and readable data tables. Open the HTML in your browser to print or save a PDF. The Library is local to your workspace.

![Delivery attainment, exceptions and the source chart on the Windows dashboard](media/client-dashboard.png)

[Try the first-dashboard client kit](client-kit/README.md) · [دليل التقرير بالعربية](client-kit/quickstart-ar.md)

## When a bot needs your input

A bot can ask a question while it works. Pick an option or write your own answer in the conversation. The answer goes back to the waiting bot so it can continue the same task. A tool permission prompt is a separate decision about what the bot may do.

![Answering an agent’s question in a faibots conversation](media/workspace-question.png)

The activity line names the current action when the runtime reports it, such as saving a dashboard card. The Windows desktop companion shows the fai character at the screen edge. It follows the Light, Dark or System choice in **Settings → Appearance**. Click fai to open the compact conversation, read its latest reply, send a message or answer a pending question. Use **Open full chat** when you need the main workspace. After a reply preview fades, the character stays available until you dismiss it. In **Settings → Background**, you can switch off reply previews or the desktop companion.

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
| Marketplace | Review a bundled recipe before importing it. Open Apps to connect services and Skills to choose what a bot can use. |
| Help | Find the relevant workspace guide, release notes, downloads and issue tracker. |

Scheduled runs require faibots to be running. Configure tray behavior in **Settings → Background**. Workflows support text handoffs, conditions and human review. Inspect the recorded output before using it with a client. Each client uses their own provider account and permissions.

## Download

The Windows x64 installer and portable ZIP are available with SHA-256 checksums. The Windows installer is unsigned. [Download faibots](https://github.com/fai-qa/faibots/releases/latest)
