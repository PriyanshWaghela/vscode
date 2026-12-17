# Ember IDE — Build & Development Guide

## Prerequisites (Windows x64)
- **Node.js**: `v24.22.3` (see `.nvmrc`)
- **Package manager**: `pnpm@12.26.0` (see `package.json`)
- **Python**: `3.12.x` on `PATH` (for `node-gyp`)
- **Visual Studio 2022 Build Tools** (`Desktop development with C++`) with:
  - MSVC v143 C++ x64/x86 build tools
  - Windows 10/11 SDK (including `signtool.exe` under `C:\Program Files (x86)\Windows Kits\10\bin\<sdk>\x64`)
  - `Microsoft.VisualStudio.Component.VC.Runtimes.x86.x64.Spectre` (required by `@vscode/deviceid`)
  - `Microsoft.VisualStudio.Component.VC.ATL`
- **Inno Setup 6**: Installed via npm (`innosetup` package used by `build/gulpfile.vscode.win32.ts`) and/or system Inno Setup 6.

## Development Workflow
1. Install dependencies and build native addons:
   ```powershell
   pnpm install
   ```
2. Compile client and built-in extensions:
   ```powershell
   pnpm run compile-client
   ```
   Or compile only the Ember AI extension during iteration:
   ```powershell
   pnpm run gulp compile-extension:ember-ai
   ```
3. Launch Ember IDE in dev mode (ensure `ELECTRON_RUN_AS_NODE` is not set in the shell):
   ```powershell
   scripts\code.bat
   ```
   For live watch mode alongside `scripts\code.bat`:
   ```powershell
   pnpm run watch
   ```

## Production Windows x64 Build & Installer
1. Build the minified `win32-x64` product folder (`..\VSCode-win32-x64`):
   ```powershell
   pnpm run gulp vscode-win32-x64-min
   ```
2. *(Optional updater helper)*:
   ```powershell
   pnpm run gulp vscode-win32-x64-inno-updater
   ```
3. Build the unsigned Windows x64 User Setup installer (`.build\win32-x64\user-setup\EmberIDESetup.exe`):
   ```powershell
   pnpm run gulp vscode-win32-x64-user-setup
   ```

## Repository Architecture
- `product.json`: Ember IDE branding, Open VSX gallery, telemetry disabled.
- `resources/win32/`: Ember IDE icons and Inno Setup bitmaps.
- `extensions/ember-ai/`: Built-in Groq BYOK chat, quota pool, and inline autocomplete extension.
- `legacy/electron-prototype/`: Archived initial Electron prototype (ignored via `.gitignore`, excluded from build).
