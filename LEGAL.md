# Ember IDE — Legal & Trademark Compliance

## Upstream License
Ember IDE is a branded fork of **Code - OSS** (`microsoft/vscode`), licensed under the **MIT License**.
- [LICENSE.txt](./LICENSE.txt) is preserved unmodified in the repository root and packaged with builds.
- [ThirdPartyNotices.txt](./ThirdPartyNotices.txt) and [cglicenses.json](./cglicenses.json) are preserved.

## Branding & Trademarks
- Product identity in `product.json` is set to **Ember IDE** (`applicationName: "ember-ide"`, `dataFolderName: ".ember-ide"`, `win32AppUserModelId: "Ember.EmberIDE"`, `win32MutexName: "ember-ide"`, `urlProtocol: "ember-ide"`).
- Does not use Microsoft Visual Studio Code trademarks, logos, or product names as the product identity.
- Custom Ember IDE icons and Inno Setup bitmaps are stored under `resources/win32/`.

## Extensions & Services
- **Marketplace**: Configured to use **Open VSX** (`https://open-vsx.org/vscode/gallery`, `itemUrl: https://open-vsx.org/vscode/item`), not the proprietary Microsoft Visual Studio Marketplace.
- **Non-redistributable Microsoft extensions**: Excluded from packaging (`compileCopilotExtensionBuildTask` disabled in `build/gulpfile.vscode.ts`, `builtInExtensionsEnabledWithAutoUpdates` cleared, `voiceWsUrl` removed).
- **Telemetry**: Disabled by default (`enableTelemetry: false` in `product.json`).
- **Built-in Ember AI extension** (`extensions/ember-ai`): MIT-licensed original code; Groq API keys are stored solely in OS-backed `vscode.SecretStorage` (`context.secrets`) and never logged or saved to settings.
