export const MEETING_SCHEMA = `
create table meetings (id text primary key, bot_id text not null references bots(id) on delete cascade, data text not null);
create table meeting_chunks (meeting_id text not null references meetings(id) on delete cascade,
  sequence integer not null, bytes blob not null, sha256 text not null, primary key(meeting_id,sequence));
create table meeting_pages (id text primary key, space_id text not null references project_spaces(id) on delete cascade,
  meeting_id text not null, transcript_revision integer not null, summary_sha256 text not null, revision_id text not null references artifact_revisions(id),
  review_id text not null references review_decisions(id), body text not null, created_at integer not null,
  unique(space_id,meeting_id,transcript_revision,summary_sha256));
`
