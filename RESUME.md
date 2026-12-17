# Ember IDE — Session Resume Log

## Status
- **Current Milestone**: Milestone 3 Complete (Starting Milestone 4)
- **Last Updated**: 2026-12-17

## Completed Milestones
- **Milestone 0 — Fork and launch Code - OSS**: Completed (`PriyanshWaghela/vscode` fork, `upstream` remote, Node `24.22.3`, `pnpm@12.26.0`, VS 2022 Build Tools + Spectre, `compile-client` 0 errors, `scripts\code.bat` launch verified).
- **Milestone 1 — Ember branding**: Branded `product.json` as **Ember IDE**, Open VSX gallery, `enableTelemetry: false`, Windows icons & Inno Setup metadata under `resources/win32/`, `build/lib/electron.ts`, `build/win32/code.iss`.
- **Milestone 2 — Built-in Ember AI extension scaffold**: Created `extensions/ember-ai` and registered in `build/gulpfile.extensions.ts`.
- **Milestone 3 — Groq engine + free-tier quota pool**:
  - Implemented `extensions/ember-ai/src/types.ts`, `src/quota.ts` (`QuotaPool`), and `src/groq.ts` (`GroqGateway`).
  - SecretStorage key management (`ember-ai.setKey` validates via `/models` before saving; `ember-ai.clearKey` removes key; never logged).
  - `/models` 10-minute cache with active filtering; non-streaming `/chat/completions` adapted from `vscode.CancellationToken` to `AbortSignal`.
  - Daily quota ledger persisted in `context.globalStorageUri/quota-ledger.json` (default 8000 daily budget, feature caps `autocomplete: 3500`, `chat: 1800`, `refactor: 1200`, `agent: 700`, `tests: 400`, `background: 400`, per-model requests/tokens/cooldownUntil/failures, `chars/4` token fallback).
  - 429 cooldown (`retry-after` header or 60s default) with up to 3 fallback model attempts.
  - Local-only reset command (`ember-ai.resetLocalQuota`) with modal confirmation clarifying it resets local IDE tracking only.
  - Compiled `compile-extension:ember-ai` with 0 errors.

## Next Milestone
- Milestone 4 — Webview Chat UI (`extensions/ember-ai/src/chatView.ts`)
