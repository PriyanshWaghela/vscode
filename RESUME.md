# Ember IDE — Session Resume Log

## Status
- **Current Milestone**: Ember Agents — Phase 6 Complete (All Agent Phases 0–6 Finished)
- **Last Updated**: 2026-12-17

## Completed Milestones
- **Milestone 0 — Fork and launch Code - OSS**:
  - Forked `microsoft/vscode` to `https://github.com/PriyanshWaghela/vscode` (`origin`), added `upstream` (`microsoft/vscode`).
  - Installed Node `v24.22.3`, `pnpm@12.26.0`, Python `3.12.10`, Inno Setup `6.7.3`, GitHub CLI `2.108.0`, Visual Studio 2022 Build Tools (`Desktop development with C++`, Spectre-mitigated libraries, C++ ATL).
  - Ran `pnpm install` (20 native deps compiled), `pnpm run compile-client` (0 errors), `node build/lib/preLaunch.ts`, and `scripts\code.bat`.
- **Milestone 1 — Ember branding**:
  - Branded `product.json` as **Ember IDE**, Open VSX (`https://open-vsx.org/vscode/gallery`, `itemUrl: https://open-vsx.org/vscode/item`), `enableTelemetry: false`, separate `.ember-ide` data folder and `Ember.EmberIDE` AUMID.
  - Updated `resources/win32/VisualElementsManifest.xml`, `build/lib/electron.ts`, `build/win32/code.iss`, and generated Ember icons/bitmaps in `resources/win32/`.
- **Milestone 2 — Built-in Ember AI extension scaffold**:
  - Created `extensions/ember-ai` and registered in `build/gulpfile.extensions.ts`.
- **Milestone 3 — Groq engine + free-tier quota pool**:
  - Implemented `SecretStorage` API key storage, `/models` 10-min cache, non-streaming `/chat/completions`, `globalStorageUri` daily quota ledger (8000 default budget + feature caps + per-model tracking), 429 cooldown + 3-attempt fallback, `chars/4` token fallback.
- **Milestone 4 — Chat UI**:
  - Implemented `EmberChatViewProvider` webview (`postMessage`, strict CSP, model picker, context chips, Stop button, answering model/latency/tokens/quota, Copy & Insert at cursor, no-key prompt, quota-exhausted banner).
- **Milestone 5 — Inline autocomplete**:
  - Implemented `EmberInlineCompletionProvider` (450ms debounce, 2s per-file interval, stale request abort, 5-min SHA-256 cache, `max_tokens: 128`, `temperature: 0.1`, raw insertion prompt + fence stripping, quota gate, `AI: Complete at cursor` command).
- **Milestone 6 — Windows installer**:
  - Updated `build/gulpfile.vscode.ts` to skip `compileCopilotExtensionBuildTask` and brand dependency version strings as `Ember IDE`.
  - Built `../VSCode-win32-x64` (`pnpm run gulp vscode-win32-x64-min`, 7.4 min) and `.build/win32-x64/user-setup/EmberIDESetup.exe` (`pnpm run gulp vscode-win32-x64-user-setup`, 5.58 min, `294,054,626` bytes).
- **Milestone 7 — Verify and document**:
  - Silently installed `EmberIDESetup.exe` (`INSTALL_EXIT=0`) to `%LOCALAPPDATA%\Programs\Ember IDE`.
  - Verified installed `Ember IDE.exe` (`1.152.0`, commit `8dfd04e5`), `Welcome - Ember IDE` window, separate `%APPDATA%\Ember IDE` & `%USERPROFILE%\.ember-ide` folders, `ember-ide.ember-ai` and `vscode.git` activation in `exthost.log`, zero renderer errors, and Open VSX endpoint reachability (`HTTP 200`).
  - Created `BUILD.md`, `RELEASE.md`, `LEGAL.md`, and updated `RESUME.md`.
