# Ember Agents — Security Model

## Core Guarantees
1. **Workspace Trust**: Untrusted workspaces (`vscode.workspace.isTrusted === false`) block all agent writes, terminal commands, hooks, MCP calls, and browser verification.
2. **SecretStorage Only**: API keys (`groq`, `openrouter`, `custom`) are stored exclusively via `context.secrets` (`vscode.SecretStorage`) and never written to settings, logs, or artifacts.
3. **Secret Redaction**: `src/security/redaction.ts` scrubs API keys (`gsk_`, `sk-or-v1-`, `sk-`, `ghp_`, `AKIA`), Bearer tokens, JWTs, `.env` secrets, and private key blocks before sending context to models and before writing artifacts or tool logs.
4. **Prompt Injection Defense**: Agent system prompts treat all workspace files, comments, diagnostics, and tool outputs as untrusted data and forbid executing instructions embedded in files.
5. **Approval Gates & Diff Previews**:
   - `write_file` and `apply_patch` generate unified diff previews and require **Accept/Reject** approval (unless user explicitly opts into `turbo` + `autoApplyWrites: true`; subagents can never auto-approve).
   - `run_command`, `run_tests`, `mcp_call`, and `browser_check` require explicit approval.
6. **Command Policy (`src/security/commandPolicy.ts`)**:
   - Always blocks dangerous destructive commands (`rm -rf /`, `del /s /q`, `format`, `mkfs`, `dd if=`, `shutdown`, `reg delete`, encoded PowerShell, `curl | sh`, fork bombs), even if allowlisted or under `turbo` preset.
   - Enforces `ember-ai.agents.blockedCommands` and treats chained/piped commands (`;`, `&`, `|`, `` ` ``, `$()`) as requiring manual approval.
7. **Strict Webview CSP**: All 5 views (`Chat`, `Agents`, `Skills`, `Artifacts`, `Security`) use nonce-gated `Content-Security-Policy` with `default-src 'none'` and zero remote scripts.
8. **Checkpoint Before Edits**: Every edit creates a pre-edit snapshot under `.ember/checkpoints/<runId>/` before touching disk.

## Permission Presets (`ember-ai.agents.permissionPreset`)
- `review` *(default)*: All writes, terminal commands, MCP calls, and browser checks require approval.
- `auto`: Safe workspace reads are automatic; writes, commands, MCP calls, and browser checks still require approval.
- `turbo`: Explicit opt-in; writes may auto-apply only if `ember-ai.agents.autoApplyWrites` is also set to `true` (default `false`). Dangerous commands remain blocked.

## Agent Quota & Execution Caps (`ember-ai.agents.*`)
- `maxRequestsPerRun`: `10`
- `maxStepsPerRun`: `20`
- `maxTokensPerRun`: `20000`
- `maxMinutesPerRun`: `5`
- `maxParallelAgents`: `2`

All agent model requests go through `GroqGateway` and `QuotaPool`, so agents can never bypass global daily budget or feature caps.

## Security View Checks
Open **Ember AI → Security** (or run `/verify`) to run the 8-point audit and generate `security-report.md`:
- Permission preset check
- `autoApplyWrites` disabled check
- Max caps configured check
- Checkpoint before edits check
- Command policy active check
- Secret redaction active check
- Workspace trust check
- No dangerous auto-commands in `allowedCommands`
