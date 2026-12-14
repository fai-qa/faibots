# Save a Word document, Excel workbook, PowerPoint deck or PDF

You can save work on your computer without a connection, a model account, Office or a separate PDF printer. Choose the file type under **Save as**, then choose where Windows should put the file. Creating the file does not publish it or change your chat.

## Start with a blank file

In **Marketplace**, search for Word, Excel, PowerPoint or PDF and choose **Start draft**. You can also press **Ctrl+K** and search for the format, or type `/file` in a chat and select **Create a file**. These options start empty. Use `/export` to select messages from the current chat.

1. Paste your own text or choose **Use example**. In PowerPoint, start a line with `## ` and a heading to start another slide section.
2. For a new Excel workbook, paste cells copied from a spreadsheet or comma-separated rows with a header. Use distinct names for at least two columns. The importer trims spaces around column names. It keeps repeated rows and treats formula-like entries as text. Numbers may lose display formatting. Check identifiers and decimal places in the preview.
3. Select **Review contents**. Check the text, tables and private details. Remove sensitive fields if a table is blocked. Use **Edit draft** for corrections, then review again.
4. Choose a format under **Save as**. The preview shows content. Each format lays it out differently. Save before you close the window. faibots does not keep this draft.

This creates a new file. To chart a CSV or build a report from saved cards, open **Dashboard**. To edit an existing Office file, open it in your usual editor.

## Choose what to keep

- **One reply** · Point to a completed bot reply or use Tab to reach **Export reply**. Select the download icon, review the text and make any edits.
- **Several messages** · Open **Summary & share**, select the messages, then choose **Review**. You can also choose **Write summary** and type your own text. **Summarize in chat** is a separate action that sends a request to the selected model.
- **A Dashboard report** · Choose **Publish report**, select the cards and enter a title. Save a file directly from this draft, or choose **Publish to Library** to keep a fixed copy in faibots. You can open that copy under **Library → Reports** and export it later.

Chat exports include the reviewed text. They omit attachments, tool activity and internal metadata. The review masks some common keys and passwords, including labeled values in Markdown tables. It can miss credentials in unusual formats or without labels. Check the text yourself before saving. Dashboard reports use the data shown on the cards, so check names, figures, source labels and filters before sharing.

## Pick a format

| Choose | What you get |
| --- | --- |
| **Word** (`.docx`) | Editable headings, paragraphs, lists and tables, with embedded report charts. |
| **Excel** (`.xlsx`) | An overview and a separate worksheet for each table. Filter and sort the values in the workbook. Report charts become their underlying data. |
| **PowerPoint** (`.pptx`) | Widescreen slides with editable text and tables. A report chart is an embedded image followed by its values. Long sections continue onto more slides. |
| **PDF** (`.pdf`) | A fixed A4 layout with selectable text, report charts and tables. |

For a useful Excel export, start with a reply that includes a Markdown table, or use a chart or number card in a report. Plain paragraphs stay on the Overview sheet. Leading zeros and formula-like text stay literal. Missing chart values read **Unavailable**. The file does not refresh from your CSV.

To set a chat export title, put `# Weekly review` on the first line of the draft and replace **Weekly review** with your title. Headings and tables use Markdown syntax. Links become labels, external images are omitted and code stays text. Struck-through text stays visible with a deletion marker, so `~~Reject budget~~` becomes `[deleted Reject budget]`. Use **Save Markdown** if you need the original Markdown syntax. Files are unencrypted, so share them only with the intended recipients.

When mixing Arabic and English, start each paragraph or chart label with the language you want to read first. Leading digits and punctuation do not set the direction. Word and PowerPoint keep phrases such as `نتائج Doha Q4 — 98%` in their original text order. A new line can switch direction. Table columns keep their original order.

## If the selection is too large

Split the draft or select fewer messages or cards. Wide tables repeat their first column across pages in Word, PowerPoint and PDF. Excel keeps the complete grid.

- A text draft supports up to 180,000 characters and 2,000 sections. A pasted spreadsheet or CSV can use up to 1 MiB. Each file supports up to 4,000 paragraphs, tables and figures combined.
- A table supports up to 24 columns and 4,000 rows including the header. Keep each cell under 32,768 characters and all tables together within 16,000 cells.
- Excel supports up to 100 tables per workbook and 16,000 rows on the Overview sheet. A new line in a paragraph starts a new row.
- PowerPoint supports up to 250 slides per presentation.

## Verify a development build

Run `node tests/windows-local-documents.cjs` to verify the blank file flow. The test opens the four outputs from a table and the four from a slide outline. It uses a disposable profile and no model account.

From the source checkout, build the app as described in `docs/PACKAGING.md`. Run `node tests/windows-business-ui.cjs` and `node tests/windows-dashboard-reports.cjs` with the locked Electron runtime. The first check downloads all four formats from a reviewed reply before configuring its local model fixture. The second saves a filtered report with a chart. Both use temporary profiles and reopen the saved files to check their contents.
