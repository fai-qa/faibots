# How a message becomes a reply

Suppose you ask a group, “@writer, check the budget in this brief.” There are three separate decisions. **Who gets a turn?** The group settings and your mention decide. **What would help?** A model can propose reading the file. **May it run?** The app checks access before it dispatches a faibots tool. A blocked read leaves the model without that evidence. You still need to check the answer.

This guide maps the chat runtime. For the controls see the [workspace guide](WORKSPACE.md). For measured outcomes see [benchmarks](BENCHMARKS.md). Links refer to the code in the same revision as this document.

## 1. Entry and ownership

The [runtime factory](../src/main/agent/index.ts) builds three engines. The [orchestrator](../src/main/agent/orchestrator.ts) records the message, schedules eligible bots, resolves each bot’s provider and supplies its workspace, allowed tools, conversation context and cancellation signal. A turn is one bot’s opportunity to respond. It can produce several messages or none.

The [turn recorder](../src/main/agent/turn-recorder.ts) turns streaming text, tool activity and reported usage into app records. A visible fragment alone cannot establish success. [Completion tests](../src/main/agent/loop-budget.test.ts) cover cancellation after partial text and unresolved action outcomes.

## 2. Who runs the turn?

| Route | Who advances the conversation | Tool boundary |
| --- | --- | --- |
| [Direct model](../src/main/agent/native-engine.ts) | faibots requests each step from a model adapter. “Native” here means the app owns this loop. The provider can be remote. | faibots dispatches tools through its registry. |
| [Claude Code](../src/main/agent/claude-code-engine.ts) | The Claude Code SDK runs the turn and manages its own context. The app requests up to 50 SDK turns. | The app supplies a tool bridge, a permission callback and a pre-tool hook for host operations. |
| [Codex](../src/main/agent/codex-engine.ts) | The Codex CLI runs its own thread and manages context. | Its own shell has no faibots approval callback. The app requests a read-only sandbox with shell disabled unless shell access is Always. With Always it requests workspace-write. |

Both external engines can receive admitted faibots tools through a bridge. Calls to those tools still face the app’s checks. The host’s internal operations and context limits are separate. [Claude Code tests](../src/main/agent/claude-code-engine.test.ts) and [Codex tests](../src/main/agent/codex-engine.test.ts) exercise the integration with test doubles. They do not measure a live account.

## 3. The native tool loop

1. Build this bot’s view of the conversation, consider compaction and prepare tool descriptions.
2. Stream one model step. An ordinary end finishes the turn. A refusal, context stop or output cutoff marks it incomplete.
3. For a tool step, process calls in order. A malformed input can fail before dispatch. Return the results together. A successful pass can end the turn here.
4. Recheck applicable inputs and continue if needed. After **25 steps**, a still-unfinished turn stops with a message. One step may request multiple tools. SDK retries, routing calls and summary requests mean this is not a limit of 25 network requests.

[Loop](../src/main/agent/native-engine.ts) · [Input checks](../src/main/agent/engine.ts) · [Step, pass and cutoff tests](../src/main/agent/native-engine.test.ts)

## 4. Records, retries and interruption

For eligible actions, the [action executor](../src/main/tools/action-executor.ts) claims an identity before dispatch and records a result. An existing receipt can satisfy a retry. If the outcome is uncertain, the app can require reconciliation instead of repeating a possible side effect. Live reads follow a separate path. Stopping a chat signals running and queued work. It cannot undo an operation already dispatched to another service.

[Recovery tests](../src/main/agent/action-recovery.test.ts) · [Storage and restore boundaries](PACKAGING.md)

<a id="routing"></a>
## 5. Who speaks next?

### 5.1 Direct messages

A user message in a direct chat schedules its bot. Missing credentials, an unavailable bot or a cancellation can still prevent a reply. For a reviewed specialist request, the selected recipient and files constrain the handoff.

<a id="group-turns"></a>
### 5.2 Groups

