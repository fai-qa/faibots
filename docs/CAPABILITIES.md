# Capability guide

Open a bot’s details to find **Profile**, **Skills**, **Review**, **Activity** and **Meetings**. Plugin bundles are in **Settings → Plugins**. Screen capture is in the message composer.

## Preview a page or visual report

Ask a bot to create a self-contained HTML page, interactive report or scorecard. Completed `html` code blocks have a **Preview HTML** action. Choose it to open the page inside faibots. **Desktop** and **Mobile** change the preview width; **Code** shows the exact source, and **Save HTML** downloads that source as `page.html`. **Restart** restores the page to its initial state, including after a blocked external navigation.

The desktop preview supports inline CSS, JavaScript and embedded images. It is isolated from the app and cannot access your bots, files, credentials, clipboard or network. Remote images, fonts, libraries, APIs, frames and form submissions are blocked. Use a self-contained page for this preview; a multi-file app still needs its own development environment. Previews open only when you choose the action and are limited to 1 MiB each. Closing a preview releases its temporary document; reopening it creates a fresh preview.

The browser-only UI demonstration offers a static preview, clearly labelled. Interactive previews run in the desktop app. Creating or previewing an output does not publish it, and illustrative scores are not measured business results.

## Transfer a bot recipe

In **Profile**, choose **Export recipe**. Profile memory and remembered facts are separate options, both off by default. Choose **Preview export**, review the included instructions, then **Save recipe**.

Choose **Import recipe** to select a local recipe JSON file, up to 5 MB. The preview shows its profile, skills, optional memory, local connector matches and tool permission changes. Select the memory and connectors you want, choose approval or denial for the listed tool overrides, then **Create bot from recipe**. Choose the new bot’s model in **Profile**.

Missing, disabled or ambiguous connectors are omitted. A local denial remains denied. Importing creates a new bot and does not run its instructions. Version 1 recipes remain supported.

Recipes exclude provider accounts, keys, connector commands, schedules and chat history. Instructions and selected memory are free text: review them for personal information before sharing the file.

## Add a marketplace bot

Open a bot in the website's **Marketplace**, review its instructions and skills, then choose **Add to faibots**. If your browser asks to open faibots, confirm the application choice. In the desktop app, review the recipe and choose **Create bot from recipe**. Select a model in the new bot's **Profile** before using it.

The first catalogue contains eight original fai starter recipes. They do not include accounts, memory, scheduled jobs or connector access. Import creates a new local bot; it does not run a prompt or connect a provider. A link selects a recipe already bundled with the app and checks its version and digest. It cannot download an arbitrary recipe or execute a command.

If the browser does not open the app, choose **Download recipe** on the same detail page. Open faibots, choose **Import recipe**, select the saved JSON file, review it and confirm creation. This also works with a development copy that has no registered website link handler. Keep the detail page open while installing an updated app. Open the app once after setup to register its website link handler, then return and try **Add to faibots** again; installation alone does not transfer a pending selection. Test profiles with an explicit data directory never register the handler.

Unknown or outdated links show an error without creating a bot. Use the current recipe download or update the app. Cancelling the desktop review leaves your bots unchanged. Repeated delivery of a pending link reuses the same review.

## Review skills and knowledge

In **Skills**, create or open a skill, edit its name, description and instructions, then choose **Review changes**. Compare **Original** and **Modified** before selecting **Apply reviewed changes**. If the saved skill changed while you were editing, **Load latest for comparison** refreshes the original while keeping your draft. Review the comparison again before applying. Read-only skills remain read-only.

Use **Review** for proposed memory and private skill changes. Ask a bot to propose a change, or choose **New suggestion** to enter one yourself. Suggestions are grouped by date and include the content before and after the proposed change.

Accept or reject an item individually, or select up to 100 for a bulk decision. A failed acceptance keeps the draft and its error; other selected items can still succeed. Retry a temporary failure, or request a new suggestion if the underlying content has changed. **All decisions** shows accepted and rejected suggestions as well as those awaiting review.

## Follow activity and organize work

**Activity** shows stored work briefs, model turns, tool actions, assignments and routine runs. Filter by type, recorded status, tag or search text. **Open chat** takes you to the related conversation to review or stop current work.

Cancelled work and unknown outcomes remain visible after reopening. An unknown outcome needs review before retrying the action. **Load older activity** pauses automatic refresh so older records stay in place; **Refresh** returns to the latest activity.

Use **Manage tags** to create, rename, recolor or delete local tags. Use **Edit tags & links** on an activity to apply tags and add pull request references. Each reference can include an HTTPS URL, title, number and status. Status is maintained manually; faibots does not query the repository. Opening a reference opens its website.

## Record and review meetings

1. Open **Meetings**, enter a title, and choose microphone, computer audio or both. Confirm that everyone has agreed to recording, then choose **Start recording**. Computer audio also requires a fresh capture confirmation.
2. Choose **Stop recording** when finished. Leaving the tab stops recording too. One recording can run at a time, with a 25 MB limit. If computer audio is unavailable on the device, choose the microphone source.
3. Select a saved recording. To transcribe it, choose an enabled transcription provider, enter its transcription model, and choose **Transcribe**. The confirmation identifies the provider and model before audio is sent. A local transcription server can be used when configured; the selected provider must support audio transcription.
4. Correct the transcript and choose **Save transcript revision**. You can also enter the transcript yourself. Write a summary manually, or choose **Draft summary** and confirm sending the saved transcript to the bot’s selected model provider. Use a direct model provider in **Profile** for this step.
5. Review the summary against the saved transcript and choose **Accept reviewed summary**. Select a project and choose **Save reviewed Page to project**. The Page includes the reviewed summary and transcript. Later edits require another review; an already saved Page keeps its original content.

Audio stays on this computer until you confirm transcription. **Cancel processing** keeps the local recording. After an interruption, reopen the saved recording and review its state before retrying.

**Delete audio** removes the local audio while keeping the transcript and saved Pages. **Delete recording** removes the recording and its transcript; Pages already saved to projects remain. These controls do not retract data already sent to a provider.

## Install local plugin bundles

In **Settings → Plugins**, import a JSON file or paste its contents and choose **Preview changes**. You can also review one of the included local bundles. Inspect the resource changes, skill instructions and listed capabilities, confirm that you reviewed them, then install.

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

Choose **Capture context** in the message composer, then select a window or screen. Drag over the preview to crop it, or choose **Use full image**. Select **Attach capture** to add the image to your draft.

The captured preview is a still image. Reopen capture to take a fresh one; previews expire after two minutes. Check the image and remove it from the draft if needed. It is sent to the selected model provider only when you send the message.
