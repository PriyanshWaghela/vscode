# Ember IDE — Session Resume Log

## Status
- **Current Milestone**: Milestone 0 Complete (Starting Milestone 1)
- **Last Updated**: 2026-12-17

## Environment Setup Completed
- Forked `microsoft/vscode` to `https://github.com/PriyanshWaghela/vscode` (`origin`) with `https://github.com/microsoft/vscode.git` (`upstream`).
- Installed Node.js `v24.22.3` (`%LOCALAPPDATA%\Programs\nodejs-24.22.3`), `pnpm@12.26.0`, Python `3.12.10` (`%LOCALAPPDATA%\Programs\Python\Python312`), GitHub CLI `2.108.0`, Inno Setup `6.7.3`, and Visual Studio 2022 Build Tools (`Desktop development with C++`, `VC.Runtimes.x86.x64.Spectre`, `VC.ATL`).
- Archived previous Electron prototype into `legacy/electron-prototype/` (excluded via `.gitignore`).

## Completed Milestones
- **Milestone 0 — Fork and launch Code - OSS**:
  - `pnpm install` built all 20 native modules cleanly.
  - `pnpm run compile-client` (`gulp compile`) finished with 0 errors.
  - `node build/lib/preLaunch.ts` downloaded Electron `43.8.13` and `scripts\code.bat` launched unmodified `Code - OSS` (`CODE_OSS_PROCS=4`).

## Next Milestone
- Milestone 1 — Ember branding (`product.json`, Open VSX gallery, telemetry off, Windows icons under `resources/win32`)
