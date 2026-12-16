# Capability guide

See [how a message becomes a reply](ARCHITECTURE.md) for tool permissions, group routing, delegation budgets and context management.

Open the workspace sidebar for Dashboard, Workflows, Threads, Schedule, Analytics, Library, Marketplace and Help. Use **All modules** to find an unpinned page. [Workspace walkthrough](WORKSPACE.md)

Open a bot’s details to find **Profile**, **Skills**, **Review**, **Activity** and **Meetings**. Find plugin bundles under **Settings → Skills & plugins** and screen capture in the message composer.

This guide describes capabilities implemented in this source revision. Provider, model, tool permissions and device support affect which paths you can use. A supported capability is not a claim that every configuration has been tested end to end. See the [public documentation](https://fai-qa.github.io/faibots/#docs) for setup and the [research and evidence guide](https://fai-qa.github.io/faibots/#docs/methodology) for the distinction between supported, tested and illustrative examples. Release notes identify the source behind each download.

## Preview a page or visual report

Ask a bot to create a self-contained HTML page, interactive report or scorecard. You can review it in either form:

- **In the reply:** completed code blocks explicitly labelled `html` or `htm` show **Open preview**, with the source collapsed under **View HTML source**. The smaller **Preview HTML** action also opens the same page.
- **From a saved workspace file:** ask the bot to use `preview_html` on its saved `.html` or `.htm` file. This explicitly adds an immutable snapshot to the current conversation, with its relative path and version. Choose **Preview HTML** or **View code** on that output. The snapshot remains available after the file changes or the app reopens; editing the file requires a new `preview_html` call to capture the new version. This tool only reads HTML inside that bot's workspace, not arbitrary files elsewhere. A path mentioned in chat does not automatically open a file.

Inside the preview, **Desktop** and **Mobile** change the width, **Code** shows the snapshot's source, and **Save HTML** downloads that source as `page.html`. **Restart** restores the page to its initial state, including after a blocked external navigation. Saving exports the source, not the page's current JavaScript state.

The desktop preview supports inline CSS, JavaScript and embedded images. It is isolated from the app and cannot access your bots, files, credentials, clipboard or network. Remote images, fonts, libraries, APIs, frames and form submissions are blocked. Use a self-contained page for this preview; a multi-file app still needs its own development environment. Previews open only when you choose the action and are limited to 1 MiB each. Closing releases the temporary rendering document; a saved chat snapshot remains available. Reopening starts its JavaScript state again.

The browser-only UI demonstration offers a static preview, clearly labelled. Interactive previews run in the desktop app. Publishing a snapshot to a conversation does not deploy a website or make it public, and illustrative scores are not measured business results.

<a id="transfer-a-bot-recipe"></a>

## Share or import a bot

In **Profile**, choose **Export bot**. Profile memory, remembered facts and **Include routine definitions** are optional and off by default. Choose **Preview export**, review the included instructions, then **Save bot file**.

Choose **Import bot** to select a local faibots JSON file, up to 5 MB. The preview shows its profile, skills, optional memory and routines, local connector matches and tool permission changes. Select the memory and connectors you want and choose approval or denial for the listed tool overrides. Under **Optional routines**, **Import routine definitions (N)** is unchecked by default. Review the selected content, then **Create bot**. Choose the new bot’s model in **Profile**.

Routine definitions contain tasks and schedules, interpreted in the receiving computer's local time. Imported routines and their webhooks are turned off. Review task paths, commands, model and tool access before enabling them. Routine IDs, webhook tokens, execution history and acceptance receipts are not transferred.

For a monthly or quarterly task, choose a local time, a day of the month and the months in which it runs. Dates beyond the end of a shorter month run on its last day. Choose every month for a monthly task or pick the four months that match your quarter.

Bot files with monthly routines use format version 2. One-time routines use format version 3. To share a file with faibots 1.0.2, export without routine definitions. Profiles containing calendar routines require a version of faibots with calendar scheduling.

Missing, disabled or ambiguous connectors are omitted. A local denial remains denied. Importing creates a new bot and does not run its instructions. Existing version 1 bot files remain supported.

Bot files exclude provider accounts, keys, connector commands and chat history. Instructions, selected memory and optional routine tasks are free text: review them for personal information before sharing the file. Exporting or importing definitions does not execute or schedule them automatically.

## Add a marketplace bot

Open a bot in the website's **Marketplace**, review its instructions and skills, then choose **Add to faibots**. If your browser asks to open faibots, confirm the application choice. In the desktop app, review the bot and choose **Create bot**. Choose **Create bot with sample draft** to place its sample in chat, edit it and send it yourself. Select a model in the new bot's **Profile** before using it.

Each marketplace bot has a job, instructions and skills you can review. Some bots include optional routines that start disabled. Import creates a local bot for review and leaves provider accounts, memory and connector access unset. A marketplace link selects a bot already bundled with the app and checks its version and digest. Downloaded marketplace JSON uses the same review and import flow.

If the browser does not open the app, expand **Add it another way** on the same detail page and choose **Download bot file**. Open faibots, choose **Profile → Import bot**, select the saved file, review it and choose **Create bot**. This also works with the portable preview or a development copy that has no registered website link handler. Keep the detail page open while installing an updated app. Open the installed app once after setup to register its website link handler, then return and try **Add to faibots** again; installation alone does not transfer a pending selection. Test profiles with an explicit data directory never register the handler.

The website may offer newer bots than your installed app. Their app links show an error without creating a bot. Choose **Download bot file** on the bot’s detail page and use **Profile → Import bot** to add a compatible bot file to an older app, or update faibots and reopen its app link. Cancelling the desktop review leaves your bots unchanged. Repeated delivery of a pending link reuses the same review.

## Review skills and knowledge

In **Skills**, create or open a skill, edit its name, description and instructions, then choose **Review changes**. Compare **Original** and **Modified** before selecting **Apply reviewed changes**. If the saved skill changed while you were editing, **Load latest for comparison** refreshes the original while keeping your draft. Review the comparison again before applying. Read-only skills remain read-only.

Use **Review** for proposed memory and private skill changes. Ask a bot to propose a change, or choose **New suggestion** to enter one yourself. Suggestions are grouped by date and include the content before and after the proposed change.

For a tool-generated proposal with recorded provenance, **Open source chat** returns to its originating conversation. Manual suggestions and older items without a recorded source are identified separately. A removed or unavailable source cannot be opened. This queue covers proposals; direct memory and skill tool actions still follow their own permission rules.

Accept or reject an item individually, or select up to 100 for a bulk decision. A failed acceptance keeps the draft and its error; other selected items can still succeed. Retry a temporary failure, or request a new suggestion if the underlying content has changed. **All decisions** shows accepted and rejected suggestions as well as those awaiting review.

## Follow activity and organize work

The **Dashboard** can show fai’s open work briefs alongside saved client charts. **Analytics** shows model usage recorded on this device, including reported tokens, costs and errors. **Library** holds the report snapshots you publish. [Dashboard and reporting](WORKSPACE.md#keep-a-result-in-sight) · [Read workspace usage](WORKSPACE.md#read-workspace-usage-in-analytics)

**Activity** shows stored work briefs, model turns, tool actions, assignments and routine runs. Filter by type, recorded status, tag or search text. **Open chat** takes you to the related conversation to review or stop current work.

In **Threads → Task activity**, choose **Workflow runs**. Use **Review run** to inspect a waiting step or **Open run** to see its recorded result. Opening a run never starts it again. Check the saved name, version and short run reference. Each workflow keeps its latest 30 runs, including step tests. Deleting it removes those runs. Workflow runs appear only in global activity and do not have tags or pull request links.

Cancelled work and unknown outcomes remain visible after reopening. An unknown outcome needs review before retrying the action. **Load older activity** pauses automatic refresh so older records stay in place; **Refresh** returns to the latest activity.

Use **Manage tags** to create, rename, recolor or delete local tags. Use **Edit tags & links** on an activity to apply tags and add pull request references. Each reference can include an HTTPS URL, title, number and status. Status is maintained manually; faibots does not query the repository. Opening a reference opens its website.

If tags change while you are editing, the app preserves your proposed change for **Retry tag change** or **Dismiss tag change**. Pull request reference edits are kept while you resolve the tag conflict.

## Retry a routine task

For an eligible failed routine run, choose **Retry**, review **Retry this recorded task?**, then confirm **Retry task**. This starts a linked new attempt using the recorded task with current permissions and limits. It does not change the routine's schedule. History identifies the original run and the new attempt.

Retry is blocked when an action's outcome is unresolved or a required action receipt is missing. Inspect the related chat and resolve that uncertainty before starting another attempt; failure is not proof that the prior action had no effect.

## Talk to fai on Windows

In your direct chat with fai, select the microphone and choose **Enable voice**. Local Whisper downloads a multilingual model once, then transcribes on your device. Optional OpenAI transcription sends audio on release using your own API key. Hold **Ctrl+Space** while you speak, then release to review the text. **Esc** cancels recording or stops readout. Sent text follows your normal chat settings. [Voice controls, privacy and troubleshooting](VOICE.md)

## Record and review meetings

1. Open **Meetings**, enter a title, and choose microphone, computer audio or both. Confirm that everyone has agreed to recording, then choose **Start recording**. Computer audio also requires a fresh capture confirmation.
2. Choose **Stop recording** when finished. Leaving the tab stops recording too. One recording can run at a time, with a 25 MB limit. If computer audio is unavailable on the device, choose the microphone source.
3. Select a saved recording. Choose an enabled provider that supports audio transcription, enter the model and choose **Transcribe**. Check the server and model before confirming. This sends the original audio, including words you might have removed from an earlier transcript. You can use a configured local transcription server. The voice button in chat has separate settings.
4. Correct the transcript and choose **Save transcript revision**. You can also enter the transcript yourself. Write a summary manually, or choose a direct model connection under **Summary provider** and optionally enter a **Summary model**. The default is the bot’s chat model when that route is supported; Codex and Claude Code routes cannot draft meeting summaries. Choose **Draft summary** and review the actual provider and model before confirming the transcript transfer. This selection applies to the summary only and does not change the bot’s chat model. Missing or unsupported model setup is explained before submission; manual summaries remain available.
5. Review the summary against the saved transcript and choose **Accept reviewed summary**. Select a project and choose **Save reviewed Page to project**. The Page includes the reviewed summary and transcript. Later edits require another review; an already saved Page keeps its original content.

**Unsaved edits** stay with each recording when you switch tabs or recordings. Save before closing or reloading the window. **Discard edits** restores the saved text. When both fields have changed, **Reset transcript edits** keeps your summary edits. Saving a new transcript clears the saved summary and its approval. The summary text stays in this window for a fresh review. A recording holds up to 100 transcript revisions.

If two providers have the same name and server, match their short references in **Settings → Models & providers**. Use **Edit** there to check the full address. After changing a provider or recording, check the latest details before confirming again. A new generated summary replaces the previous summary only on success and needs another review.

Audio stays on this computer until you confirm transcription. **Cancel processing** keeps the local recording. After an interruption, reopen the saved recording and review its state before retrying.

**Delete audio** keeps the transcript and saved Pages. **Delete recording** removes the audio, transcript, summary and unsaved edits. Deleting a bot removes all its recordings and notes. Copies already saved in projects remain. These controls cannot retract data already sent to a provider.

## Install local plugin bundles

In **Settings → Skills & plugins**, import a JSON file or paste its contents and choose **Preview changes**. You can also review one of the included local bundles. Inspect the resource changes, skill instructions and listed capabilities, confirm that you reviewed them, then install.

Bundles add skills to the local library and can add connector configurations. Assign installed skills from a bot’s **Skills** tab. Connectors require a separate **Review activation** step. Installing a bundle does not install a connector’s executable; set up its required program separately before activation. Configure credentials separately from the manifest.

To update a bundle, import the same bundle ID with a newer `major.minor.patch` version. Review updates, deactivation and removal before applying them. Locally modified resources are preserved on removal, and conflicts are shown in the preview. Deactivation controls connectors; installed skills remain available in the library.

This example adds one local skill and needs no connector:

```json
{
  "schemaVersion": 1,
  "id": "work-notes",
  "version": "1.0.0",
  "name": "Work notes",
  "description": "Turn selected notes into a review checklist.",
  "connectors": [],
  "skills": [
    {
      "name": "review-notes",
      "description": "Use when reviewing notes selected by the user.",
      "body": "List decisions, open questions and next actions from the selected notes. Separate facts from suggestions. Ask before accessing other sources."
    }
  ]
}
```

Manifests are JSON files under 2 MB, with up to 20 connectors and 30 skills. Bundle and resource IDs use lowercase letters, digits and dashes. A connector can name a local executable with arguments, or an HTTP(S) endpoint. The preview shows what it would run or connect to. Keep credentials out of the manifest and review all free text before sharing it.

## Add a window or screen to a message

Choose **Capture context** in the message composer, then select a window or screen. The app captures a larger still image for that selection and shows its actual pixel dimensions. Drag over the image to crop it, or use the keyboard-accessible **Left (x)**, **Top (y)**, **Width** and **Height** fields. Choose **Use full image** to clear the crop. Invalid regions cannot be attached.

Use **Refresh image** if the content changed, or **Refresh list** to find a different window. Captures expire after two minutes; refresh and review the image before attaching it. Capture resolution is bounded, so the image can be smaller than the original screen. **Attach capture** saves the reviewed pixels, without taking another screenshot, and adds the result to your draft. Check or remove it there before sending. It goes to the selected model provider only when you send the message.

## Find apps and review what you share

Use **Marketplace → Plugins & apps** to browse apps and plugin bundles together. Search for a task or filter by category and availability. Select an app to see its setup options and copy a sample request. **Manage → Your connections** shows the saved connections on this computer. Each service you use through Composio needs its own authorization. See [Apps & connections](CONNECTIONS.md) for requirements, privacy and troubleshooting.

The sidebar button and **Ctrl+B** collapse and reopen navigation. **Summary & share** lets you select completed messages, review the text and save a copy. You can also use **Export reply** on one bot reply. [Save a chat or report as Word, Excel, PowerPoint or PDF](OFFICE-EXPORT.md) offline, or keep a chat draft as Markdown.

**Summarize in chat** sends a request to your chosen model and preserves unsent composer drafts. Chat exports omit attachments, tools and internal metadata. Review names and business information before sharing.
