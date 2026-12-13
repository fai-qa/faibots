// Rehearses database upgrades, a failure mid-migration and a restore, on disposable temp databases
// with synthetic data only. No real profile is ever touched.
import { createHash } from 'node:crypto'
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate, openDatabase, schemaVersion, transaction } from '../src/main/store/db'
import { createVerifiedBackup, restoreVerifiedBackup } from '../src/main/store/backup'
import { MIGRATIONS } from '../src/main/store/schema'

import { PROJECT_CONTENT_SCHEMA } from '../src/main/store/project-content-schema'
import { SESSION_SCHEMA } from '../src/main/store/session-schema'
import { PROJECT_IMPROVEMENTS_SCHEMA } from '../src/main/store/project-improvements-schema'
import { PROJECT_REQUEST_INSTRUCTIONS_SCHEMA } from '../src/main/store/project-request-instructions-schema'
import { ESCALATION_SCHEMA } from '../src/main/store/escalation-schema'

import { ASSIGNMENT_BUDGET_SCHEMA } from '../src/main/store/assignment-budget-schema'

import { workBriefSchema } from '../src/main/store/work-brief-schema'

import { TURN_CONTEXT_SCHEMA } from '../src/main/store/turn-context-schema'
import { DELEGATION_ATTEMPT_SCHEMA } from '../src/main/store/delegation-attempt-schema'
import { ARTIFACT_SAVE_SCHEMA } from '../src/main/store/artifact-save-schema'
import { KNOWLEDGE_SOURCE_SCHEMA } from '../src/main/knowledge/schema'
import { ROUTINE_RETRY_SCHEMA } from '../src/main/store/routine-retry-schema'
import { WORKFLOW_SCHEMA } from '../src/main/workflows/schema'
import { DASHBOARD_SCHEMA } from '../src/main/dashboard/schema'
import { TURN_USAGE_COVERAGE_SCHEMA } from '../src/main/store/turn-usage-schema'
import { workflowRepository } from '../src/main/workflows/repository'

const KNOWLEDGE_SOURCE_VERSION = MIGRATIONS.indexOf(KNOWLEDGE_SOURCE_SCHEMA) + 1
const ROUTINE_RETRY_VERSION = MIGRATIONS.indexOf(ROUTINE_RETRY_SCHEMA) + 1
const WORKFLOW_VERSION = MIGRATIONS.indexOf(WORKFLOW_SCHEMA) + 1
const DASHBOARD_VERSION = MIGRATIONS.indexOf(DASHBOARD_SCHEMA) + 1
const USAGE_COVERAGE_VERSION = MIGRATIONS.indexOf(TURN_USAGE_COVERAGE_SCHEMA) + 1
const CONTEXT_VERSION = MIGRATIONS.indexOf(TURN_CONTEXT_SCHEMA) + 1
const ATTEMPT_VERSION = MIGRATIONS.indexOf(DELEGATION_ATTEMPT_SCHEMA) + 1
const SAVE_VERSION = MIGRATIONS.indexOf(ARTIFACT_SAVE_SCHEMA) + 1
const BRIEF_VERSION = MIGRATIONS.indexOf(workBriefSchema) + 1
const BUDGET_VERSION = MIGRATIONS.indexOf(ASSIGNMENT_BUDGET_SCHEMA) + 1
const CONTENT_VERSION = MIGRATIONS.indexOf(PROJECT_CONTENT_SCHEMA) + 1
const SESSION_VERSION = MIGRATIONS.indexOf(SESSION_SCHEMA) + 1
const IMPROVEMENTS_VERSION = MIGRATIONS.indexOf(PROJECT_IMPROVEMENTS_SCHEMA) + 1
const CHAT_INSTRUCTION_VERSION = MIGRATIONS.indexOf(PROJECT_REQUEST_INSTRUCTIONS_SCHEMA) + 1
const ESCALATION_VERSION = MIGRATIONS.indexOf(ESCALATION_SCHEMA) + 1
const WORK_PAGE_VERSION = 22
const RESULT_REQUEST_VERSION = 19
const LATEST = MIGRATIONS.length
// A real upgrade may flush up to LATEST WAL commits on a shared Windows disk.
// Keep the longer budget local to these file-backed integration tests.
const DISK_TIMEOUT = 20_000

