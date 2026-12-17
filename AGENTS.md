# VS Code Agents Instructions

This file provides instructions for AI coding agents working with the VS Code codebase.

For detailed project overview, architecture, coding guidelines, and validation steps, see the [Copilot Instructions](.github/copilot-instructions.md).

Prefer `CancellationToken`/`CancellationTokenSource` internally and adapt `AbortSignal` only at native or third-party API boundaries; see the [cancellation guidance](.github/copilot-instructions.md#cancellation).

---

## Ember Agents Architecture & Rules
- All Ember AI and Ember Agents code lives inside `extensions/ember-ai/` (`src/agents/` and `src/security/`). Keep VS Code core diffs minimal.
- Workspace configuration paths:
  - `.ember/rules/*.md` and root `AGENTS.md`
  - `.ember/skills/<name>/SKILL.md`
  - `.ember/workflows/*.md`
  - `.ember/agents.json`, `.ember/mcp.json`, `.ember/hooks.json`
  - `.ember/artifacts/<runId>/` and `.ember/checkpoints/<runId>/`
- All destructive actions, file writes, terminal commands (unless explicitly allowlisted and non-dangerous), MCP calls, and browser verification require explicit approval.
- Agent runs enforce quota/step/token/minute/concurrency caps (`ember-ai.agents.*`) and always create a checkpoint before editing files.
- See [AGENT_STATUS.md](./AGENT_STATUS.md), [SKILLS.md](./SKILLS.md), [WORKFLOWS.md](./WORKFLOWS.md), and [SECURITY.md](./SECURITY.md).