- **Ember Agents (Phases 0–6)**:
  - **Phase 0**: Audited extension core, security gaps, and build commands in `AGENT_STATUS.md`.
  - **Phases 1–4**: Added `src/security/` (`redaction.ts`, `commandPolicy.ts`, `securityChecks.ts`), multi-provider routing (`groq`, `openrouter`, `custom`) in `groq.ts`, all 16 `src/agents/` modules (`agentManager`, `agentRuntime`, `agentQueue`, `subagents`, `skillLoader`, `ruleLoader`, `workflowLoader`, `artifactStore`, `toolRegistry`, `permissions`, `checkpointManager`, `slashCommands`, `scheduler`, `hooks`, `mcpClient`, `browserVerifier`), and 4 new Activity Bar views (`Agents`, `Skills`, `Artifacts`, `Security`) + slash commands in `Chat`.
  - **Phase 5**: Added `extensions/ember-ai/src/test/agents.test.ts` (8 tests passing), fixed `AgentQueue` slot reservation bug, verified `compile-extension:ember-ai` (0 errors), `esbuild.mts`, and `scripts\code.bat` launch (`EMBER_DEV_PROCS=5`).
  - **Phase 6**: Updated `AGENTS.md`, `AGENT_STATUS.md`, `RESUME.md`, and created `SKILLS.md`, `WORKFLOWS.md`, `SECURITY.md`.
  - **Rebuild & Integration Tests**: Added `extensions/ember-ai/src/test/runtime.test.ts` (12/12 unit + mock-provider integration tests passing), rebuilt `vscode-win32-x64-min` and `vscode-win32-x64-user-setup` (`EmberIDESetup.exe`, `294,097,012` bytes), installed (`INSTALL_EXIT=0`), and verified `ember-ide.ember-ai` (`0.2.0`, 5 views) activates cleanly in installed `Ember IDE.exe` (`1.152.0`, `cd0839ae`).
  - **Right-Side Agent Layout & Dedicated AI Settings**: Moved `ember-ai` container from left `activitybar` to right `secondarySidebar` (`ViewContainerLocation.AuxiliaryBar`, with zero VS Code core diffs), added `EmberSettingsViewProvider` (`ember-ai.settingsView`, `"AI Settings"`), added `ember-ai.openAgents` and `ember-ai.openSettings` commands + header quick buttons in `Chat`, initialized right panel focus on first launch (`ember-ai.rightPanelInitialized`), verified compile (`0` errors), unit/integration tests (`12/12`), esbuild bundle, dev smoke launch (`EMBER_DEV_PROCS=5`), rebuilt `vscode-win32-x64-min` + `vscode-win32-x64-user-setup` (`294,105,706` bytes), silently installed (`INSTALL_EXIT=0`), and verified all 6 views under `secondarySidebar` + `ember-ide.ember-ai` activation on `onView:ember-ai.chatView` with zero renderer errors.
  - **Copilot Removal & Native Agent Studio UI**: Removed `defaultChatAgent` and `GitHub.copilot-chat` auth entries from `product.json` (with safe guards in `defaultAccount.ts`, `onboardingVariationA.ts`, `extensionGalleryService.ts`, `abstractExtensionManagementService.ts`, `extensionsWorkbenchService.ts`, `chatEntitlementService.ts`, and hidden built-in Copilot titlebar/CLI defaults in `chat.shared.contribution.ts`). Wired native editor titlebar action, editor context menu (`Explain Selection`, `Refactor Selection with Agent`, `Review Active File`), keybindings (`Ctrl+Alt+I`, `Ctrl+Shift+L`, `Ctrl+Shift+I`), and live Agent status bar updates. Unified all 6 webviews under `views/uiTheme.ts` and upgraded `chatView.ts` to **Ember Agent Studio** (`Agent | Plan | Ask` modes, inline Agent Run Deck with diff approvals & artifact chips). Verified `compile-extension:ember-ai`, `12/12` tests, `transpile-client`, `typecheck-client`, dev launch (`EMBER_DEV_PROCS=9`, 0 errors), rebuilt `EmberIDESetup.exe` (`294,153,891` bytes), silently installed (`INSTALL_EXIT=0`, `HAS_DEFAULT_CHAT_AGENT=False`), and confirmed `ember-ide.ember-ai` activates on `onView:ember-ai.chatView` with `INSTALLED_PROCS=10` and zero renderer errors.

## Artifact Paths
- Installer: `C:\Users\priya\Desktop\reverse engine\ember-ide\.build\win32-x64\user-setup\EmberIDESetup.exe` (`294,153,891` bytes)
- Product folder: `C:\Users\priya\Desktop\reverse engine\VSCode-win32-x64\Ember IDE.exe`

## Known Limitations
- Unsigned Windows installer/executable (triggers SmartScreen warning until code-signed).
- Non-streaming chat (`stream: false`).
- Placeholder generated Ember icons in `resources/win32/`.
- Live Groq key / chat / inline completion behavior and interactive terminal/Extensions UI flows should be exercised manually by the user with a free Groq API key.