// Every user-data table, the version that introduced it, and the columns we seed and hash
// (new columns are included only when comparing a version that already contains them).
const TABLES: { name: string; since: number; cols: string[]; order: string }[] = [
  { name: 'workflows', since: WORKFLOW_VERSION, cols: ['id','name','revision','steps','updated_at'], order: 'id' },
  { name: 'workflow_runs', since: WORKFLOW_VERSION, cols: ['id','workflow_id','name','revision','status','started_at','updated_at','snapshot'], order: 'id' },
  { name: 'workflow_webhook_events', since: 41, cols: ['workflow_id','event_hash','payload_hash','run_id','received_at'], order: 'workflow_id,event_hash' },
  { name: 'dashboard_csv_sources', since: 39, cols: ['card_id','path','filename','recipe','digest','last_successful_at','last_attempt_at','error','generation'], order: 'card_id' },
  { name: 'dashboard_reports', since: 38, cols: ['id','title','summary','created_at','card_count','cards','request_key'], order: 'id' },
  { name: 'dashboard_report_receipts', since: 38, cols: ['request_key'], order: 'request_key' },
  { name: 'dashboard_cards', since: DASHBOARD_VERSION, cols: ['id','title','content','position','wide','updated_at','bot_id','conversation_id','turn_id'], order: 'id' },
  { name: 'dashboard_tool_receipts', since: DASHBOARD_VERSION, cols: ['invocation','card_id'], order: 'invocation' },
  { name:'meetings', since:28, cols:['id','bot_id','data'], order:'id' },
  { name:'meeting_chunks', since:28, cols:['meeting_id','sequence','bytes','sha256'], order:'meeting_id,sequence' },
  { name:'meeting_pages', since:28, cols:['id','space_id','meeting_id','transcript_revision','summary_sha256','revision_id','review_id','body','created_at'], order:'id' },
  { name:'activity_tags', since:29, cols:['id','name','color'], order:'id' },
  { name:'activity_tag_links', since:29, cols:['activity_key','tag_id'], order:'activity_key,tag_id' },
  { name:'activity_pr_refs', since:29, cols:['id','activity_key','url','title','number','status'], order:'id' },
  { name:'knowledge_proposals', since:30, cols:['id','bot_id','change','before_text','baseline','status','error','request_id','created_at','updated_at'], order:'id' },
  { name:'plugin_bundles', since:31, cols:['id','data'], order:'id' },
  { name:'plugin_file_journal', since:31, cols:['id','data'], order:'id' },
  { name: 'project_request_instructions', since: CHAT_INSTRUCTION_VERSION, cols: ['entry_id','project_id','candidate_id'], order: 'entry_id' },
  { name:'accepted_work_pages', since:WORK_PAGE_VERSION, order:'id',
    cols:['id','space_id','work_id','work_revision','chat_id','entry_id','revision_id','review_id','inputs','body','partial','created_at'] },
  { name: 'project_result_requests', since: RESULT_REQUEST_VERSION,
    cols: ['id','session_id','answer_id','owner_id','conversation_id','entry_id','instruction','state','turn_id'], order: 'id' },
  { name: 'turn_context_receipts', since: CONTEXT_VERSION, cols: ['turn_id','conversation_id','session_id','project_id','payload'], order: 'turn_id' },
  { name: 'delegation_attempts', since: ATTEMPT_VERSION, cols: ['assignment_id','original_lease','late_text','observed_at'], order: 'assignment_id' },
  { name: 'artifact_saves', since: SAVE_VERSION, cols: ['run_id','project_id','artifact_id','pinned_root','provenance','state','sha256','revision_id'], order: 'run_id' },
  { name: 'chief_work', since: BRIEF_VERSION, cols: ['id','conversation_id','user_entry_id','objective','revision','state'], order: 'id' },
  { name: 'chief_decisions', since: BRIEF_VERSION, cols: ['work_id','revision','decision','note','pending_reply'], order: 'work_id,revision' },
  { name: 'chief_wakes', since: BRIEF_VERSION, cols: ['work_id','revision','state','entry_id'], order: 'work_id,revision' },
  { name: 'chief_work_turns', since: BRIEF_VERSION, cols: ['turn_id','work_id','work_revision'], order: 'turn_id' },
  { name: 'specialist_escalations', since: ESCALATION_VERSION, cols: ['id','signature','source_chat','specialist_id','chief_chat','chief_id','work_id','scope','pins','question','excerpts','destination_entry','created_at','work_revision'], order: 'id' },
  { name: 'session_hosts', since: SESSION_VERSION, cols: ['host_key','host_id'], order: 'host_id' },
  { name: 'session_environments', since: SESSION_VERSION, cols: ['host_id','root_key','environment_id'], order: 'environment_id' },
  { name: 'project_sessions', since: SESSION_VERSION, cols: ['id','project_id','host_id','environment_id','owner_id','label','mode','parent_id','engine','sources','created_at'], order: 'id' },
  { name: 'project_answers', since: SESSION_VERSION, cols: ['id','session_id','query','payload','created_at'], order: 'id' },
  { name: 'project_history_selection', since: SESSION_VERSION, cols: ['session_id','answer_id'], order: 'session_id,answer_id' },
  { name: 'improvement_candidates', since: IMPROVEMENTS_VERSION, cols: ['id','project_id','version','instruction','required_text','matched','heldout','base','decision','created_at','reviewed_at'], order: 'id' },
  { name: 'improvement_runs', since: IMPROVEMENTS_VERSION, cols: ['run_id','candidate_id','lane','baseline_id','observed','reason','sha256','created_at'], order: 'run_id' },
  { name: 'improvement_history', since: IMPROVEMENTS_VERSION, cols: ['seq','project_id','before_id','after_id','action','created_at'], order: 'seq' },
  { name: 'project_spaces', since: CONTENT_VERSION, cols: ['id', 'project_id', 'name'], order: 'id' },
  { name: 'library_items', since: CONTENT_VERSION, cols: ['id', 'owner_id'], order: 'id' },
  { name: 'library_revisions', since: CONTENT_VERSION, cols: ['item_id', 'revision', 'source_id'], order: 'item_id,revision' },
  { name: 'library_access', since: CONTENT_VERSION, cols: ['project_id', 'item_id', 'selected', 'revoked'], order: 'project_id,item_id' },
  { name: 'project_context', since: CONTENT_VERSION, cols: ['run_id', 'space_id', 'rubric', 'sources', 'baseline_run_id'], order: 'run_id' },
  { name: 'space_pages', since: CONTENT_VERSION, cols: ['id', 'run_id', 'revision_id', 'review_id', 'created_at'], order: 'id' },
  { name: 'project_run_turns', since: CONTENT_VERSION, cols: ['run_id', 'turn_id', 'phase'], order: 'run_id,turn_id' },
  { name: 'project_evaluations', since: CONTENT_VERSION, cols: ['run_id', 'observed', 'reason', 'revision_id', 'reviewer', 'turns', 'created_at'], order: 'run_id' },
  { name: 'evaluation_trials', since: CONTENT_VERSION, cols: ['id', 'run_id', 'candidate_id', 'outcome', 'reason', 'created_at', 'integrity', 'contract'], order: 'id' },
  { name: 'settings', since: 1, cols: ['id', 'data'], order: 'id' },
  { name: 'bots', since: 1, cols: ['id', 'name', 'handle', 'avatar', 'model', 'tool_permissions', 'created_at', 'updated_at'], order: 'id' },
  { name: 'conversations', since: 1, cols: ['id', 'kind', 'title', 'bot_ids', 'last_entry_at', 'created_at', 'updated_at'], order: 'id' },
  { name: 'entries', since: 1, cols: ['id', 'conversation_id', 'seq', 'kind', 'author', 'text', 'created_at', 'updated_at'], order: 'id' },
  { name: 'bot_context', since: 1, cols: ['conversation_id', 'bot_id', 'last_seen_seq', 'summary', 'engine_session_id'], order: 'conversation_id, bot_id' },
  { name: 'providers', since: 1, cols: ['id', 'kind', 'label', 'created_at', 'updated_at'], order: 'id' },
  { name: 'memory_profiles', since: 1, cols: ['bot_id', 'content', 'updated_at'], order: 'bot_id' },
  { name: 'memory_facts', since: 1, cols: ['rid', 'id', 'bot_id', 'text', 'created_by', 'created_at', 'updated_at'], order: 'rid' },
  { name: 'secrets', since: 1, cols: ['id', 'name', 'bot_id', 'created_at', 'updated_at'], order: 'id' },
  { name: 'mcp_servers', since: 1, cols: ['id', 'name', 'data', 'created_at', 'updated_at'], order: 'id' },
  { name: 'turns', since: 2, cols: ['id', 'bot_id', 'conversation_id', 'conversation_kind', 'trigger', 'status', 'started_at', 'ended_at'], order: 'id' },
  { name: 'routines', since: 2, cols: ['id', 'bot_id', 'name', 'prompt', 'schedule', 'created_at', 'updated_at'], order: 'id' },
  { name: 'routine_runs', since: 2, cols: ['id', 'routine_id', 'bot_id', 'trigger', 'status', 'started_at'], order: 'id' },
  { name: 'actions', since: 3, cols: ['id', 'bot_id', 'conversation_id', 'tool_name', 'input_digest', 'capability', 'state', 'created_at', 'updated_at'], order: 'id' },
  { name: 'automatic_run_admissions', since: 4, cols: ['id', 'bot_id', 'started_at'], order: 'id' },
  { name: 'projects', since: 6, cols: ['id', 'name', 'description', 'created_at', 'updated_at'], order: 'id' },
  { name: 'project_sources', since: 6, cols: ['id', 'project_id', 'attachment_id', 'name', 'sha256', 'size_bytes', 'kind', 'created_at'], order: 'id' },
  { name: 'artifacts', since: 6, cols: ['id', 'project_id', 'name', 'created_at', 'updated_at'], order: 'id' },
  { name: 'artifact_revisions', since: 6, cols: ['id', 'artifact_id', 'revision_no', 'sha256', 'provenance', 'created_at'], order: 'id' },
  { name: 'review_decisions', since: 6, cols: ['id', 'artifact_revision_id', 'rubric', 'reviewer', 'decision', 'explanation', 'created_at'], order: 'id' },
  { name: 'journey_runs', since: 7, cols: ['id', 'project_id', 'artifact_id', 'status', 'budgets', 'started_at', 'ended_at'], order: 'id' },
  { name: 'delegations', since: 8, cols: ['id', 'caller_id', 'child_id', 'input_hash', 'parent_entry_id', 'question_id', 'state', 'lease', 'engine', 'system_hash', 'receipt', 'delivered_at', 'created_at', 'updated_at'], order: 'id' },
  { name: 'assignment_admissions', since: BUDGET_VERSION, cols: ['assignment_id', 'root_turn_id', 'root_conversation_id', 'parent_assignment_id', 'created_at'], order: 'assignment_id' }
]

