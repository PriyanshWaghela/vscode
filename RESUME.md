# Ember IDE — Session Resume Log

## Status
- **Current Milestone**: Milestone 1 Complete (Starting Milestone 2)
- **Last Updated**: 2026-12-17

## Completed Milestones
- **Milestone 0 — Fork and launch Code - OSS**:
  - Forked `microsoft/vscode` to `PriyanshWaghela/vscode`, added `upstream` remote, installed Node `v24.22.3`, `pnpm@12.26.0`, Python `3.12.10`, Inno Setup `6.7.3`, VS 2022 Build Tools (with Spectre & ATL).
  - Compiled Code - OSS (`pnpm run compile-client`, 0 errors) and launched `Code - OSS` via `scripts\code.bat`.
- **Milestone 1 — Ember branding**:
  - Branded `product.json` as **Ember IDE** (`nameShort`/`nameLong`: `Ember IDE`, `applicationName`: `ember-ide`, `dataFolderName`: `.ember-ide`, `win32AppUserModelId`: `Ember.EmberIDE`, `win32MutexName`: `ember-ide`, `urlProtocol`: `ember-ide`, Open VSX gallery `https://open-vsx.org/vscode/gallery` & `itemUrl`, `enableTelemetry: false`, removed `voiceWsUrl` and `GitHub.copilot-chat` auto-update list).
  - Replaced Microsoft branding in `resources/win32/VisualElementsManifest.xml`, `build/lib/electron.ts`, and `build/win32/code.iss`.
  - Generated Ember IDE Windows icon (`resources/win32/code.ico`), Start tiles (`code_70x70.png`, `code_150x150.png`), and Inno Setup bitmaps (`inno-big-*.bmp`, `inno-small-*.bmp`).
  - Re-stamped `.build/electron/Ember IDE.exe` and verified launch (`EMBER_PROCS=4`, window title `Ember IDE Dev`).

## Next Milestone
- Milestone 2 — Built-in Ember AI extension scaffold (`extensions/ember-ai`)
