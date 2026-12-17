# Ember IDE — Session Resume Log

## Status
- **Current Milestone**: Milestone 4 Complete (Starting Milestone 5)
- **Last Updated**: 2026-12-17

## Completed Milestones
- **Milestone 0 — Fork and launch Code - OSS**: Completed (`PriyanshWaghela/vscode` fork, `upstream` remote, Node `24.22.3`, `pnpm@12.26.0`, VS 2022 Build Tools + Spectre, `compile-client` 0 errors, `scripts\code.bat` launch verified).
- **Milestone 1 — Ember branding**: Branded `product.json` as **Ember IDE**, Open VSX gallery, `enableTelemetry: false`, Windows icons & Inno Setup metadata under `resources/win32/`, `build/lib/electron.ts`, `build/win32/code.iss`.
- **Milestone 2 — Built-in Ember AI extension scaffold**: Created `extensions/ember-ai` and registered in `build/gulpfile.extensions.ts`.
- **Milestone 3 — Groq engine + free-tier quota pool**: Implemented `SecretStorage` key management, `/models` 10-min cache, non-streaming `/chat/completions`, `globalStorageUri` daily quota ledger, 429 cooldown + 3-attempt fallback.
- **Milestone 4 — Chat UI**:
  - Implemented `extensions/ember-ai/src/chatView.ts` (`EmberChatViewProvider`) using `webview.postMessage` with strict CSP nonce.
  - Added message list, model picker (`Auto` + fetched models), toggleable context chips (`Active File`, `Selection`, `Diagnostics`), Send/Stop buttons (`CancellationTokenSource`), answering model/latency/tokens/quota metadata, fenced code block **Copy** and **Insert at cursor** actions, no-key prompt, and quota-exhausted banner.
  - Compiled `compile-extension:ember-ai` with 0 errors.

## Next Milestone
- Milestone 5 — Inline autocomplete (`extensions/ember-ai/src/autocomplete.ts`)
