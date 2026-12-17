# Ember Agents — Workflows, Slash Commands, Artifacts & Checkpoints

## Workflows (`.ember/workflows/*.md`)
Workflows define ordered multi-step tasks with template variable expansion.

```markdown
---
name: audit-current-file
description: Review and verify the active file
---
1. Read {{file}} in {{workspace}}.
2. Inspect selected snippet: {{selection}}.
3. Run security checks and write a summary in walkthrough.md.
```

### Supported Variables
- `{{workspace}}`: Workspace root path
- `{{file}}`: Active editor file path
- `{{selection}}`: Currently selected text in the active editor

Run a workflow via Command Palette: `Ember AI: Run Workflow` (`ember-ai.runWorkflow`).

---

## Slash Commands in Chat
- `/plan <task>` — Starts a plan-only agent run (`plan.md` and `tasks.md`, no file edits).
- `/goal <task>` — Runs an agent task with tools, approval gates, checkpoints, and `walkthrough.md`.
- `/grill-me <task>` — Asks 3–5 clarifying questions before planning (no edits).
- `/review <file>` — Launches a read-only `reviewer` subagent on the target file.
- `/verify` — Launches security & verification checks and produces `security-report.md`.
- `/browser <url>` — Requests approval to verify a URL via configured MCP browser or external browser fallback.
- `/schedule <task>` — Schedules a recurring plan run every 15m while IDE is open (requires `ember-ai.scheduler.enabled: true`).
- `/learn [rule]` — Converts the last user prompt/correction into an `always_on` rule under `.ember/rules/`.
- `/skill <name>` — Runs a workspace skill as an agent task.
- `/checkpoint` — Creates a manual checkpoint snapshot under `.ember/checkpoints/`.
- `/rollback <runId>` — Restores files from a run checkpoint.

---

## Artifacts (`.ember/artifacts/<runId>/`)
Every agent run creates a run directory containing (with secrets redacted):
- `plan.md`
- `tasks.md`
- `walkthrough.md` (what changed, why, commands run, verification results)
- `diff.patch` (when files are modified)
- `test-report.md` (when `run_tests` runs)
- `security-report.md` (when `run_security_checks` runs)
- `tool-calls.json` (audit log of every tool call and permission decision)

Browse and open artifacts in **Ember AI → Artifacts** or **Ember AI → Agents**.

## Checkpoints & Rollback (`.ember/checkpoints/<runId>/`)
- Before any `write_file` or `apply_patch` edit, Ember Agents snapshots the original file under `.ember/checkpoints/<runId>/files/` (and records a `git stash create` reference if inside a git repository).
- Roll back via **Ember AI → Artifacts → Rollback Checkpoint**, `/rollback <runId>`, or `Ember AI: Rollback Run Checkpoint` (`ember-ai.rollbackRun`).
- Restores modified files to their pre-run contents and removes newly created files from that run.

## Experimental Optional Features
- **Scheduler** (`ember-ai.scheduler.enabled`, default `false`): Runs interval tasks only while Ember IDE is open.
- **Hooks** (`.ember/hooks.json`): Supports `beforeRun`, `afterRun`, `beforeToolCall`, `afterToolCall` for artifact writes or explicitly allowlisted commands.
- **MCP Client** (`.ember/mcp.json`): Stdio JSON-RPC 2.0 server support; every `mcp_call` requires explicit approval.
- **Browser Verification**: Uses Playwright/Chrome MCP server if configured in `.ember/mcp.json`, otherwise opens the URL in the user's external browser and writes `browser-verification.md`.
