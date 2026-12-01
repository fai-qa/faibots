export const KNOWLEDGE_SCHEMA = `
create table knowledge_proposals (
  id text primary key, bot_id text not null references bots(id) on delete cascade,
  change text not null, before_text text not null, baseline text not null,
  status text not null check(status in ('pending','accepted','rejected','failed')),
  error text, request_id text unique, created_at integer not null, updated_at integer not null
);
create index knowledge_proposals_bot on knowledge_proposals(bot_id,created_at);
`

/** Existing suggestions have no trustworthy origin to backfill. */
export const KNOWLEDGE_SOURCE_SCHEMA = 'alter table knowledge_proposals add column source text;'
