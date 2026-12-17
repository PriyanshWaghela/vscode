# Ember Agents — Status & Capabilities

**Updated**: 2026-12-17

## Implemented Modules (`extensions/ember-ai/src/agents/`)
| Module | Responsibility | Status |
| --- | --- | --- |
| `agentManager.ts` | Orchestrates runs, skills/rules/workflows loading, approvals, checkpoints, lifecycle | Implemented |
| `agentRuntime.ts` | Plan/Goal/Review/Verify/Skill/Workflow execution loop, caps, `plan.md`/`tasks.md`/`walkthrough.md` | Implemented |
| `agentQueue.ts` | Concurrency-bounded run queue (`maxParallelAgents`, default 2) | Implemented & Tested |
| `subagents.ts` | Named subagents (`planner`, `coder`, `reviewer`, `tester`, `security`, `browser`) | Implemented |
| `skillLoader.ts` | `.ember/skills/*/SKILL.md` YAML frontmatter parser, enable/disable, relevance matching | Implemented & Tested |
| `ruleLoader.ts` | `.ember/rules/*.md` and `AGENTS.md` parser (`always_on`, `model_decision`, `glob`, `manual`) | Implemented & Tested |
| `workflowLoader.ts` | `.ember/workflows/*.md` ordered step parser + `{{workspace}}`, `{{file}}`, `{{selection}}` | Implemented & Tested |
| `artifactStore.ts` | `.ember/artifacts/<runId>/` (`plan.md`, `tasks.md`, `walkthrough.md`, `diff.patch`, `test-report.md`, `security-report.md`, `tool-calls.json`) with secret redaction | Implemented & Tested |
| `toolRegistry.ts` | 12 tools (`read_file`, `list_files`, `search_workspace`, `write_file`, `apply_patch`, `run_command`, `run_tests`, `create_artifact`, `update_task_list`, `run_security_checks`, `mcp_call`, `browser_check`) | Implemented & Tested |
| `permissions.ts` | `review` / `auto` / `turbo` presets, `autoApplyWrites` guard, subagent approval enforcement | Implemented & Tested |
| `checkpointManager.ts` | File snapshots under `.ember/checkpoints/<runId>/` + git stash ref, full rollback | Implemented & Tested |
| `slashCommands.ts` | Parses `/plan`, `/goal`, `/grill-me`, `/review`, `/verify`, `/browser`, `/schedule`, `/learn`, `/skill`, `/checkpoint`, `/rollback` | Implemented & Tested |
| `scheduler.ts` | Experimental IDE-open interval scheduler (`ember-ai.scheduler.enabled`, default `false`) | Implemented (Experimental) |
| `hooks.ts` | Experimental `.ember/hooks.json` (`beforeRun`, `afterRun`, `beforeToolCall`, `afterToolCall`) | Implemented (Experimental) |
| `mcpClient.ts` | Experimental `.ember/mcp.json` stdio JSON-RPC client with approval on every `mcp_call` | Implemented (Experimental) |
| `browserVerifier.ts` | Experimental Chrome/Playwright MCP or external browser fallback + `browser-verification.md` | Implemented (Experimental) |

## Right Secondary Side Bar Views (`Ember AI`)
1. `Agent Studio` (`ember-ai.chatView`) — Unified Antigravity-inspired workspace with `Agent | Plan | Ask` segmented mode switch, inline live Agent Run Deck (step progress, tool/subagent status, colorized diff preview, Accept/Reject, Rollback, clickable artifacts), starter cards, context chips, and multi-provider routing (`groq`, `openrouter`, `custom`)
2. `Agents` (`ember-ai.agentsView`) — Create/start/pause/resume/stop/retry runs, approval prompts with colorized diff preview, subagent tree, artifacts
3. `Skills` (`ember-ai.skillsView`) — List/create/open/toggle (switch)/run `.ember/skills`
4. `Artifacts` (`ember-ai.artifactsView`) — Browse runs/artifacts, colorized pending diffs, accept/reject, rollback checkpoints
5. `Security` (`ember-ai.securityView`) — Permission preset controls & live 8-point security audit
6. `AI Settings` (`ember-ai.settingsView`) — Dedicated AI configuration panel (provider, endpoint, SecretStorage API key save/validate/clear, model selection, quota bar & local reset, autocomplete toggle/debounce, agent permission presets/caps/command allow & block lists, experimental scheduler toggle)

## Compile & Test Commands
- Compile extension: `pnpm run gulp compile-extension:ember-ai`
- Bundle production dist: `node extensions/ember-ai/esbuild.mts`
- Run extension unit & integration tests: `node --test extensions/ember-ai/out/test/agents.test.js extensions/ember-ai/out/test/runtime.test.js`

## Known Limitations
- Live LLM execution (`/goal` end-to-end against a remote API) requires a configured API key in `SecretStorage`; automated tests verify parsers, permissions, redaction, checkpoints/rollback, security checks, queue concurrency, and mock-provider `AgentRuntime` flows offline.
- Optional experimental features (`scheduler`, `hooks`, `mcpClient`, `browserVerifier`) have zero heavy external deps; `browserVerifier` falls back to external browser launch if no Playwright/Chrome MCP server is configured in `.ember/mcp.json`.
- Installer artifact `.build/win32-x64/user-setup/EmberIDESetup.exe` (`294,153,891` bytes) ships without built-in `defaultChatAgent` Copilot prompts and places `ember-ai` (`0.2.0`) natively on the right Secondary Side Bar with all 6 views.
