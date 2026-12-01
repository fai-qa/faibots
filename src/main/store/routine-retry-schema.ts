// Retry lineage is immutable and one original run admits at most one retry child.
// The task snapshot survives run-history pruning; no old tool inputs are replayed.
export const ROUTINE_RETRY_SCHEMA = `
  alter table routine_runs add column retry_of_run_id text;
  alter table routine_runs add column task_prompt text;
  alter table routine_runs add column turn_id text;
  create unique index routine_retry_once on routine_runs(retry_of_run_id) where retry_of_run_id is not null;
  create trigger routine_retry_immutable before update of retry_of_run_id, task_prompt on routine_runs
    when new.retry_of_run_id is not old.retry_of_run_id or new.task_prompt is not old.task_prompt
    begin select raise(abort, 'Routine retry lineage and task are immutable'); end;
`
