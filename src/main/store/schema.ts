// Schema migrations, applied in order. PRAGMA user_version holds how many have run.
// Never edit a shipped migration: append a new one.
import { PLUGIN_SCHEMA } from '../plugins/schema'
import { ROUTINE_RETRY_SCHEMA } from './routine-retry-schema'
import { WORKFLOW_SCHEMA } from '../workflows/schema'
import { TURN_USAGE_COVERAGE_SCHEMA } from './turn-usage-schema'
import { DASHBOARD_SCHEMA } from '../dashboard/schema'
import { KNOWLEDGE_SCHEMA, KNOWLEDGE_SOURCE_SCHEMA } from '../knowledge/schema'
import { TASK_METADATA_SCHEMA } from '../activity/task-metadata-schema'
import { MEETING_SCHEMA } from '../meetings/schema'
import { TURN_CONTEXT_SCHEMA } from './turn-context-schema'
import { PAGE_REQUEST_SCHEMA } from './page-request-schema'
import { DELEGATION_ATTEMPT_SCHEMA } from './delegation-attempt-schema'
import { ARTIFACT_SAVE_SCHEMA } from './artifact-save-schema'
import { workBriefSchema, workConstraintsSchema } from './work-brief-schema'
import { ASSIGNMENT_BUDGET_SCHEMA } from './assignment-budget-schema'

import { PROJECT_CONTENT_SCHEMA } from './project-content-schema'
import { SESSION_SCHEMA } from './session-schema'
import { PROJECT_IMPROVEMENTS_SCHEMA } from './project-improvements-schema'
import { PROJECT_REQUEST_INSTRUCTIONS_SCHEMA } from './project-request-instructions-schema'
import { PROJECT_HISTORY_SCHEMA } from './project-history-schema'
import { ESCALATION_SCHEMA } from './escalation-schema'

