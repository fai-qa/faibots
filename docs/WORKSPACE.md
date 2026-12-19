# Your faibots workspace

Use a specialist bot for a conversation, a workflow for a repeatable handoff, and the Dashboard for figures or work that needs your attention. Published reports live in your Library.

## Start with a marketplace bot

1. In **Settings → Models & providers**, connect and test your preferred model. **Default model for new bots** sets the starting choice. To try a report before connecting a model, open **Dashboard → Import CSV → Load sample data**. The preview selects the four Doha rows and shows 196 of 200 planned deliveries (98%). You can change the filter before publishing. [Weekly delivery walkthrough](client-kit/README.md)
2. Open **Marketplace → Bots**. Search by job or choose **Business User**, **Vibe Coder** or **Product Strategist**. Select the bot to review its instructions and permissions, then choose **Create bot with sample draft** when offered. Edit the draft and send it when ready. **Create bot** opens the new bot without the draft.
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

## Find a bot’s files

In **Settings → Workspace**, choose the bot, select **Copy path** and paste it into File Explorer. A folder appears when the bot first needs it. Existing folders may still have the original handle as their name. New folders have a stable identifier so another bot cannot inherit files by taking an old handle.

Renaming a bot keeps its folder. Changing the workspace location leaves files in the previous location. Choose that location again to get back to them. Copy the path before deleting a bot if you need its files later. Deleting the bot leaves those files on disk. Keep using **Review actions** for sensitive work and check any request for access outside the bot’s folder.

## Arrange the sidebar

Open **All modules** beside the Workspace heading. Toggle a pin or select a module name to open it. **Restore default pins** restores all eight workspace shortcuts. An unpinned module stays available through **All modules** or **Ctrl+K**. Pin choices are saved locally.

## Find your settings

Select **Settings** in the sidebar or press **Ctrl+,**. Preferences contains Appearance. Connections & access contains models, apps, plugins and permissions. Workspace contains background routines, Analytics and the app version under About. Search for a preference and press **Enter** to open the first result. Searching for “billing” leads to the same Analytics page as the sidebar. **Back** or **Esc** returns you from Settings to your previous page.

![Appearance settings in the light theme, with Analytics available in both Settings and the workspace sidebar](media/workspace-settings-light.png)

[View Settings in the dark theme](media/workspace-settings-dark.png)

## Try it with a short brief

For a first run, use this fictional input.

> North Gate can deliver on Tuesday at 10 AM. West Gate can deliver on Wednesday at noon. We need the shipment by Tuesday evening. The operations lead must confirm the pickup location.

1. Open **Settings → Models & providers**. Connect a provider and assign a model to the bot that will read the brief. For ChatGPT, choose the Codex route and check the account. If sign-in is needed, follow the displayed Codex command and finish the official browser sign-in. In Models & providers, **Default model for new bots** sets the starting route. Each bot’s profile can choose its own.
2. Open **Workflows** and choose **Brief to action list** in the template gallery. Select each bot step on the canvas to assign its bot. Choose **Save workflow**, then **Run workflow**. Enter the brief and select **Start run**. Each bot gets the input selected for its step.
3. Read the output at the review step. Approve the handoff when the date and owner are correct. The run history keeps the result and links back to the chat that produced it.
4. Open **Dashboard → Create with a bot**. Ask for a note naming the delivery deadline and the remaining decision. Review the draft in chat, send it and approve the card action if prompted. The resulting card links to that conversation.

![A workflow in faibots waiting at a review step](media/workspace-workflow.png)

## Reuse a workflow

Open a template or start with **Blank canvas**. Select a card to edit it, or drag it to move it. To extend a flow, drag from a card's output port onto an empty spot and release. Search the menu and choose a step. It lands where you dropped the wire. On a condition, start from **Match** or **Otherwise** to extend that path. Press Escape to cancel.

![Adding an approval from a condition output on the workflow canvas](media/workspace-wiring.png)

To insert between two steps, use the **+** on the connecting line. To point a step at an existing destination, connect its output to a later card. **Input source** selects which earlier bot output a task reads. **Fit workflow** brings the whole diagram into view.

Using a keyboard, select an output port and choose **Add connected step**. Search by name, use the arrow keys to choose a step and press **Enter** to add it. With a card focused, **Shift** and an arrow key move it on the canvas.

