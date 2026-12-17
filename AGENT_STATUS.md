# Ember Agents — Phase 0 Audit

**Date**: 2026-12-17
**Repository**: Branded Code - OSS fork (`PriyanshWaghela/vscode` / `ember-ide`, version `1.152.0`)

## 1. Core Extension State (`extensions/ember-ai`)
- Present and compiling cleanly:
  - `extensions/ember-ai/package.json`
  - `extensions/ember-ai/tsconfig.json`
  - `extensions/ember-ai/esbuild.mts`
  - `extensions/ember-ai/src/extension.ts`
  - `extensions/ember-ai/src/types.ts`
  - `extensions/ember-ai/src/quota.ts` (`QuotaPool`, persisted to `context.globalStorageUri/quota-ledger.json`, 8000 default budget + feature caps)
  - `extensions/ember-ai/src/groq.ts` (`GroqGateway`, `SecretStorage`, `/models` 10-min cache, 429 cooldown + 3-attempt fallback)
  - `extensions/ember-ai/src/chatView.ts` (`EmberChatViewProvider`, `postMessage` + strict nonce CSP)
  - `extensions/ember-ai/src/autocomplete.ts` (`EmberInlineCompletionProvider`, 450ms debounce, 5-min SHA-256 cache)
- Registered in `build/gulpfile.extensions.ts` (`compilations`) and auto-packaged by `build/lib/extensions.ts`.

## 2. Exact Compile & Bundle Commands
- Typecheck & compile extension (`out/`):
  - `pnpm run gulp compile-extension:ember-ai`
- Production bundle (`dist/`):
  - `node extensions/ember-ai/esbuild.mts`
- Extension unit tests (Node 24 built-in `node:test` + `--experimental-strip-types`):
  - `node --test --experimental-strip-types extensions/ember-ai/src/test/*.test.ts`

## 3. Existing Security & Provider Gaps Identified (to repair minimally in Phase 1)
- **Security modules missing**: `redaction.ts`, `commandPolicy.ts`, workspace trust gating (`vscode.workspace.isTrusted`), and Security view (`ember-ai.securityView`) were not yet implemented.
- **Multi-provider support**: Only Groq (`https://api.groq.com/openai/v1`) is currently implemented; OpenRouter (`https://openrouter.ai/api/v1`) and Custom OpenAI-compatible endpoints need minimal routing support in `groq.ts` (preserving `SecretStorage` key storage and `QuotaPool` gating).

## 4. Missing Agent Pieces
- `extensions/ember-ai/src/agents/` (all 16 target modules):
  - `agentManager.ts`, `agentRuntime.ts`, `agentQueue.ts`, `subagents.ts`
  - `skillLoader.ts`, `ruleLoader.ts`, `workflowLoader.ts`, `artifactStore.ts`
  - `toolRegistry.ts`, `permissions.ts`, `checkpointManager.ts`, `slashCommands.ts`
  - `scheduler.ts`, `hooks.ts`, `mcpClient.ts`, `browserVerifier.ts`
- Activity bar views: `Agents`, `Skills`, `Artifacts`, `Security` (in addition to `Chat`).
- Commands & settings for skills, rules, workflows, rollback, permission presets, and agent caps.

## 5. Advanced Features Feasibility (Zero Heavy Deps)
- **Scheduler**: Feasible using Node timers + lightweight interval/cron expression evaluator (IDE-open only, disabled by default).
- **Hooks**: Feasible using `.ember/hooks.json` with `commandPolicy` + approval gates.
- **MCP Client**: Feasible using `node:child_process` JSON-RPC 2.0 stdio transport (`tools/list`, `tools/call` with approval).
- **Browser Verification**: Feasible by calling configured MCP browser tools if present, else `vscode.env.openExternal` + manual verification artifact.