/** Insert synthetic rows into every table that exists at schema version v (ids are tagged by v). */
function seed(db: DatabaseSync, v: number): void {
  const t = `v${v}`
  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args)
  if (v === 1) run(`insert into settings (id, data) values (1, ?)`, '{"synthetic":true}')
  run(`insert into bots (id, name, handle, avatar, model, tool_permissions, created_at, updated_at) values (?, ?, ?, 'a', 'm', ?, 1, 2)`,
    `bot-${t}`, `Bot ${t}`, `bot_${t}`, `{"read":"allow","${t}":"ask"}`)
  run(`insert into conversations (id, kind, title, bot_ids, last_entry_at, created_at, updated_at) values (?, 'dm', ?, ?, 3, 1, 2)`,
    `conv-${t}`, `Conv ${t}`, `["bot-${t}"]`)
  run(`insert into entries (id, conversation_id, seq, kind, author, text, created_at, updated_at) values (?, ?, 1, 'message', 'user', ?, 1, 2)`,
    `entry-${t}`, `conv-${t}`, `hello synthetic ${t}`)
  run(`insert into bot_context (conversation_id, bot_id, last_seen_seq, summary, engine_session_id) values (?, ?, 1, 'sum', ?)`,
    `conv-${t}`, `bot-${t}`, `session-${t}`)
  run(`insert into providers (id, kind, label, created_at, updated_at) values (?, 'openai', ?, 1, 2)`, `prov-${t}`, `Provider ${t}`)
  run(`insert into memory_profiles (bot_id, content, updated_at) values (?, ?, 2)`, `bot-${t}`, `profile ${t}`)
  run(`insert into memory_facts (rid, id, bot_id, text, created_by, created_at, updated_at) values (?, ?, ?, ?, 'user', 1, 2)`,
    v, `fact-${t}`, `bot-${t}`, `zebra${t} remembers the quokka`)
  run(`insert into secrets (id, name, bot_id, created_at, updated_at) values (?, ?, ?, 1, 2)`, `sec-${t}`, `NAME_${t}`, `bot-${t}`)
  run(`insert into mcp_servers (id, name, data, created_at, updated_at) values (?, ?, '{}', 1, 2)`, `mcp-${t}`, `mcp ${t}`)
  if (v >= 2) {
    run(`insert into turns (id, bot_id, conversation_id, conversation_kind, trigger, status, started_at, ended_at) values (?, ?, ?, 'dm', 'user', 'ok', 1, 2)`,
      `turn-${t}`, `bot-${t}`, `conv-${t}`)
    run(`insert into routines (id, bot_id, name, prompt, schedule, created_at, updated_at) values (?, ?, ?, 'p', 'daily', 1, 2)`,
      `rout-${t}`, `bot-${t}`, `Routine ${t}`)
    if (v >= ROUTINE_RETRY_VERSION) {
      run(`insert into routine_runs (id, routine_id, bot_id, trigger, status, started_at, task_prompt, turn_id) values (?, ?, ?, 'schedule', 'error', 1, ?, ?)`,
        `run-${t}`, `rout-${t}`, `bot-${t}`, `Recorded task ${t}`, `turn-${t}`)
      run(`insert into routine_runs (id, routine_id, bot_id, trigger, status, started_at, retry_of_run_id, task_prompt, turn_id) values (?, ?, ?, 'manual', 'done', 2, ?, ?, ?)`,
        `retry-${t}`, `rout-${t}`, `bot-${t}`, `run-${t}`, `Recorded task ${t}`, `turn-${t}`)
    } else run(`insert into routine_runs (id, routine_id, bot_id, trigger, status, started_at) values (?, ?, ?, 'schedule', 'ok', 1)`,
      `run-${t}`, `rout-${t}`, `bot-${t}`)
  }
  if (v >= 3) {
    run(`insert into actions (id, bot_id, conversation_id, tool_name, input_digest, capability, state, created_at, updated_at) values (?, ?, ?, 'tool', 'digest', 'cap', 'prepared', 1, 2)`,
      `act-${t}`, `bot-${t}`, `conv-${t}`)
  }
  if (v >= 4) run(`insert into automatic_run_admissions (id, bot_id, started_at) values (?, ?, 1)`, `adm-${t}`, `bot-${t}`)
  if (v >= 6) {
    run(`insert into projects (id, name, description, created_at, updated_at) values (?, ?, ?, 1, 2)`, `proj-${t}`, `Project ${t}`, `desc ${t}`)
    run(`insert into project_sources (id, project_id, attachment_id, name, sha256, size_bytes, kind, created_at) values (?, ?, ?, ?, ?, 10, 'md', 1)`,
      `src-${t}`, `proj-${t}`, `att-${t}`, `note ${t}`, 'a'.repeat(64))
    run(`insert into artifacts (id, project_id, name, created_at, updated_at) values (?, ?, ?, 1, 2)`, `art-${t}`, `proj-${t}`, `proposal ${t}`)
    run(`insert into artifact_revisions (id, artifact_id, revision_no, sha256, provenance, created_at) values (?, ?, 1, ?, '{}', 1)`,
      `rev-${t}`, `art-${t}`, 'b'.repeat(64))
    run(`insert into review_decisions (id, artifact_revision_id, rubric, reviewer, decision, explanation, created_at) values (?, ?, ?, 'user', 'accepted', '', 1)`,
      `dec-${t}`, `rev-${t}`, `rubric ${t}`)
  }
  if (v >= WORK_PAGE_VERSION) {
    run('insert into accepted_work_pages values (?,?,?,?,?,?,?,?,?,?,?,?)',
      'work-page-'+t,'proj-'+t,'work-'+t,3,'conv-'+t,'entry-'+t,'rev-'+t,'dec-'+t,
      '{"results":[],"handoffs":[],"attachments":[],"evidenceIds":[]}','Comparison memo',0,3)
  }
  if (v >= 7) {
    run(`insert into journey_runs (id, project_id, artifact_id, status, budgets, started_at, ended_at) values (?, ?, ?, 'complete', '{}', 1, 2)`,
      `jr-${t}`, `proj-${t}`, `art-${t}`)
  }
  if (v >= 8) {
    run(`insert into delegations (id, caller_id, child_id, input_hash, parent_entry_id, question_id,
      state, engine, system_hash, receipt, delivered_at, created_at, updated_at)
      values (?, ?, ?, ?, ?, ?, 'answered', 'native', ?, '{"text":"synthetic reply"}', 3, 1, 2)`,
      `work-${t}`, `bot-${t}`, 'bot-v1', 'c'.repeat(64), `entry-${t}`, 'entry-v1', 'd'.repeat(64))
  }
  if (v >= ESCALATION_VERSION) {
    run("insert into specialist_escalations values (?,'signature',?,?,?, ?,null,null,'[]','question','[]',?,1,null)", `handoff-${t}`, `conv-${t}`, `bot-${t}`, `conv-${t}`, `bot-${t}`, `entry-${t}`)
  }
  if (v >= SESSION_VERSION) {
    run('insert into session_hosts values (?,?)', `key-${t}`, `host-${t}`)
    run('insert into session_environments values (?,?,?)', `host-${t}`, `root-${t}`, `env-${t}`)
    run("insert into project_sessions values (?,?,?,?,?,'Example','fresh',null,'local','[]',1)", `sess-${t}`, `proj-${t}`, `host-${t}`, `env-${t}`, `bot-${t}`)
    run("insert into project_answers values (?,?,'question','{}',2)", `answer-${t}`, `sess-${t}`)
    run('insert into project_history_selection values (?,?)', `sess-${t}`, `answer-${t}`)
  }
  if (v >= RESULT_REQUEST_VERSION) {
    run("insert into project_result_requests(id,session_id,answer_id,owner_id,conversation_id,entry_id,instruction,state) values (?,?,?,?,?,?,?,'queued')",
      `result-${t}`, `sess-${t}`, `answer-${t}`, `bot-${t}`, `conv-${t}`, `entry-${t}`, 'Summarize the selected evidence')
  }
  if (v >= CONTENT_VERSION) {
    // The project insert already created its Space. Seed every other content row explicitly.
    run('insert into library_items values (?,?)', `src-${t}`, `proj-${t}`)
    run('insert into library_revisions values (?,1,?)', `src-${t}`, `src-${t}`)
    run('insert into library_access values (?,?,1,0)', `proj-${t}`, `src-${t}`)
    run("insert into project_context values (?,?,?,'[]',null)", `jr-${t}`, `proj-${t}`, `rubric ${t}`)
    run("insert into project_run_turns values (?,?,'draft')", `jr-${t}`, `turn-${t}`)
    run('insert into space_pages values (?,?,?,?,1)', `page-${t}`, `jr-${t}`, `rev-${t}`, `dec-${t}`)
    run("insert into project_evaluations values (?,'complete','accepted',?,'user',1,2)", `jr-${t}`, `rev-${t}`)
    run("insert into evaluation_trials values (?,?,?,'passed','accepted',3,'verified','accepted')", v, `jr-${t}`, `jr-${t}`)
  }
  if (v >= CONTEXT_VERSION) run("insert into turn_context_receipts values (?,?,null,null,?)",`turn-${t}`,`conv-${t}`,JSON.stringify({engine:'local-search'}))
  if (v >= ATTEMPT_VERSION) run("insert into delegation_attempts values(?,?,'fixture observation',4)",`work-${t}`,'synthetic-closed-lease')
  if (v >= SAVE_VERSION) run("insert into artifact_saves values (?,?,?,'synthetic','{}','linked',?,null,?)",`jr-${t}`,`proj-${t}`,`art-${t}`,'b'.repeat(64),`rev-${t}`)
  if (v >= BRIEF_VERSION) {
    run("insert into chief_work(id,conversation_id,user_entry_id,objective,deliverable,checks,state,revision,updated_at) values (?,?,?,'brief','draft','review','active',3,1)", `brief-${t}`,`conv-${t}`,`entry-${t}`)
    run("insert into chief_decisions values (?,2,'answer','two copies',1,1)", `brief-${t}`)
    run("insert into chief_wakes(work_id,revision,state,entry_id) values (?,2,'finished',?)",`brief-${t}`,`entry-${t}`)
    run("insert into chief_work_turns values (?,?,1)",`turn-${t}`,`brief-${t}`)
  }
  if (v >= BUDGET_VERSION) run(`insert into assignment_admissions values (?, ?, ?, ?, 1)`, `work-${t}`, `root-${t}`, `conv-${t}`, 'work-v8')
  if (v >= IMPROVEMENTS_VERSION) {
    run("insert into journey_runs(id,project_id,status,started_at) values(?,?,'complete',1)", `held-${t}`,`proj-${t}`)
    run("insert into improvement_candidates values(?,?,1,'Use this heading','Next step',?,?,null,'approved',1,2)",`candidate-${t}`,`proj-${t}`,`jr-${t}`,`held-${t}`)
    run("insert into improvement_runs values(?,?,'matched',?,'passed','Checked','sha',3)",`jr-${t}`,`candidate-${t}`,`held-${t}`)
    run("insert into improvement_history values(?,?,null,?,'publish',4)",v,`proj-${t}`,`candidate-${t}`)
  }
  if (v >= CHAT_INSTRUCTION_VERSION) {
    run('insert into project_request_instructions values(?,?,?)',`entry-${t}`,`proj-${t}`,`candidate-${t}`)
  }
  if (v >= 28) {
    run('insert into meetings values (?,?,?)', `meeting-${t}`,`bot-${t}`,JSON.stringify({title:'Synthetic meeting',state:'recorded',bytes:3}))
    run('insert into meeting_chunks values (?,?,?,?)',`meeting-${t}`,0,Buffer.from([1,2,3]),'e'.repeat(64))
    run('insert into meeting_pages values (?,?,?,?,?,?,?,?,?)',`meeting-page-${t}`,`proj-${t}`,`meeting-${t}`,1,'f'.repeat(64),`rev-${t}`,`dec-${t}`,'Reviewed summary',1)
  }
  if (v >= 29) {
    run('insert into activity_tags values (?,?,?)',`tag-${t}`,`Review ${t}`,'blue')
    run('insert into activity_tag_links values (?,?)',`turn:turn-${t}`,`tag-${t}`)
    run('insert into activity_pr_refs values (?,?,?,?,?,?)',`pr-${t}`,`turn:turn-${t}`,'https://example.test/pull/1','Fixture review',1,'open')
  }
  if (v >= 30) run('insert into knowledge_proposals(id,bot_id,change,before_text,baseline,status,error,request_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)',`knowledge-${t}`,`bot-${t}`,'{"kind":"memory-fact","text":"Fixture fact"}','','baseline','pending',null,`request-${t}`,1,1)
  if (v >= KNOWLEDGE_SOURCE_VERSION) run('update knowledge_proposals set source=? where id=?',
    JSON.stringify({ conversationId: `conv-${t}`, turnId: `turn-${t}`, entryId: `entry-${t}` }), `knowledge-${t}`)
  if (v >= 31) {
    run('insert into plugin_bundles values (?,?)',`bundle-${t}`,'{"manifest":{"id":"fixture"},"owned":[]}')
    run('insert into plugin_file_journal values (?,?)',`journal-${t}`,'[]')
  }
  if (v >= WORKFLOW_VERSION) {
    const name = 'Review a client brief'
    const steps = [
      { id: 'draft', name: 'Draft summary', kind: 'task', botId: `bot-${t}`, prompt: 'Summarize the brief.' },
      { id: 'review', name: 'Review summary', kind: 'review' }
    ]
    const snapshot = {
      steps, input: 'Synthetic client brief', output: 'Synthetic summary', cursor: 1,
      receipts: [{ status: 'done', output: 'Synthetic summary', conversationId: `conv-${t}`, startedAt: 1, endedAt: 2 },
        { status: 'waiting', startedAt: 2 }]
    }
    run('insert into workflows(id,name,revision,steps,updated_at) values (?,?,2,?,2)', `workflow-${t}`, name, JSON.stringify(steps))
    run(`insert into workflow_runs(id,workflow_id,name,revision,status,started_at,updated_at,snapshot)
      values (?,?,?,2,'waiting',1,2,?)`, `workflow-run-${t}`, `workflow-${t}`, name, JSON.stringify(snapshot))
    if (v >= 41) {
      run('update workflows set webhook_token_hash=? where id=?', 'a'.repeat(64), `workflow-${t}`)
      run('insert into workflow_webhook_events(workflow_id,event_hash,payload_hash,run_id,received_at) values(?,?,?,?,?)',
        `workflow-${t}`, 'b'.repeat(64), 'c'.repeat(64), `workflow-run-${t}`, 1)
    }
  }
  if (v >= 38) {
    const snapshot = [{title:'Reviewed',updatedAt:2,content:{kind:'number',value:0}}]
    run('insert into dashboard_reports values (?,?,?,?,?,?,?)', 'report-'+t, 'Reviewed', 'Summary', 2, 1, JSON.stringify(snapshot), 'request-'+t)
    run('insert into dashboard_report_receipts values (?)', 'request-'+t)
  }
  if (v >= DASHBOARD_VERSION) {
    const origin = [`conv-${t}`, `bot-${t}`, `turn-${t}`, `act-${t}`]
    const chart = { kind: 'chart', points: [{ label: 'Monday', value: 2 }, { label: 'Tuesday', value: 3 }], unit: 'reviews' }
    run(`insert into dashboard_cards(id,title,content,position,wide,updated_at,bot_id,conversation_id,turn_id)
      values (?,?,?,50,1,2,?,?,?)`, `card-${t}`, 'Review progress', JSON.stringify(chart), origin[1]!, origin[0]!, origin[2]!)
    run('insert into dashboard_tool_receipts(invocation,card_id) values (?,?)', JSON.stringify(origin), `card-${t}`)
    if (v >= 39) run('insert into dashboard_csv_sources values (?,?,?,?,?,?,?,?,?)', `card-${t}`, 'fixture.csv', 'fixture.csv', '{}', 'fixture', 1, 2, null, 0)
  }
  if (v >= USAGE_COVERAGE_VERSION) run('update turns set usage_coverage=? where id=?', 'complete', `turn-${t}`)
}

