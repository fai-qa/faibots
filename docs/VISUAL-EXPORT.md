# Export a chart or diagram

Open **Dashboard → Charts & diagrams**. Edit the example, check the preview, then choose **PNG**, **SVG**, **Word** or **PowerPoint**. faibots prepares the file on your computer. You can do this offline, without a model account or an Office installation.

To start with a chart you already have, choose **Export chart** on its Dashboard card. This works for charts you made, charts a bot saved and charts from CSV files. For a linked CSV, refresh the Dashboard first and check for a warning. If the refresh failed, the card still shows its last successful values.

## Chart a table

1. Select **Chart**. Enter a title, an optional unit and a short subtitle, such as the date or the source of your figures.
2. Edit the cells directly, or choose **Paste table**. Copy a range from a spreadsheet including the header row, or paste comma-separated values. Try this example.

```csv
Week,Planned,Delivered
Week 1,40,38
Week 2,48,46
Week 3,52,54
Week 4,60,58
```

3. Select **Replace chart data**. The first column supplies the category labels. The next one to four columns supply numbers. A blank measurement leaves a gap. A zero is a recorded value.
4. Try **Bar** for a comparison, **Line** or **Area** for a trend, or **Composition** for shares of a total. Composition needs a single series with up to eight nonnegative values, no blanks and a positive total.

Use distinct names for the pasted columns and up to 40 distinct categories. Use a point for decimals and put quotes around CSV cells that contain commas. To combine repeated categories, filter a larger file or select a different decimal separator, start with [Dashboard → Import CSV](WORKSPACE.md#import-data-and-publish-a-report), publish the chart to your Dashboard and choose **Export chart**.

## Show a process or timeline

Choose **Process** for connected steps or **Timeline** for milestones in order. Enter two to six names, with optional details. For example, use a date as the name and an expected result as its detail. Switch between the two layouts to compare them with the same steps.

## Choose a file

| Choose | What you get |
| --- | --- |
| **PNG** | A 3200 × 1800 pixel image on white for email, reports and slides. |
| **SVG** | A self-contained vector image with text and shapes that stays sharp when enlarged. |
| **Word** | A landscape Word document with the visual embedded as a picture. |
| **PowerPoint** | A widescreen PowerPoint slide with the visual embedded as a picture. |

Use **Enlarge** to check the labels. A dense chart spaces the axis labels to keep them readable. If the preview warns that text is shortened, edit the labels before exporting. The SVG description and the Office picture’s alternative text include all chart values or steps, even when the preview shows fewer labels. Review them before sharing. The export omits chat history, file paths and import settings.

The editor works on a copy. Closing it discards your edits. To keep an editable chart, create or update its Dashboard card first. Office pictures can be moved and resized. To change the figures, export a fresh copy from faibots.
