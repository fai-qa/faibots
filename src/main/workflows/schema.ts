export const WORKFLOW_SCHEMA = `
  create table workflows (
    id text primary key, name text not null, revision integer not null,
    steps text not null, updated_at integer not null
  );
  create table workflow_runs (
    id text primary key, workflow_id text not null references workflows(id) on delete cascade,
    name text not null, revision integer not null, status text not null,
    started_at integer not null, updated_at integer not null, snapshot text not null
  );
  create index workflow_history on workflow_runs(workflow_id, started_at desc);
  create unique index workflow_active on workflow_runs(workflow_id)
    where status in ('running', 'waiting', 'cancelling');
`