1. Groups allow up to **8 bots**. Explicit [mentions](../src/shared/mentions.ts) address eligible members first. `@everyone` and `@all` address the group. A direct mention selects the first responders. Other members can see group history.
2. With no mention, **Everyone reads** lets each eligible bot reply or pass. **Mentions only** asks the primary bot or the first eligible member. **Router** asks a direct default model to suggest handles. The [router](../src/main/agent/router.ts) sends the roster and up to 8,000 characters of the message, then keeps distinct recognized members. If routing fails, times out after 60 seconds or returns no usable names, the app asks nobody and explains how to proceed.
3. Later rounds consider posts by other bots. A mention can invite another reply. Under the open policy others may also pass or contribute. Disabling follow-ups, an empty round or a superseding message can end the sequence.
4. [Defaults](../src/shared/domain.ts) allow **3 rounds and 8 bot posts** per user message. The [orchestrator](../src/main/agent/orchestrator.ts) bounds the settings to 1–10 rounds and 1–50 posts. Concurrent replies draw from the same post budget.
5. [Serial queues](../src/main/agent/queue.ts) allow one active turn per conversation and bot. Different bots can work in parallel. A queued turn sees current conversation state when it starts, subject to its request scope.

[Group tests](../src/main/agent/orchestrator.test.ts) · [Mention and assignment tests](../src/main/agent/group-routing.test.ts)

<a id="handoffs"></a>
### 5.3 Asking another bot

A bot can propose a [direct exchange](../src/main/agent/collab-tools.ts) or a [background assignment](../src/main/agent/delegation-tools.ts). The [orchestrator](../src/main/agent/orchestrator.ts) checks the target, refuses self-calls and rejects a return to a bot already waiting in that chain.

- **3 nested handoffs** allow A → B → C → D. D cannot extend that path.
- A turn can ask up to [5 times](../src/shared/team.ts). Across branches, a chain has a shared budget of [12 assignments](../src/shared/work-brief.ts). A work brief can set a smaller allowance.
- The exchange sets a **10-minute cancellation timer** for the child turn. A direct caller waits for the result. A background caller can continue. The timer does not promise that the whole job finishes in ten minutes.

[Delegation tests](../src/main/agent/delegation.test.ts) · [Late results](../src/main/agent/late-delegation.test.ts)

<a id="history"></a>
## 6. Long conversations

<a id="system-prompt"></a>
### 6.1 System prompt

[Prompt assembly](../src/main/agent/prompt.ts) separates relatively stable instructions from changing facts such as the date. [History](../src/main/agent/history.ts) builds a speaker-aware view for this bot and adds turn-specific guidance. A provider decides whether any prompt caching applies.

### 6.2 Native compaction

The app estimates tokens by dividing prompt characters by 3.5 and rounding up. Above [70% by default](../src/main/store/settings.ts) of the model window, the app tries to summarize older messages with the bot’s model. It assumes a 200,000-token window if none is available. This is an estimate.

The [planner](../src/main/agent/compaction.ts) normally keeps the newest **12 message entries** verbatim. A summary only advances through the covered range. More messages can remain when only a portion fits. One oversized message can be shortened with an omission marker. The transcript stays in chat. A summary may lose details.

The [native engine](../src/main/agent/native-engine.ts) backs off proactive compaction for ten minutes after failure. If the first step instead throws a recognized length error, the engine can compact more aggressively, keeping **6** recent messages, and retry once. This requires enough history and a successful summary. [Boundary tests](../src/main/agent/native-engine.test.ts) cover both paths.

<a id="tools"></a>
## 7. Permissions, approval and redaction

The [registry](../src/main/tools/registry.ts) filters the tools offered for a turn and checks access at execution. [Permission resolution](../src/shared/permission-presets.ts) starts with a bot override, then the global setting, then the tool default. A preset can restrict the result.

- **Blocked.** A disabled tool or a revoked connector can be refused before execution.
- **Review required.** An [approval card](../src/main/tools/approvals.ts) pauses the request. Denial prevents dispatch. Changes to access or the selected target can invalidate approval.
- **Already allowed.** An Always rule or a permitted automatic exception can let the tool run without another card.

For approval text and finalized text results, the [vault](../src/main/secrets/vault.ts) replaces exact matches to known secret values at least six characters long, including supported connector credentials. The registry budgets 30,000 characters across result text blocks, plus a possible omission notice. This filter does not identify every sensitive fact, inspect every image or remove the original input a tool needs to execute. Review the information you share.

[Permission tests](../src/main/tools/registry.test.ts) · [Redaction tests](../src/main/secrets/vault.test.ts)
