# Ember IDE v1.152.0 (Ember 0.1.0) — Release Notes

## Overview
**Ember IDE** is a branded fork of **Code - OSS** (`microsoft/vscode`, MIT) with a built-in **Ember AI** extension (`extensions/ember-ai`) providing Groq BYOK chat, quota-aware model routing, and inline code autocomplete.

## Installer Artifact
- **Windows x64 User Setup Installer**: `.build/win32-x64/user-setup/EmberIDESetup.exe` (`294,097,012` bytes / ~280.47 MB, includes `ember-ai` `0.2.0` with Ember Agents)
- **Portable / Unpacked Product Folder**: `../VSCode-win32-x64/Ember IDE.exe`

## Install Steps (Windows x64)
1. Locate `.build/win32-x64/user-setup/EmberIDESetup.exe`.
2. Double-click `EmberIDESetup.exe`. If Windows SmartScreen appears, click **More info** -> **Run anyway** (see *Unsigned SmartScreen Explanation* below).
3. Follow the Inno Setup user installer wizard (installs per-user to `%LOCALAPPDATA%\Programs\Ember IDE` without requiring admin rights, with optional Desktop shortcut, PATH registration, and Explorer context menus).
4. Launch **Ember IDE**. User data and extensions are stored separately from VS Code under `%APPDATA%\Ember IDE` and `%USERPROFILE%\.ember-ide`.

## How to Add Your Groq API Key
1. Obtain a free API key (`gsk_...`) from the Groq Console.
2. In Ember IDE, click the **Ember AI** flame icon in the left Activity Bar (or click **Ember AI: Set Key** in the bottom-right status bar, or run `Ember AI: Set Groq API Key` from the Command Palette `Ctrl+Shift+P`).
3. Click **Set Groq API Key** and paste your key.
4. Ember IDE validates the key against `https://api.groq.com/openai/v1/models`, loads active chat models, and stores the key encrypted in VS Code `SecretStorage` (`context.secrets`) — never in settings or logs.

## Free-Tier Quota Behavior
- Ember IDE tracks a local daily request budget in `context.globalStorageUri/quota-ledger.json` (resets daily at UTC midnight).
- Default daily global budget: **8,000 requests/day** (configurable via `ember-ai.dailyBudget`), partitioned across feature caps:
  - `autocomplete`: 3,500
  - `chat`: 1,800
  - `refactor`: 1,200
  - `agent`: 700
  - `tests`: 400
  - `background`: 400
- Every request checks: (1) global daily budget, (2) feature cap, (3) model cooldown, and (4) per-model daily allowance (default 8,000).
- On HTTP `429` rate limits, Ember reads `Retry-After` (or applies a 60-second cooldown by default) and automatically retries the next available model (up to 3 attempts).
- If the local daily budget or feature cap is exhausted, Ember displays **"Free Groq quota reached — editor still works."**, disables AI calls cleanly, and keeps all editor, terminal, git, and extension features working normally.
- `Ember AI: Local Reset Quota Counter` resets only the local IDE counter (not Groq's server-side rate limits).

## Unsigned SmartScreen Explanation
- Code signing is disabled for this MVP (`--sign` not passed; no Authenticode certificate).
- Windows Defender SmartScreen may show *"Windows protected your PC"* when launching `EmberIDESetup.exe` or `Ember IDE.exe` for the first time. Click **More info** -> **Run anyway** to proceed.

## Known Limitations
- Windows x64 only for MVP (`EmberIDESetup.exe` and `VSCode-win32-x64`).
- Uses generated placeholder Ember IDE icons/bitmaps under `resources/win32/` rather than professionally designed artwork.
- Chat completions are non-streaming (`stream: false`).
- Inline autocomplete skips within 2 seconds of the previous request per file and depends on Groq free-tier availability/latency.
- Built-in debugger extensions (`ms-vscode.js-debug*`) are fetched from upstream MIT GitHub releases during build, while non-redistributable Microsoft extensions (such as `GitHub.copilot-chat`) are excluded.
- Interactive live Groq chat/autocomplete UI flows were not automated in a headless browser/UI harness (verified extension activation, packaging, installer execution, branding, Open VSX config, and `git` activation in the installed app; live Groq key/chat/autocomplete requires entering a free Groq key interactively).

## Deferred Features (Not Built in MVP)
- Agent mode and multi-file autonomous edits
- Diff / apply UI
- Streaming chat
- Auto-update and code signing
- Remote development
- Custom marketplace
- Telemetry
- Non-redistributable Microsoft extensions