interface Snapshot { counts: Record<string, number>; hash: string }

/** Row counts and a sha256 over the seeded columns of every table that exists at the given version. */
function snapshot(db: DatabaseSync, version: number): Snapshot {
  const counts: Record<string, number> = {}
  const h = createHash('sha256')
  for (const table of TABLES.filter((x) => x.since <= version)) {
    const cols = [...table.cols,
      ...(table.name === 'turns' && version >= USAGE_COVERAGE_VERSION ? ['usage_coverage'] : []),
      ...(table.name === 'knowledge_proposals' && version >= KNOWLEDGE_SOURCE_VERSION ? ['source'] : []),
      ...(table.name === 'routine_runs' && version >= ROUTINE_RETRY_VERSION ? ['retry_of_run_id', 'task_prompt', 'turn_id'] : [])]
    const rows = db.prepare(`select ${cols.join(', ')} from ${table.name} order by ${table.order}`).all()
    counts[table.name] = rows.length
    h.update(`${table.name}:${JSON.stringify(rows)}\n`)
  }
  return { counts, hash: h.digest('hex') }
}

function assertClean(db: DatabaseSync): void {
  expect(db.prepare('pragma foreign_key_check').all()).toEqual([])
  expect(db.prepare('pragma integrity_check').all()).toEqual([{ integrity_check: 'ok' }])
}

