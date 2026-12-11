# Give a client their first dashboard

Use the fictional [weekly deliveries](weekly-deliveries.csv) to turn eight source rows into a four-week client report. The CSV route runs on your computer and works before you connect a model.

For a chart that follows your weekly file, save a local copy of the CSV and choose **Dashboard → Import CSV → Link a CSV file**. Follow the same mapping and filter steps below. After editing and saving the file, choose **Refresh** to see the updated chart immediately. The dashboard also checks the file once a minute while visible. A report you already shared keeps its original figures.

1. Open **Dashboard → Import CSV**. Choose the file. Use **Week** for the category, **Planned** and **Delivered** for the values, and **Sum** to group matching rows.
2. Add a filter for **Market** equal to **Doha**. Check the preview shows four of eight rows and both value columns. Title the chart **Doha deliveries** and select **Publish to dashboard**.
3. Open **Chart values** and compare the four pairs: **40 / 38**, **48 / 46**, **52 / 54**, **60 / 58**. Planned totals 200. Delivered totals 196. The attainment is **98%**. Weeks 1, 2 and 4 each fell two deliveries short.
4. Use **Add card** to save a Number named **Delivery attainment**, value **98**, unit **%**. Add a Note named **Weekly exceptions** with the three tied weeks.
5. Select **All cards**, clear any search and choose **Publish report**. Name it **Doha delivery review**, select the three saved cards, and review the page. **Publish to Library** keeps a fixed copy. Open it in **Library → Reports** and choose **Download HTML** to get a self-contained page. Open the HTML in a browser to print it or save a PDF. Sharing the file with a client is a separate action.

[Open the finished example report](doha-delivery-review.html). Open the downloaded file in a browser to see the formatted page and its data table.

## Run the same review with a bot

Open **Workflows → Import workflow**. Select the [workflow file](delivery-review.faibots-workflow.json) and choose **Review workflow**. Select each task card and choose a bot with a configured model. Save the workflow, then choose **Run workflow**. Paste the CSV text into **Run input**, add “Report on Doha”, and choose **Start run**. Read the figures at the review step. Choose **Approve and continue** or **Decline**. The final brief stays in the run history.

After the run, open **Analytics**, select **Today** and choose the bot you assigned. Check **Usage breakdown** for the model turns and any tokens or USD cost the provider reported. The delivery percentage in the client report comes from the CSV. [How to read Analytics](../WORKSPACE.md#read-workspace-usage-in-analytics)

For a conversational version, paste the source rows into a bot chat, followed by this prompt:

> Filter to Doha. Keep all four weeks in order. Save a grouped chart of planned and delivered quantities, a percentage attainment card, and a note listing every week tied for the largest shortfall. Check the saved card values, then publish these three cards to the local Library as a report called Doha delivery review. Use only the figures I supplied.

If you give fai a follow-up work brief to investigate the three shortfalls, choose **Dashboard → Add task board**. **Needs you** shows when fai needs an answer or a decision. For the workflow’s handoff, open its review from the Dashboard’s **Needs attention** card or its run history.

[الدليل المختصر بالعربية](quickstart-ar.md)
