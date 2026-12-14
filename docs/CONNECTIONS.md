# Connect your work apps

Open **Marketplace → Plugins & apps**. Search by name or task, or use the filter to narrow the list. **Popular** shows a selection for common tasks. The order is the same for everyone. All logos are stored locally. You can browse offline without sending your search to a service.

Choose **+** to review setup. **Open** takes you to the service in your browser. Opening a website gives no app access to a bot. **Copy request** gives you an example you can edit in chat. For a saved app, choose **…** to check its setup. **Manage → Your connections** lists the saved servers and their current status. Check the available tools before assigning a task to a bot.

## Choose a direct connection

These options connect through the service’s MCP server. Open an app’s card to see the endpoint, official setup guide and connection button.

| Service | Setup in faibots |
| --- | --- |
| Microsoft Learn | Choose **Connect and check tools**. The server searches public documentation without an account. [Microsoft guide](https://learn.microsoft.com/en-us/training/support/mcp) |
| Notion and Linear | Choose **Set up browser sign-in**, then **Sign in to Notion** or **Sign in to Linear**. Review the access requested by your workspace. [Notion guide](https://developers.notion.com/guides/mcp/get-started-with-mcp) · [Linear guide](https://linear.app/docs/mcp) |
| GitHub | Set `GITHUB_MCP_TOKEN` to a personal access token scoped to the repositories you need and restart faibots. New direct connections default to **Read only**, which asks GitHub to offer only read tools. Choose **Use token permissions** if you also want actions such as posting comments, then select **Connect and check tools**. Bot grants and action approvals still apply. Existing connections show their saved configuration. [GitHub remote server settings](https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md#optional-headers) |
| Gmail, Drive, Docs, Sheets, Slides and Calendar | In your Google Cloud project, enable the relevant Workspace MCP service and its underlying API. In Google Auth Platform, mark your OAuth client for use by an AI-powered agent. Set `GOOGLE_WORKSPACE_ACCESS_TOKEN` to a current OAuth access token with the required scopes before starting faibots. Follow your organization’s process to renew it. [Google setup guide](https://developers.google.com/workspace/guides/configure-mcp-servers) |
| Stripe | Choose **Set up browser sign-in**, then review your account and permissions. Try a sandbox first. [Stripe guide](https://docs.stripe.com/mcp) |
| Figma Desktop | Open a design file in the desktop app, enable the desktop MCP server in Dev Mode, and keep Figma open. Choose **Check Figma Desktop connection**. [Figma guide](https://developers.figma.com/docs/figma-mcp-server/local-server-installation/) |

New specialists created from **New Bot** or **New chat** start with no connections. In the bot’s **Connectors** tab, choose just the services it needs. Even a greeting can start an allowed local program or contact an allowed service to find its tools. Tool approvals apply separately.

Existing choices stay in place. **Every enabled connector** includes services you turn on later. Turn this off to keep only the currently enabled services, then deselect any the bot no longer needs. You can do this even before adding your first connection.

**Explore only** skips connector discovery in chat. If access changes while a message is being prepared, faibots can leave out the connector or stop and ask you to review it. Revoking access cannot recall information already sent or undo a completed action.

With **Review actions** enabled, try “Use Microsoft Learn to look up Windows keyboard shortcuts and link the source.” Review the connector call in chat.

## Install a plugin bundle

Open **Marketplace → Plugins & apps**, select a plugin, then choose **Review bundle**. Inspect the skills and connections before choosing **Install bundle**. **Review notes** adds a local skill. **Microsoft Learn research**, **Linear project brief** and **Notion meeting brief** also add a connection. For those bundles, select **Review activation → Activate connectors**. Choose **Manage connection** beside the service you want. Use **Review saved sign-in** to finish sign-in for Linear or Notion. **Back to bundle** returns to the same plugin. Microsoft Learn uses its public endpoint. Assign the skill in the bot’s **Skills** tab and grant the connection in **Connectors**.

## Composio browser sign-in

1. Open **Marketplace → Plugins & apps → Composio** or choose **Set up Composio plugin** from an app such as Slack. If you already have a connection, use **Manage Composio** to keep it.
2. For a new connection, choose **Review bundle**. Check the address, install the bundle, then choose **Review activation**. Check which bots would have access before choosing **Activate connectors**.
3. Choose **Manage connection → Review saved sign-in → Sign in to Composio**. Approve only the permissions you need in your browser. You can cancel or retry. Sign-in alone doesn't authorize any of your apps.
4. Open the app you need in the directory. Give your chosen bot access to the connection in **Connectors**. Choose **Copy connection request** and paste it into chat. Review the app name and permissions before signing in. [Shopify](https://docs.composio.dev/toolkits/shopify) requires a store-specific app and custom authentication through your administrator.
5. Start with a read-only task. **Copy request** gives you an example for the selected service.

Composio is an external service. Your Composio account and plan determine available tools. Each upstream app has its own authorization. [Composio Connect](https://docs.composio.dev/docs/composio-connect)

## Your credentials and data

Connect your own accounts after installing faibots. If you choose Codex, the app can use an existing Codex sign-in on your Windows account. If the account check asks you to sign in, follow the displayed Codex login instructions.

MCP browser sign-in uses OAuth with PKCE and a temporary loopback callback. Authorization codes and tokens stay in the main process; the renderer receives only sign-in state. Tokens are stored using the existing OS-encrypted vault. Sign-in opens only after your explicit action; token refresh does not open a browser on startup.

**Disconnect from faibots** removes that local OAuth sign-in and disables the connection. It does not revoke permissions at the service. Use Composio or the service's account settings to revoke remote access completely. Removing a connection also clears its saved OAuth credentials.

Prompts and selected context go to the model you choose. Connected services receive the data used in their actions. The app's local storage does not make external model or connector requests local.

**Your name.** New profiles start with an empty name. Older profiles can have a Windows account name saved in **Settings → General**. faibots leaves that saved name out of bot instructions and speaker labels by default. To personalize bot requests, save a name or nickname and turn on **Share my name with models**. Editing the name turns sharing off. The change applies to new turns. A reply in progress can still use the previous name. The model that selects speakers in a group does not need your profile name.

**Folders and history.** Ordinary bot instructions use a relative working folder. File attachments, tool results, history, memory and text you provide can still include names or full paths. External coding tools use the actual working folder. Changing a setting cannot take back information already included in a conversation or sent to another service.

## Browser and custom connections

Open **Marketplace → Plugins & apps → Browser**. Choose **Add Browser**, open **Review browser setup**, then choose **Connect and check browser tools**. Install Node.js and Google Chrome first. The initial connection downloads the pinned Microsoft Playwright MCP package through npm. A ready status shows how many tools it discovered. [Microsoft Playwright MCP guide](https://github.com/microsoft/playwright-mcp)

New connections open Chrome in an isolated session. Closing the browser session clears its cookies and sign-ins. Earlier saved presets keep their dedicated persistent profile. Both run separately from your personal Chrome tabs. A custom connection with the name “browser” stays available under **Your connections**.

Choose a bot under **Bot access**. **Review bot access** opens its Connectors tab, where you can grant or remove Browser. Ask it to open a chosen page, take a page snapshot, click a filter and read the resulting rows. **Configured tools** asks by default and honors individual overrides. **Review actions** asks for every browser call. **Explore only** withholds browser tools, including snapshots. Denying a call leaves that action unexecuted.

Use **Add MCP server** for a team-provided MCP endpoint, local command or imported configuration. A custom HTTPS MCP server can use browser OAuth when it supports compatible public-client discovery and registration. Servers with other authentication requirements can use headers. SSE and local command connections retain their existing setup paths.

Custom header values are stored in local configuration. Prefer `${VARIABLE_NAME}` references and configure the variable on your own computer rather than pasting a credential. Connections added through the form start disabled. Imported configurations preserve their enabled setting; review their commands, endpoints and permissions before importing.

## If a connection fails

Open **Settings → Apps & connections → Your connections**. A failed check shows which step needs attention and what to try. If tool discovery previously succeeded for that connection in this app session, you can see when it worked and how many tools it found. Choose **Restart** to check again after correcting the problem.

For a ready connection, expand **Bot tool access** and choose a bot. The count shows how many discovered tools its current permissions allow. Expand **See permissions for each tool** to see which ones require approval, are blocked, or were disabled for everyone on this connection. **Review connector grant** opens the bot’s assigned connections. **Review permission mode** shows its mode in the panel. Reviewing access reads the cached tool list.

- **Waiting for sign-in:** finish the browser flow, or cancel it and retry. A timed-out or rejected flow does not become a ready connection.
- **Signed in but not ready:** check that the connection is enabled, then retry its connection. Authentication and tool availability are separate states.
- **A service is unavailable:** check the app authorization and permissions in your Composio account. A transport connection does not grant access to every service.
- **Your server cannot sign in:** verify that its HTTPS endpoint supports MCP OAuth public clients. Use the server's documented setup instead of substituting an unrelated API key.
- **A bot cannot use a ready connection:** check its connector access and individual tool permissions. Keep approvals for actions that send, change or delete data.

## Verification scope

Automated tests cover a local OAuth/MCP fixture, PKCE, callback validation, cancellation, refresh, account isolation and encrypted persistence. These checks do not prove third-party availability or consent for your account. Live service access is established only after your own sign-in and service authorization succeed.
