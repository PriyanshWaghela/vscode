# Ember IDE — Session Resume Log

## Status
- **Current Milestone**: Milestone 2 Complete (Starting Milestone 3)
- **Last Updated**: 2026-12-17

## Completed Milestones
- **Milestone 0 — Fork and launch Code - OSS**:
  - Forked `microsoft/vscode` to `PriyanshWaghela/vscode`, added `upstream` remote, installed Node `v24.22.3`, `pnpm@12.26.0`, Python `3.12.10`, Inno Setup `6.7.3`, VS 2022 Build Tools (with Spectre & ATL).
  - Compiled Code - OSS (`pnpm run compile-client`, 0 errors) and launched `Code - OSS` via `scripts\code.bat`.
- **Milestone 1 — Ember branding**:
  - Branded `product.json` as **Ember IDE**, configured Open VSX gallery, disabled telemetry, replaced Microsoft branding in `VisualElementsManifest.xml`, `build/lib/electron.ts`, `build/win32/code.iss`, and generated Ember IDE icons under `resources/win32/`.
- **Milestone 2 — Built-in Ember AI extension scaffold**:
  - Created `extensions/ember-ai` (`package.json`, `tsconfig.json`, `esbuild.mts`, `.vscodeignore`, `media/ember-icon.svg`, `src/extension.ts`) contributing Activity Bar container `Ember AI`, `ember-ai.chatView`, commands (`ember-ai.setKey`, `ember-ai.clearKey`, `ember-ai.openChat`, `ember-ai.completeAtCursor`, `ember-ai.resetLocalQuota`), settings (`ember-ai.model`, `ember-ai.dailyBudget`, `ember-ai.autocomplete.enabled`, `ember-ai.autocomplete.debounceMs`), and status bar item.
  - Registered `extensions/ember-ai/tsconfig.json` in `build/gulpfile.extensions.ts` (and `doPackageLocalExtensionsStream` auto-packages `extensions/*/package.json`).
  - Compiled `compile-extension:ember-ai` (0 errors) and verified `Ember IDE` launches with `EMBER_PROCS=5`.

## Next Milestone
- Milestone 3 — Groq engine + free-tier quota pool (`extensions/ember-ai/src/quota.ts` & `src/groq.ts`)