export const MIGRATIONS: string[] = [
  /* 1: initial schema */ `
  create table settings (
    id integer primary key check (id = 1),
    data text not null
  );

  create table bots (
    id text primary key,
    name text not null,
    handle text not null unique,
    label text not null default '',
    description text not null default '',
    soul text not null default '',
    avatar text not null,
    model text not null,
    is_primary integer not null default 0,
    tool_permissions text not null default '{}',
    mcp_server_ids text not null default '"all"',
    skill_ids text not null default '[]',
    notify integer not null default 1,
    pinned integer not null default 0,
    hidden integer not null default 0,
    created_at integer not null,
    updated_at integer not null
  );

  create table conversations (
    id text primary key,
    kind text not null check (kind in ('dm', 'group', 'exchange')),
    title text not null default '',
    bot_ids text not null,
    group_settings text,
    origin text,
    notes text not null default '',
    last_entry_at integer not null,
    unread_count integer not null default 0,
    created_at integer not null,
    updated_at integer not null
  );

  create table entries (
    id text primary key,
    conversation_id text not null references conversations(id) on delete cascade,
    seq integer not null,
    kind text not null,
    author text not null,
    text text not null default '',
    mentions text not null default '[]',
    mentions_everyone integer not null default 0,
    reply_to_id text,
    attachments text not null default '[]',
    tool_call text,
    approval text,
    is_streaming integer not null default 0,
    client_nonce text,
    meta text,
    created_at integer not null,
    updated_at integer not null,
    unique (conversation_id, seq)
  );
  create unique index entries_nonce on entries(conversation_id, client_nonce) where client_nonce is not null;

  create table bot_context (
    conversation_id text not null references conversations(id) on delete cascade,
    bot_id text not null,
    last_seen_seq integer not null default 0,
    summary text not null default '',
    summarized_up_to_seq integer not null default 0,
    engine_session_id text,
    primary key (conversation_id, bot_id)
  );

  create table providers (
    id text primary key,
    kind text not null,
    label text not null,
    base_url text,
    has_api_key integer not null default 0,
    default_model_id text not null default '',
    enabled integer not null default 1,
    created_at integer not null,
    updated_at integer not null
  );

  create table memory_profiles (
    bot_id text primary key references bots(id) on delete cascade,
    content text not null,
    updated_at integer not null
  );

  -- rid is an explicit integer key so the FTS index can point at it safely (plain rowids may
  -- change on VACUUM for tables without one).
  create table memory_facts (
    rid integer primary key,
    id text not null unique,
    bot_id text not null references bots(id) on delete cascade,
    text text not null,
    pinned integer not null default 0,
    source text,
    created_by text not null,
    created_at integer not null,
    updated_at integer not null
  );
  create index memory_facts_bot on memory_facts(bot_id, created_at);

  create virtual table memory_fts using fts5(
    text, content = 'memory_facts', content_rowid = 'rid', tokenize = 'unicode61 remove_diacritics 2'
  );
  create trigger memory_facts_ai after insert on memory_facts begin
    insert into memory_fts(rowid, text) values (new.rid, new.text);
  end;
  create trigger memory_facts_ad after delete on memory_facts begin
    insert into memory_fts(memory_fts, rowid, text) values ('delete', old.rid, old.text);
  end;
  create trigger memory_facts_au after update of text on memory_facts begin
    insert into memory_fts(memory_fts, rowid, text) values ('delete', old.rid, old.text);
    insert into memory_fts(rowid, text) values (new.rid, new.text);
  end;

  create table secrets (
    id text primary key,
    name text not null,
    description text not null default '',
    bot_id text references bots(id) on delete cascade,
    created_at integer not null,
    updated_at integer not null
  );
  create unique index secrets_name on secrets(coalesce(bot_id, ''), name);

  create table mcp_servers (
    id text primary key,
    name text not null unique,
    data text not null,
    created_at integer not null,
    updated_at integer not null
  );
  `,

  /* 2: turn log for usage and daily limits, routines and their runs */ `
  alter table bots add column daily_run_limit integer not null default 0;
  alter table entries add column trigger text;

  -- One row per bot turn that reached a model. Usage totals and daily limits are queries over it.
  create table turns (
    id text primary key,
    bot_id text not null references bots(id) on delete cascade,
    conversation_id text not null,
    conversation_kind text not null,
    trigger text not null check (trigger in ('user', 'group', 'agent', 'routine')),
    status text not null,
    provider_id text not null default '',
    model_id text not null default '',
    input_tokens integer not null default 0,
    output_tokens integer not null default 0,
    started_at integer not null,
    ended_at integer not null,
    error text
  );
  create index turns_bot_time on turns(bot_id, started_at);
  create index turns_time on turns(started_at);

  create table routines (
    id text primary key,
    bot_id text not null references bots(id) on delete cascade,
    name text not null,
    prompt text not null,
    schedule text not null,
    enabled integer not null default 1,
    webhook_enabled integer not null default 0,
    webhook_token_hash text,
    created_by text not null default 'user',
    last_run_at integer,
    next_run_at integer,
    created_at integer not null,
    updated_at integer not null
  );
  create index routines_bot on routines(bot_id);

  create table routine_runs (
    id text primary key,
    routine_id text not null references routines(id) on delete cascade,
    bot_id text not null,
    trigger text not null,
    status text not null,
    started_at integer not null,
    ended_at integer,
    conversation_id text,
    entry_id text,
    summary text not null default '',
    error text
  );
  create index routine_runs_routine on routine_runs(routine_id, started_at);
  `,

  /* 3: native action identities and receipts. Retained across transcript reset/deletion. */ `
  create table actions (
    id text primary key,
    bot_id text not null,
    conversation_id text not null,
    tool_name text not null,
    input_digest text not null,
    capability text not null,
    state text not null check (state in ('prepared','claimed','dispatched','recovering','unknown','completed','denied','cancelled')),
    attempt text,
    approved_digest text,
    receipt text,
    created_at integer not null,
    updated_at integer not null
  );
  create index actions_unresolved on actions(bot_id, conversation_id, tool_name, input_digest, state);
  `,

  /* 4: reservations survive a crash before usage logging; routine acceptance is distinct from execution. */ `
  create table automatic_run_admissions (
    id text primary key,
    bot_id text not null,
    started_at integer not null
  );
  create index automatic_admissions_bot_time on automatic_run_admissions(bot_id, started_at);
  alter table routines add column acceptance text;
  alter table routine_runs add column acceptance text;
  `,

  /* 5: which engine made a stored session, and a hash of the last system block delivered to it. */ `
  alter table bot_context add column engine_binding text;
  alter table bot_context add column system_hash text;
  `,

  /* 6: first journey (M1a): record-only projects, note sources, Markdown artifacts, their
     host-snapshotted revisions and reviewed decisions. Spaces/host/environment stay deferred. */ `
  create table projects (
    id text primary key,
    name text not null,
    description text not null default '',
    created_at integer not null,
    updated_at integer not null
  );

  create table project_sources (
    id text primary key,
    project_id text not null references projects(id) on delete cascade,
    attachment_id text not null,
    name text not null,
    sha256 text not null,
    size_bytes integer not null,
    kind text not null check (kind in ('md', 'txt', 'pdf')),
    created_at integer not null
  );
  create index project_sources_project on project_sources(project_id);

  create table artifacts (
    id text primary key,
    project_id text not null references projects(id) on delete cascade,
    name text not null,
    created_at integer not null,
    updated_at integer not null
  );
  create index artifacts_project on artifacts(project_id);

  create table artifact_revisions (
    id text primary key,
    artifact_id text not null references artifacts(id) on delete cascade,
    revision_no integer not null,
    sha256 text not null,
    provenance text not null default '{}',
    created_at integer not null,
    unique (artifact_id, revision_no)
  );

  create table review_decisions (
    id text primary key,
    artifact_revision_id text not null references artifact_revisions(id) on delete cascade,
    rubric text not null,
    reviewer text not null,
    decision text not null check (decision in ('accepted', 'repair', 'partial', 'rejected')),
    explanation text not null default '',
    created_at integer not null
  );
  create index review_decisions_revision on review_decisions(artifact_revision_id);
  `,

  /* 7: first journey (M1c): mission runs with their B1-B11 budgets; artifacts gain
     their kind (proposal) and host state (draft -> reviewed). */ `
  alter table artifacts add column kind text not null default 'proposal';
  alter table artifacts add column status text not null default 'draft';

  create table journey_runs (
    id text primary key,
    project_id text not null references projects(id) on delete cascade,
    artifact_id text references artifacts(id) on delete set null,
    status text not null check (status in ('working', 'waiting_review', 'complete', 'partial', 'failed')),
    error text,
    budgets text not null default '{}',
    started_at integer not null,
    ended_at integer
  );
  create index journey_runs_project on journey_runs(project_id, started_at);
  `,

  /* 8: durable send_to_agent assignments, fenced child execution and parent delivery. */ `
  create table delegations (
    id text primary key,
    caller_id text not null,
    child_id text not null,
    input_hash text not null,
    parent_entry_id text not null references entries(id) on delete cascade,
    question_id text not null references entries(id) on delete cascade,
    state text not null check (state in ('assigned','answered','failed','reconciliation_required')),
    lease text,
    engine text,
    system_hash text,
    receipt text,
    delivered_at integer,
    created_at integer not null,
    updated_at integer not null,
    check ((state = 'assigned') = (lease is not null))
  );
  create index delegations_pending on delegations(id) where delivered_at is null;
  `,
  PROJECT_CONTENT_SCHEMA,
  PROJECT_IMPROVEMENTS_SCHEMA,
  workBriefSchema,
  ASSIGNMENT_BUDGET_SCHEMA,
  SESSION_SCHEMA,
  ESCALATION_SCHEMA,
  ARTIFACT_SAVE_SCHEMA,
  DELEGATION_ATTEMPT_SCHEMA,
  TURN_CONTEXT_SCHEMA,
  /* 18: Codex exec reports cumulative thread usage. Older turn values remain as observed. */ `
  alter table bot_context add column codex_usage_baseline text;
  alter table turns add column codex_usage_state text check(codex_usage_state in ('measured','unknown'));
  alter table turns add column root_turn_id text;
  alter table automatic_run_admissions add column root_turn_id text;
  create index turns_by_root on turns(root_turn_id);
  create index admissions_by_root on automatic_run_admissions(root_turn_id);
  create index entries_by_turn on entries(json_extract(meta,'$.turnId')) where json_valid(meta);
  `,
  /* 19: an explicit selected-result request owns exactly one user entry in fai's DM. */ `
  create table project_result_requests (
    id text primary key, session_id text not null references project_sessions(id),
    answer_id text not null references project_answers(id), owner_id text not null,
    conversation_id text not null references conversations(id) on delete cascade,
    entry_id text not null unique references entries(id) on delete cascade,
    instruction text not null, state text not null check(state in ('queued','started','finished','interrupted')),
    turn_id text
  );
  create index project_result_dispatch on project_result_requests(state) where state in ('queued','started');
  `,
  /* 20: keep the original per-job scope and assignment limit across turns. */ workConstraintsSchema,
  /* 21: index existing assignment and reply links for the scoped exchange transcript. */ `
  create index delegation_parent_entry on delegations(parent_entry_id);
  create index delegation_question on delegations(question_id);
  create index assignment_children on assignment_admissions(parent_assignment_id);
  create index message_replies on entries(reply_to_id) where kind='message' and reply_to_id is not null;
  `,
  /* 22: an explicitly saved work result keeps its immutable body and source receipts in one transaction. */ `
  create table accepted_work_pages (
    id text primary key, space_id text not null references project_spaces(id) on delete cascade,
    work_id text not null unique, work_revision integer not null, chat_id text not null, entry_id text not null,
    revision_id text not null unique references artifact_revisions(id) on delete cascade,
    review_id text not null references review_decisions(id) on delete cascade,
    inputs text not null, body text not null, partial integer not null, created_at integer not null
  );
  create index accepted_pages_space on accepted_work_pages(space_id,created_at);
  `,
  /* 23: earlier questions stay open for free-text answers. */ `
  alter table chief_work add column question_choices text not null default '[]';
  `,
  /* 24: select a reviewed Page or a source-search result for private delivery to fai. */ PAGE_REQUEST_SCHEMA,
  /* 25: preserve the reviewed instruction for an explicitly selected project request. */ PROJECT_REQUEST_INSTRUCTIONS_SCHEMA,
  /* 26: persist the condition and outcome for each generation of a waiting brief. */ `
  alter table chief_wakes add column predicate text not null default '{"kind":"all"}';
  alter table chief_wakes add column due_at integer;
  alter table chief_wakes add column signaled_at integer;
  alter table chief_wakes add column cancel_ids text not null default '[]';
  create trigger brief_webhook_received after insert on routine_runs when new.trigger='webhook' begin
    update chief_wakes set signaled_at=new.started_at where state='pending' and signaled_at is null
      and json_extract(predicate,'$.kind')='webhook' and json_extract(predicate,'$.routineId')=new.routine_id
      and exists(select 1 from chief_work w where w.id=chief_wakes.work_id and w.state='waiting' and w.revision=chief_wakes.revision+1);
  end;
  `,
  /* 27: keep project missions out of ordinary model history. */ PROJECT_HISTORY_SCHEMA,
  /* 28: local recording sessions and reviewed meeting Pages. */ MEETING_SCHEMA,
  /* 29: local activity labels and code-review references. */ TASK_METADATA_SCHEMA,
  /* 30: owner-reviewed knowledge suggestions. */ KNOWLEDGE_SCHEMA,
  /* 31: local plugin ownership and interrupted file recovery. */ PLUGIN_SCHEMA,
  /* 32: retain host-owned knowledge suggestion provenance without inventing legacy sources. */ KNOWLEDGE_SOURCE_SCHEMA,
  /* 33: immutable routine retry lineage and original task snapshots. */ ROUTINE_RETRY_SCHEMA,
  /* 34: editable workflows and versioned run snapshots. */ WORKFLOW_SCHEMA,
  /* 35: local dashboard records. */ DASHBOARD_SCHEMA,
  /* 36: distinguish measured token counts from missing observations. */ TURN_USAGE_COVERAGE_SCHEMA,
  /* 37: workspace folders and paused workflow definitions. */ `
    alter table workflows add column folder text not null default '';
    alter table workflows add column paused integer not null default 0 check(paused in (0,1));
  `,
  /* 38: separately published, immutable dashboard snapshots. */ `
    create table dashboard_reports (
      id text primary key, title text not null, summary text not null, created_at integer not null,
      card_count integer not null, cards text not null, request_key text not null unique
    );
    create table dashboard_report_receipts (request_key text primary key);
  `,
  /* 39: explicit local CSV links. Imported dashboard snapshots keep their existing behavior. */ `
    create table dashboard_csv_sources (
      card_id text primary key references dashboard_cards(id) on delete cascade,
      path text not null, filename text not null, recipe text not null, digest text not null,
      last_successful_at integer not null, last_attempt_at integer not null, error text,
      generation integer not null default 0
    );
  `,
  /* 40: observed per-request USD receipts; earlier turns have no recorded price. */ `
    alter table turns add column reported_cost_usd_ticks integer;
    alter table turns add column partial_cost integer not null default 0;
  `
  ,/* 41: opt-in workflow delivery and replay protection, independent of run history. */ `
    alter table workflows add column webhook_token_hash text;
    create table workflow_webhook_events (
      workflow_id text not null references workflows(id) on delete cascade,
      event_hash text not null, payload_hash text not null, run_id text not null,
      received_at integer not null, primary key (workflow_id,event_hash)
    );
    create index workflow_delivery_time on workflow_webhook_events(workflow_id,received_at);
  `
]
