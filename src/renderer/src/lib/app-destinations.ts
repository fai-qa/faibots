// Open the service in the user's browser. Sign-in and any subsequent redirects
// belong to that service. These are never connector or OAuth callback URLs.
const homes = new Map<string, `https://${string}`>([
  ['airtable', 'https://airtable.com/login'],
  ['asana', 'https://app.asana.com/'],
  ['canva', 'https://www.canva.com/login/'],
  ['dropbox', 'https://www.dropbox.com/home'],
  ['excel', 'https://excel.cloud.microsoft/'],
  ['figma', 'https://www.figma.com/login'],
  ['github', 'https://github.com/'],
  ['gitlab', 'https://gitlab.com/users/sign_in'],
  ['gmail', 'https://mail.google.com/'],
  ['google-calendar', 'https://calendar.google.com/'],
  ['google-docs', 'https://docs.google.com/document/'],
  ['google-drive', 'https://drive.google.com/'],
  ['google-sheets', 'https://docs.google.com/spreadsheets/'],
  ['google-slides', 'https://docs.google.com/presentation/'],
  ['hubspot', 'https://app.hubspot.com/login'],
  ['jira', 'https://start.atlassian.com/'],
  ['linear', 'https://linear.app/login'],
  ['microsoft-learn', 'https://learn.microsoft.com/'],
  ['microsoft-teams', 'https://teams.microsoft.com/'],
  ['monday', 'https://auth.monday.com/login'],
  ['notion', 'https://app.notion.com/login'],
  ['onedrive', 'https://onedrive.live.com/login/'],
  ['outlook', 'https://outlook.cloud.microsoft/'],
  ['salesforce', 'https://login.salesforce.com/'],
  ['shopify', 'https://admin.shopify.com/'],
  ['slack', 'https://slack.com/signin'],
  ['stripe', 'https://dashboard.stripe.com/'],
  ['trello', 'https://trello.com/login'],
  ['zoom', 'https://zoom.us/signin']
])

export function appHome(id: string): string | undefined {
  return homes.get(id)
}

// Only catalog entries with a shared connection have a toolkit. Its identifier
// can differ from both the display name and the local asset name.
export function appToolkit(app: import('./app-catalog').AppListing) {
  if (app.route !== 'composio' || !homes.has(app.id)) return
  const slug = app.id === 'onedrive' ? 'one_drive' : app.id === 'microsoft-teams' ? 'microsoft_teams' : app.id.replaceAll('-', '')
  const guide = 'https://docs.composio.dev/toolkits/' + slug
  const request = app.id === 'shopify' ? undefined :
    `Use Composio to check whether ${app.name} (${slug}) is connected. If needed, give me the authorization link for this app only and wait for me to sign in. Do not read or change my app data.`
  return { guide, request }
}