function fileHash(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/** A raw database migrated to `version`, with synthetic rows seeded at every version on the way. */
function build(path: string, version: number): DatabaseSync {
  const db = new DatabaseSync(path)
  try {
    db.exec('pragma journal_mode = wal')
    db.exec('pragma foreign_keys = on')
    // Build each disposable starting point with one durable commit. migrate uses
    // nested savepoints. The upgrade or rollback being tested runs after commit.
    transaction(db, () => {
      for (let v = 1; v <= version; v++) {
        migrate(db, MIGRATIONS.slice(0, v))
        seed(db, v)
      }
    })
    return track(db)
  } catch (error) {
    db.close()
    throw error
  }
}

let dir = ''
let open: DatabaseSync[] = []
const track = (db: DatabaseSync) => { open.push(db); return db }
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'faibots-migration-')); open = [] })
afterEach(() => {
  for (const db of open) { try { db.close() } catch { /* already closed */ } }
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})

describe('migration rehearsal (disposable data)', { timeout: DISK_TIMEOUT }, () => {
  it('upgrades a chain of populated versions to latest without losing or altering rows', () => {
    const db = build(join(dir, 'chain.db'), LATEST - 1)
    expect(db.isTransaction).toBe(false)
    expect(db.prepare('pragma synchronous').get()).toEqual({ synchronous: 2 })
    expect(schemaVersion(db)).toBe(LATEST - 1)
    const before = snapshot(db, LATEST - 1)
    for (const t of TABLES.filter((x) => x.since <= LATEST - 1)) expect(before.counts[t.name]).toBeGreaterThan(0)

    migrate(db)
    expect(schemaVersion(db)).toBe(LATEST)
    const after = snapshot(db, LATEST - 1)
    expect(after.counts).toEqual(before.counts)
    expect(after.hash).toBe(before.hash)
    assertClean(db)

    // FTS index still finds a synthetic fact written at the first version, and the latest columns exist.
    const hit = db.prepare(`select f.id from memory_fts join memory_facts f on f.rid = memory_fts.rowid where memory_fts match 'zebrav1'`).all()
    expect(hit).toEqual([{ id: 'fact-v1' }])
    expect(db.prepare(`select engine_session_id, engine_binding from bot_context where bot_id = 'bot-v1'`).get())
      .toEqual({ engine_session_id: 'session-v1', engine_binding: null })
  })

  it('reopens the fully populated current schema without altering any user table', () => {
    const path = join(dir, 'current.db'), db = build(path, LATEST)
    const before = snapshot(db, LATEST)
    for (const table of TABLES) expect(before.counts[table.name]).toBeGreaterThan(0)
    assertClean(db)
    db.close()
    const reopened = track(openDatabase(path))
    expect(reopened.prepare('pragma synchronous').get()).toEqual({ synchronous: 2 })
    expect(schemaVersion(reopened)).toBe(LATEST)
    expect(snapshot(reopened, LATEST)).toEqual(before)
    const fixture = `v${LATEST}`
    expect(workflowRepository(reopened).run(`workflow-run-${fixture}`)).toMatchObject({
      status: 'waiting', output: 'Synthetic summary', cursor: 1, revision: 2,
      receipts: [{ conversationId: `conv-${fixture}`, status: 'done' }, { status: 'waiting' }]
    })
    const card = reopened.prepare(`select c.title,c.content,c.bot_id from dashboard_cards c join dashboard_tool_receipts r
      on c.id=r.card_id where r.invocation=?`).get(JSON.stringify([`conv-${fixture}`, `bot-${fixture}`, `turn-${fixture}`, `act-${fixture}`]))
    expect(card).toMatchObject({ title: 'Review progress', bot_id: `bot-${fixture}` })
    expect(JSON.parse(String(card?.content))).toMatchObject({ kind: 'chart', points: [{ value: 2 }, { value: 3 }] })
    assertClean(reopened)
  })

  it.each(Array.from({ length: LATEST }, (_, v) => v))('upgrades from version %i to latest cleanly', (from) => {
    const db = build(join(dir, `from-${from}.db`), from)
    expect(schemaVersion(db)).toBe(from)
    const before = snapshot(db, from)
    migrate(db)
    expect(schemaVersion(db)).toBe(LATEST)
    expect(snapshot(db, from)).toEqual(before)
    assertClean(db)
  })

  it('rolls back a failing last migration, keeps data, then succeeds with the correct list', () => {
    const db = build(join(dir, 'fail.db'), LATEST - 1)
    const before = snapshot(db, LATEST - 1)
    const broken = [...MIGRATIONS.slice(0, LATEST - 1), 'create table partial_change (a integer); insert into no_such_table values (1);']
    expect(() => migrate(db, broken)).toThrow(/no such table: no_such_table/)
    expect(db.isTransaction).toBe(false)
    expect(schemaVersion(db)).toBe(LATEST - 1)
    expect(db.prepare(`select name from sqlite_master where name = 'partial_change'`).all()).toEqual([])
    expect(snapshot(db, LATEST - 1)).toEqual(before)
    assertClean(db)

    migrate(db)
    expect(schemaVersion(db)).toBe(LATEST)
    expect(snapshot(db, LATEST - 1)).toEqual(before)
    assertClean(db)
  })

  it('refuses a database from a newer schema and leaves it untouched', () => {
    const path = join(dir, 'newer.db')
    const db = build(path, LATEST - 1)
    migrate(db)
    db.exec(`pragma user_version = ${LATEST + 1}`)
    const before = snapshot(db, LATEST - 1)
    db.exec('pragma wal_checkpoint(truncate)')
    db.close()
    const bytes = fileHash(path)

    const again = track(new DatabaseSync(path))
    expect(() => migrate(again)).toThrow(/newer than this app/)
    expect(schemaVersion(again)).toBe(LATEST + 1)
    again.close()
    expect(fileHash(path)).toBe(bytes)

    expect(() => openDatabase(path)).toThrow(/newer than this app/)
    const check = track(new DatabaseSync(path))
    expect(schemaVersion(check)).toBe(LATEST + 1)
    expect(snapshot(check, LATEST - 1)).toEqual(before)
  })

  it('restores a pre-upgrade copy byte-for-byte and it opens at the old version', () => {
    // Note: restoring a backup is the rollback path. Running an old binary against a newer schema
    // is NOT a rollback (DATABASE.md line 36); the old binary would refuse or misread it.
    const path = join(dir, 'live.db')
    const db = build(path, LATEST - 1)
    const before = snapshot(db, LATEST - 1)
    db.exec('pragma wal_checkpoint(truncate)')
    db.close()
    const backup = join(dir, 'backup.db')
    copyFileSync(path, backup)
    const backupHash = fileHash(backup)

    const upgraded = openDatabase(path)
    track(upgraded)
    expect(schemaVersion(upgraded)).toBe(LATEST)
    upgraded.close()

    const restored = join(dir, 'restored.db')
    copyFileSync(backup, restored)
    expect(fileHash(restored)).toBe(backupHash)
    const r = track(new DatabaseSync(restored))
    expect(schemaVersion(r)).toBe(LATEST - 1)
    expect(snapshot(r, LATEST - 1)).toEqual(before)
    assertClean(r)
  })

  it('makes a verified backup before a pending migration runs, and that backup restores the pre-upgrade database', () => {
    const path = join(dir, 'backed.db')
    const db = build(path, LATEST - 1)
    const before = snapshot(db, LATEST - 1)
    db.exec('pragma wal_checkpoint(truncate)')
    db.close()
    const preHash = fileHash(path)

    // openDatabase sees a pending migration and must back up first.
    const upgraded = track(openDatabase(path))
    expect(schemaVersion(upgraded)).toBe(LATEST)
    upgraded.close()

    // One timestamped backup of the main file, byte-for-byte identical to the pre-upgrade file,
    // plus copies of the -wal/-shm sidecars that existed at backup time.
    const backups = readdirSync(dir).filter((f) => f.includes('.backup-'))
    const mainBackup = backups.find((f) => f.startsWith('backed.db.backup-'))
    expect(mainBackup).toBeDefined()
    expect(fileHash(join(dir, mainBackup!))).toBe(preHash)
    expect(backups.some((f) => f.startsWith('backed.db-wal.backup-'))).toBe(true)
    expect(backups.some((f) => f.startsWith('backed.db-shm.backup-'))).toBe(true)

    // Putting the verified backup back yields the exact pre-upgrade database.
    rmSync(path, { force: true })
    copyFileSync(join(dir, mainBackup!), path)
    const restored = track(new DatabaseSync(path))
    expect(schemaVersion(restored)).toBe(LATEST - 1)
    expect(snapshot(restored, LATEST - 1)).toEqual(before)
    assertClean(restored)
  })

  it('refuses to back up a stale main file while a reader pins the WAL', () => {
    const path = join(dir, 'busy.db')
    const writer = build(path, 1)
    writer.exec('pragma busy_timeout = 0')
    const reader = track(new DatabaseSync(path))
    reader.exec('begin')
    expect(reader.prepare('select count(*) as n from bots').get()).toEqual({ n: 1 })
    writer.exec("update bots set name = 'New committed name'")
    expect(() => createVerifiedBackup(writer, path)).toThrow(/checkpoint/i)
    expect(readdirSync(dir).some(f => f.includes('.backup-'))).toBe(false)

    reader.exec('commit')
    const backup = createVerifiedBackup(writer, path)
    const copy = track(new DatabaseSync(backup.files.find(f => f.live === path)!.backup, { readOnly: true }))
    expect(copy.prepare('select name from bots').get()).toEqual({ name: 'New committed name' })
    assertClean(copy)
  })

  it('removes only new copies when a later sidecar backup already exists', () => {
    const path = join(dir, 'collision.db')
    const db = build(path, 1)
    const existing = 'collision.db-shm.backup-repeat'
    appendFileSync(join(dir, existing), 'preserve this file')
    expect(() => createVerifiedBackup(db, path, { stamp: 'repeat' })).toThrow(/EEXIST/)
    expect(readdirSync(dir).filter(name => name.includes('.backup-'))).toEqual([existing])
    expect(readFileSync(join(dir, existing), 'utf8')).toBe('preserve this file')
    expect(db.prepare('select count(*) as n from bots').get()).toEqual({ n: 1 })
    assertClean(db)
  })

  it('preserves an entire prior backup when a stamp is reused', () => {
    const path = join(dir, 'same-stamp.db')
    const db = build(path, 1)
    const original = createVerifiedBackup(db, path, { stamp: 'same' })
    db.exec("update bots set name = 'Later change'")
    expect(() => createVerifiedBackup(db, path, { stamp: 'same' })).toThrow(/EEXIST/)
    for (const file of original.files) expect(fileHash(file.backup)).toBe(file.hash)
    expect(db.prepare('select name from bots').get()).toEqual({ name: 'Later change' })
  })

  it.each(['', '-wal', '-shm'])('refuses a damaged db%s backup before replacing any live file', (suffix) => {
    const path = join(dir, 'damaged.db')
    const db = build(path, 1)
    const backup = createVerifiedBackup(db, path)
    db.exec("update bots set name = 'Keep the newer value'")
    db.close()
    const liveHash = fileHash(path)
    expect(liveHash).not.toBe(backup.hash)
    const damaged = backup.files.find(f => f.live === path + suffix)!
    appendFileSync(damaged.backup, 'corruption')

    expect(() => restoreVerifiedBackup(backup)).toThrow(/backup.*changed/i)
    expect(fileHash(path)).toBe(liveHash)
    const check = track(new DatabaseSync(path, { readOnly: true }))
    expect(check.prepare('select name from bots').get()).toEqual({ name: 'Keep the newer value' })
    assertClean(check)
  })

  it('stops before restore if the migration connection fails to close', () => {
    const path = join(dir, 'still-open.db')
    build(path, 1).close()
    const close = vi.spyOn(DatabaseSync.prototype, 'close').mockImplementationOnce(() => {
      throw new Error('Simulated close failure')
    })
    try {
      expect(() => openDatabase(path, [...MIGRATIONS.slice(0, 2), 'select * from no_such_table'])).toThrow('Simulated close failure')
    } finally {
      close.mockRestore()
    }
    // The first upgrade committed. Replacing it with the version 1 backup
    // while SQLite still owned the files would be unsafe.
    const check = track(new DatabaseSync(path, { readOnly: true }))
    expect(schemaVersion(check)).toBe(2)
    assertClean(check)
  })

  it('restores the verified backup when a migration fails, leaving the database byte-for-byte untouched', () => {
    const path = join(dir, 'failing.db')
    const db = build(path, LATEST - 1)
    const before = snapshot(db, LATEST - 1)
    db.exec('pragma wal_checkpoint(truncate)')
    db.close()
    const preHash = fileHash(path)

    // Commit one real migration first. Rolling back only the failing savepoint
    // cannot restore the old version or the original bytes.
    const broken = [...MIGRATIONS, 'create table partial_change (a integer); insert into no_such_table values (1);']
    expect(() => openDatabase(path, broken)).toThrow(/no such table: no_such_table/)

    // The failed migration left nothing behind: the live file is the verified pre-upgrade copy.
    expect(fileHash(path)).toBe(preHash)
    const check = track(new DatabaseSync(path))
    expect(schemaVersion(check)).toBe(LATEST - 1)
    expect(check.prepare(`select name from sqlite_master where name = 'partial_change'`).all()).toEqual([])
    expect(snapshot(check, LATEST - 1)).toEqual(before)
    assertClean(check)
    check.close()

    // The backup files remain for inspection, and the same database migrates cleanly afterwards.
    expect(readdirSync(dir).some((f) => f.startsWith('failing.db.backup-'))).toBe(true)
    const ok = track(openDatabase(path))
    expect(schemaVersion(ok)).toBe(LATEST)
    expect(snapshot(ok, LATEST - 1)).toEqual(before)
    assertClean(ok)
  })

  it('fails when the schema adds a table the rehearsal does not seed (future-table guard)', () => {
    // The known rehearsal limit: hashes cover seeded columns only, so a new migration's table
    // could silently pass unrehearsed. This test turns that into a hard failure.
    const db = track(new DatabaseSync(':memory:'))
    migrate(db)
    const actual = db
      .prepare(`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like 'memory_fts%' order by name`)
      .all()
      .map((r) => String(r['name']))
    const expected = TABLES.map((t) => t.name).sort()
    // When this fails, a new migration introduced a table: add it to TABLES and seed() it.
    expect(actual, 'every user table must be seeded and hashed by the rehearsal').toEqual(expected)
  })
})