Choose **Deliver an approved brief** to start with a bot, a review and an app action. On an existing canvas, choose **Add step** and **Use an app**. Select the assigned bot, connection and action. Check the permission label and choose **Use this action**. An app step advances after the tool call succeeds. The run history shows which tool ran. When importing a shared workflow, choose the matching local connection and action before running it. [Connection permissions](CONNECTIONS.md#if-a-connection-fails)

To try one saved step, select its card and choose **Test step**. Enter a sample or choose **Use last input** to load the text this step received in an earlier run. Select **Run this step** when ready. The canvas shows its outcome and the step panel shows its recorded result. Tests use the bot's usual tools and approvals. **Run workflow** executes the complete handoff. After an incoming event has finished, **Use last event** can load its input for a manual run.

Use the **Workflows** menu to switch workflows, open templates or import a definition. **Workflow actions** lets you export, duplicate, organize, pause or delete a saved workflow. **Pause new runs** lets a current run finish.

![Workflow templates with a brief, approval and app delivery example](media/workspace-templates.png)

### Start a workflow from another local app

Select the **Run input** card on a saved canvas, then open **Trigger settings → Enable workflow webhook**. If the listener is off, select **Open webhook settings** and enable **Accept webhook calls**. Copy the **Workflow event URL** and use **Copy token** while the new token is displayed. Keep faibots open.

Send a local HTTP `POST` to that URL. Supply `Authorization: Bearer <token>`, an `Idempotency-Key` for this event, and the run input as text or JSON. Repeating the same key and input within 24 hours returns the original run. Use a new key for a new event. Rotate the token in **Trigger settings** if you need a replacement. Pausing a workflow blocks new webhook runs for that workflow.

**Settings → Background & routines → Pause schedules and workflow webhooks** applies to all bots. It skips scheduled times, including one-time runs, and blocks new workflow events. An accepted event can still return its original receipt. Work already running continues. **Run now**, manual retries and configured routine webhooks remain available. To stop all incoming webhook calls, turn off **Accept webhook calls**. Turning it back on leaves the pause in place.

## Schedule a delivery review

Open **Schedule**, choose the bot and click the plus on the date you want. Name the routine, enter its instructions, choose **Once**, and set the time. Switch between **Day**, **Week** and **Month**, or filter the calendar by bot. Select a date for its planned and recorded runs. **Upcoming routines** opens a routine for editing. Select a recorded run to follow it back to its conversation. The calendar uses your computer’s time zone. Keep faibots running at the scheduled time.

![A one-time delivery review in the faibots weekly calendar](media/workspace-calendar.png)

Set a future date and time for a one-time routine. If you reopen faibots within six hours of a missed time, the scheduler can run it on startup, subject to the bot’s limits. An older one-time run is recorded as missed. Check the date’s recorded runs before scheduling another attempt.

## Keep a result in sight

Choose **Dashboard → Add task board** to pin fai’s work briefs. **Needs you** lists briefs awaiting an answer or review. **In progress** lists active and waiting work. **Closed** lists accepted and cancelled briefs. Select a brief to answer a question, accept a result or request changes when the action is available. Each board remembers its selected filter on this device.

The **Needs attention** card also lists waiting workflow reviews. Select the workflow and step name to open that run’s approval, including runs started by a webhook.

To rearrange dashboard cards, drag a card by its handle. With the handle focused, press **Enter**, use the arrow keys and press **Enter** again to place the card. **Esc** cancels a move and **Undo move** restores the previous order.

A dashboard card can show a note, a number with a unit, a chart, or live workspace activity. Use **Add card** to enter a value yourself. To create a chart from a conversation, give the bot the figures and say what the axes mean. For the chart below, ask for grouped bars comparing four weeks of planned deliveries (40, 48, 52, 60) and actual deliveries (38, 46, 54, 58). Ask for a separate attainment card. It should show 196 out of 200, or 98%. Use the arrow keys on the chart to inspect each week, or expand **Chart values** for a table. Use bars, lines or areas for comparisons and trends. Use a donut to show how parts contribute to one total. A bot-authored card is a saved result. Follow its source chat to request a revision. Live activity cards update from the workspace.

![A dashboard chart created through a faibots conversation](media/workspace-dashboard.png)

Choose **Export chart** on a card or open **Dashboard → Charts & diagrams** to [save a chart, process or timeline](VISUAL-EXPORT.md) as a PNG, SVG, Word document or PowerPoint slide. This works offline.

**Refresh** reloads the board, its live workspace feeds and any linked CSV charts. Activity, upcoming runs and usage also update after relevant workspace events. Under **Import CSV**, use **Link a CSV file** to keep a chart connected to a file on this computer. While the dashboard is visible, fai checks the file once a minute and applies the saved columns, grouping and filters. If the file is missing or the columns have changed, the chart keeps its last successful values and shows the problem.

A **Saved snapshot** keeps the figures last saved by you or a bot. To update a bot’s card, choose **Ask for an update** and send the draft in its source chat. Each published Library report keeps the snapshot you shared.

## Import data and publish a report

Open **Dashboard → Import CSV** to paste data or choose a local file. Pick a category column and up to four numeric series. Choose how to combine repeated categories and filter rows before publishing a chart. Check the matched row count and per-series totals in the preview. Blank measurements stay unavailable. A local CSV import creates a saved chart with its source and transformation details.

Check each column before using a total. For example, two sales can match your filters even if only one has a cost. The chart and report then show “Costs available for 1 of 2 rows.” A blank is excluded and a zero counts. Averages use individual rows. If a total would lose digits, adjust the filter or round the source values yourself. Review the filename and filter details before sharing. You can omit the filter values when you import.

If a linked file fails to refresh, choose **Retry source** after correcting the file. You can still report the last saved values with a warning. If the chart or its refresh status changes during review, reopen the preview. Published reports keep their original values. For older imports without column counts, refresh the linked chart or import the original CSV again.

Use the type filters or search by title to find cards. **Publish report** opens a page preview with the matching saved cards. Give the report a title, write an optional executive summary and choose the cards to include. **Publish to Library** freezes those values. Later dashboard edits leave that report intact. A bot can also publish its own saved cards from its current chat using the workspace permission prompt.

**Library** collects published reports, saved project Pages and supported file outputs. Open a report to download one self-contained HTML page with its figures and readable data tables. Open the HTML in your browser to print or save a PDF. The Library is local to your workspace.

![Delivery attainment, exceptions and the source chart on the Windows dashboard](media/client-dashboard.png)

[Try the first-dashboard client kit](client-kit/README.md) · [دليل التقرير بالعربية](client-kit/quickstart-ar.md)

## When a bot needs your input

A bot can ask a question while it works. Pick an option or write your own answer in the conversation. The answer goes back to the waiting bot so it can continue the same task. A tool permission prompt is a separate decision about what the bot may do.

![Answering an agent’s question in a faibots conversation](media/workspace-question.png)

The Windows companion shows fai and the current activity at the screen edge. Drag the character to either edge at a comfortable height. With fai focused, use **Alt+Left/Right** to switch edges, **Alt+Up/Down** to move vertically, or **Alt+Home** to center its height. Its dock position is saved.

Choose **View → Show fai on desktop** or find the same control in **Settings → Background & routines**. You can also right-click the floating icon or use the faibots tray menu when enabled.

- **Always** keeps fai at the screen edge while faibots runs, even when minimized. When fai says **Ready**, click the character to open a compact chat with fai. Press **Esc** to collapse it or choose **Open full chat** to open the main window. Use **×** on the Ready launcher to turn it off.
- **During activity** is the default. fai appears when a bot works or replies and stays available after the preview fades until you dismiss it.
- **Off** hides the companion without stopping your bots or changing Windows notifications.

Click **+** to start a fresh chat with fai inside the popup. The first message saves a separate conversation with only fai under **Groups**, leaving the original chat intact. Before sending, **Esc** or **×** cancels the draft without creating a chat.

During activity, click fai to read the compact conversation, reply or answer a pending question. **Open full chat** returns to the main workspace. Dismissing a reply in **Always** leaves the launcher available. To hide message text, turn off **Reply previews on the desktop** in **Settings → Background & routines**. The companion follows your app theme.

![A completed reply beside the fai character on Windows](media/workspace-companion.png)

![Reading and replying beside the floating fai character in the dark theme](media/workspace-companion-chat.png)

![Answering a question beside the character in the light theme](media/workspace-companion-question-light.png)

[View the light chat](media/workspace-companion-chat-light.png) · [View the dark question prompt](media/workspace-companion-question.png)

## Find activity and upcoming work

### Read workspace usage in Analytics

Open **Analytics** in the sidebar and select a period from today through the last 365 days. Choose a bot or keep **All bots**. Select **Model turns**, **Reported tokens**, **Reported cost** or **Turn errors** to change the chart. Use **Chart values** for the figures behind it. **Usage breakdown** groups the results by model and provider, bot or day. Automatic turns include routines and bot-initiated work.

A turn counts when a bot reaches a model. Tokens and cost depend on what the provider returns. **Partial** means the displayed amount includes only the receipts available for that selection. **Unavailable** means the app received no amount. A reported zero is shown as zero. Use your provider account to check subscription fees, quotas and invoices.

| Open | What you can do |
| --- | --- |
| Threads | Search bot and group conversations, filter unread threads, or open task activity and follow a handoff. |
| Schedule | Choose a bot, create a routine and browse its planned runs in your local time zone. Select a date to review the agenda and recorded runs. Open an existing routine to change its cadence. |
| Codex account | Check the sign-in status, allowance windows and reset times supplied by the local Codex account. |
| Marketplace | Review a bot’s instructions, sample task and permissions. Open Apps to connect services, Plugins for local plugins, and Skills to choose what a bot can do. |
| Help | Find the relevant workspace guide, release notes, downloads and issue tracker. |

Scheduled runs require faibots to be running. Configure tray behavior in **Settings → Background & routines**. Workflows support text handoffs, conditions and human review. Inspect the recorded output before using it with a client. Each client uses their own provider account and permissions.

## Download

The Windows x64 installer and portable ZIP are available with SHA-256 checksums. The Windows installer is unsigned. The fai.qa-owned code and documentation are available under the [Apache License, Version 2.0](../LICENSE). [Download faibots](https://github.com/fai-qa/faibots/releases/latest)
