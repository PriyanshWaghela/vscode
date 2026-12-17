# Ember IDE — Session Resume Log

## Status
- **Current Milestone**: Milestone 5 Complete (Starting Milestone 6)
- **Last Updated**: 2026-12-17

## Completed Milestones
- **Milestone 0 — Fork and launch Code - OSS**: Completed (`PriyanshWaghela/vscode` fork, `upstream` remote, Node `24.22.3`, `pnpm@12.26.0`, VS 2022 Build Tools + Spectre, `compile-client` 0 errors, `scripts\code.bat` launch verified).
- **Milestone 1 — Ember branding**: Branded `product.json` as **Ember IDE**, Open VSX gallery, `enableTelemetry: false`, Windows icons & Inno Setup metadata under `resources/win32/`, `build/lib/electron.ts`, `build/win32/code.iss`.
- **Milestone 2 — Built-in Ember AI extension scaffold**: Created `extensions/ember-ai` and registered in `build/gulpfile.extensions.ts`.
- **Milestone 3 — Groq engine + free-tier quota pool**: Implemented `SecretStorage` key management, `/models` 10-min cache, non-streaming `/chat/completions`, `globalStorageUri` daily quota ledger, 429 cooldown + 3-attempt fallback.
- **Milestone 4 — Chat UI**: Implemented `EmberChatViewProvider` webview (`postMessage`, strict CSP, model picker, context chips, Stop button, answering model/latency/tokens/quota, Copy & Insert at cursor, no-key prompt, quota-exhausted banner).
- **Milestone 5 — Inline autocomplete**:
  - Implemented `extensions/ember-ai/src/autocomplete.ts` (`EmberInlineCompletionProvider`).
  - Debounce 450ms (configurable), 2s per-file minimum interval, stale request cancellation (`CancellationTokenSource`), 5-min SHA-256 `prefix + suffix + model` cache, 1800/900 char window, `max_tokens: 128`, `temperature: 0.1`, raw insertion prompt + markdown fence stripping, quota gate.
  - Verified `gulp compile-extension:ember-ai`, `node extensions/ember-ai/esbuild.mts`, and `scripts\code.bat` launch (`EMBER_PROCS=5`).

## Next Milestone
- Milestone 6 — Windows product folder (`vscode-win32-x64`) and user-setup installer (`vscode-win32-x64-user-setup`)
