/** Plugin ownership and interrupted file changes use the app's database migration chain. */
export const PLUGIN_SCHEMA = `
create table plugin_bundles (id text primary key, data text not null);
create table plugin_file_journal (id text primary key, data text not null);
`
