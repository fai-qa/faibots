# Save a Word document, Excel workbook, PowerPoint deck or PDF

You can save work on your computer without a connection, a model account, Office or a separate PDF printer. Choose the file type under **Save as**, then choose where Windows should put the file. Creating the file does not publish it or change your chat.

## Choose what to keep

- **One reply** · Point to a completed bot reply or use Tab to reach **Export reply**. Select the download icon, review the text and make any edits.
- **Several messages** · Open **Summary & share**, select the messages, then choose **Review**. You can also choose **Write summary** and type your own text. **Summarize in chat** is a separate action that sends a request to the selected model.
- **A Dashboard report** · Choose **Publish report**, select the cards and enter a title. Save a file directly from this draft, or choose **Publish to Library** to keep a fixed copy in faibots. You can open that copy under **Library → Reports** and export it later.

Chat exports include the reviewed text. They omit attachments, tool activity and internal metadata. Common credentials are masked. Check for private information before sharing a file, including names, figures and any source labels or filters on report cards.

## Pick a format

| Choose | What you get |
| --- | --- |
| **Word** (`.docx`) | Editable headings, paragraphs, lists and tables, with embedded report charts. |
| **Excel** (`.xlsx`) | An overview and a separate worksheet for each table. Filter and sort the values in the workbook. Report charts become their underlying data. |
| **PowerPoint** (`.pptx`) | Widescreen slides with editable text and tables. A report chart is an embedded image followed by its values. Long sections continue onto more slides. |
| **PDF** (`.pdf`) | A fixed A4 layout with selectable text, report charts and tables. |

For a useful Excel export, start with a reply that includes a Markdown table, or use a chart or number card in a report. Plain paragraphs stay on the Overview sheet. Leading zeros and formula-like text stay literal. Missing chart values read **Unavailable**. The file does not refresh from your CSV.

To set a chat export title, put `# Weekly review` on the first line of the draft and replace **Weekly review** with your title. Headings and tables use Markdown syntax. Links become labels, external images are omitted and code stays text. Use **Save Markdown** if you need the original Markdown syntax. Files are unencrypted, so share them only with the intended recipients.

## If the selection is too large

Split the draft or select fewer messages or cards. A chat draft supports up to 180,000 characters. Tables support up to 24 columns. Wide tables repeat their first column across pages in Word, PowerPoint and PDF. Excel keeps the complete grid. For more than 100 tables in one workbook or 250 slides in one presentation, save smaller groups.

## Verify a development build

From the source checkout, build the app as described in `docs/PACKAGING.md`. Run `node tests/windows-business-ui.cjs` and `node tests/windows-dashboard-reports.cjs` with the locked Electron runtime. The first check downloads all four formats from a reviewed reply before configuring its local model fixture. The second saves a filtered report with a chart. Both use temporary profiles and reopen the saved files to check their contents.
