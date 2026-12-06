# Connect your work apps

Open **Settings → Apps & connections**. Discover apps is organized around the work you want to do. Your connections lists saved servers and their current status; a saved or enabled connection is not necessarily ready.

## Composio browser sign-in

1. Choose the app you want to use and read its setup guide. Google Sheets, Google Slides and Figma offer starter tasks that read the file or range you select.
2. Select **Sign in to Composio**. Your browser opens the account authorization flow. Review its requested access before continuing.
3. Return to faibots. The connection becomes ready after sign-in succeeds and its tools load. You can cancel a pending sign-in or retry after a failure.
4. Copy the example request into a bot's chat. The bot must have access to this connector. Follow any separate authorization flow for the service you want to use.
5. Review actions according to your tool permissions. Start with a read-only task using data you are comfortable sending to the connected service.

The directory contains curated setup guides. It does not claim that your service accounts are already connected, that every Composio tool is available on your plan, or that every listed service has been tested with your account. A ready Composio connection proves transport and tool discovery, not authorization to all upstream apps.

Composio is an external connection service. Its policies, availability and plan limits apply. The app does not bundle a shared Composio account or project API key. See [Composio Connect](https://docs.composio.dev/docs/composio-connect) for current service requirements.

## Your credentials and data

Each person connects their own accounts on their own computer. The Windows download does not include the developer's Codex login, personal API keys, chats or profile. An existing Codex sign-in on your Windows account may be reused intentionally when you select that provider; it is not included in the installer.

MCP browser sign-in uses OAuth with PKCE and a temporary loopback callback. Authorization codes and tokens stay in the main process; the renderer receives only sign-in state. Tokens are stored using the existing OS-encrypted vault. Sign-in opens only after your explicit action; token refresh does not open a browser on startup.

**Disconnect from faibots** removes that local OAuth sign-in and disables the connection. It does not revoke permissions at the service. Use Composio or the service's account settings to revoke remote access completely. Removing a connection also clears its saved OAuth credentials.

Prompts and selected context go to the model you choose. Connected services receive the data used in their actions. The app's local storage does not make external model or connector requests local.

## Browser and custom connections

The Browser guide adds a pinned Microsoft Playwright MCP configuration. It starts disabled; review it under Your connections before turning it on. Node.js and the browser tool's dependencies are required. This is separate from faibots' generated HTML preview.

Use **Advanced setup** for a team-provided MCP endpoint or local command. HTTP supports browser OAuth when the server implements compatible public-client discovery and registration. Servers with other authentication requirements can use headers. SSE and local command connections retain their existing setup paths.

Custom header values are stored in local configuration. Prefer `${VARIABLE_NAME}` references and configure the variable on your own computer rather than pasting a credential. Connections added through the form start disabled. Imported configurations preserve their enabled setting; review their commands, endpoints and permissions before importing.

## If a connection fails

- **Waiting for sign-in:** finish the browser flow, or cancel it and retry. A timed-out or rejected flow does not become a ready connection.
- **Signed in but not ready:** check that the connection is enabled, then retry its connection. Authentication and tool availability are separate states.
- **A service is unavailable:** check the app authorization and permissions in your Composio account. A transport connection does not grant access to every service.
- **Your server cannot sign in:** verify that its HTTPS endpoint supports MCP OAuth public clients. Use the server's documented setup instead of substituting an unrelated API key.
- **A bot cannot use a ready connection:** check its connector access and individual tool permissions. Keep approvals for actions that send, change or delete data.

## Verification scope

Automated tests cover a local OAuth/MCP fixture, PKCE, callback validation, cancellation, refresh, account isolation and encrypted persistence. These checks do not prove third-party availability or consent for your account. Live service access is established only after your own sign-in and service authorization succeed.
