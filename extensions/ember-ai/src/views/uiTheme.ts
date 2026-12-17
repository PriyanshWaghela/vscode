/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export const EMBER_FLAME_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12.7 2.4c.3 3.4-1.7 5.2-3.4 7-1.5 1.6-2.5 3.1-2.5 5.2a5.2 5.2 0 0 0 10.4 0c0-2-.8-3.8-2.2-5.4-.2 1.4-1 2.4-2.1 2.8.8-2 .9-5.8-.2-9.6Z" fill="url(#emberGrad)"/><defs><linearGradient id="emberGrad" x1="6" y1="2" x2="18" y2="21" gradientUnits="userSpaceOnUse"><stop stop-color="#fb923c"/><stop offset="1" stop-color="#ea580c"/></linearGradient></defs></svg>`;

export const EMBER_BASE_CSS = `
  :root {
    --ember-accent: #f97316;
    --ember-accent-soft: rgba(249, 115, 22, 0.14);
    --ember-accent-border: rgba(249, 115, 22, 0.38);
    --ember-surface: color-mix(in srgb, var(--vscode-editor-background) 86%, var(--vscode-sideBar-background));
    --ember-surface-elevated: color-mix(in srgb, var(--vscode-editor-background) 94%, #ffffff 6%);
    --ember-border: color-mix(in srgb, var(--vscode-foreground) 12%, transparent);
    --ember-border-strong: color-mix(in srgb, var(--vscode-foreground) 22%, transparent);
    --ember-ok: #22c55e;
    --ember-ok-soft: rgba(34, 197, 94, 0.14);
    --ember-warn: #f59e0b;
    --ember-warn-soft: rgba(245, 158, 11, 0.15);
    --ember-err: #ef4444;
    --ember-err-soft: rgba(239, 68, 68, 0.15);
    --ember-info: #38bdf8;
    --ember-info-soft: rgba(56, 189, 248, 0.14);
    --ember-radius: 10px;
    --ember-radius-sm: 6px;
  }

  * { box-sizing: border-box; }

  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: color-mix(in srgb, var(--vscode-foreground) 18%, transparent);
    border-radius: 99px;
  }
  ::-webkit-scrollbar-thumb:hover {
    background: color-mix(in srgb, var(--vscode-foreground) 32%, transparent);
  }

  body {
    margin: 0;
    padding: 0;
    font-family: var(--vscode-font-family);
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--vscode-foreground);
    background: var(--vscode-sideBar-background);
  }

  .ember-page {
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .ember-topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 9px 12px;
    border-bottom: 1px solid var(--ember-border);
    background: linear-gradient(180deg, rgba(249, 115, 22, 0.06), transparent);
  }

  .ember-brand {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-weight: 600;
    font-size: 12.5px;
    letter-spacing: -0.01em;
  }

  .ember-nav-pills {
    display: flex;
    align-items: center;
    gap: 3px;
    flex-wrap: wrap;
  }

  .ember-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 4px 7px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--vscode-descriptionForeground);
    cursor: pointer;
    font-size: 11px;
    font-family: inherit;
    transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
  }
  .ember-icon-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--vscode-foreground) 8%, transparent);
    color: var(--vscode-foreground);
    border-color: var(--ember-border);
  }
  .ember-icon-btn:disabled { opacity: 0.45; cursor: not-allowed; }

  .ember-card {
    background: var(--ember-surface);
    border: 1px solid var(--ember-border);
    border-radius: var(--ember-radius);
    padding: 11px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .ember-card-accent {
    border-color: var(--ember-accent-border);
    background: linear-gradient(180deg, var(--ember-accent-soft), var(--ember-surface));
  }

  .ember-card-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-weight: 600;
    font-size: 12px;
  }

  .ember-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .ember-row-tight {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .ember-grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .ember-meta {
    font-size: 11px;
    color: var(--vscode-descriptionForeground);
  }

  label.ember-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11px;
    color: var(--vscode-descriptionForeground);
  }

  input, select, textarea, button {
    font-family: inherit;
    font-size: inherit;
  }

  input[type="text"],
  input[type="password"],
  input[type="number"],
  select,
  textarea {
    width: 100%;
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    border: 1px solid var(--ember-border);
    border-radius: var(--ember-radius-sm);
    padding: 6px 9px;
    outline: none;
    transition: border-color 0.14s ease, box-shadow 0.14s ease;
  }

  input:focus, select:focus, textarea:focus {
    border-color: var(--ember-accent);
    box-shadow: 0 0 0 1px var(--ember-accent-soft);
  }

  .ember-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    border-radius: var(--ember-radius-sm);
    border: 1px solid transparent;
    padding: 5px 11px;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    background: linear-gradient(135deg, #f97316, #ea580c);
    color: #ffffff;
    transition: filter 0.14s ease, transform 0.08s ease;
  }
  .ember-btn:hover:not(:disabled) { filter: brightness(1.08); }
  .ember-btn:active:not(:disabled) { transform: scale(0.98); }
  .ember-btn:disabled { opacity: 0.45; cursor: not-allowed; }

  .ember-btn-sec {
    background: color-mix(in srgb, var(--vscode-foreground) 8%, transparent);
    color: var(--vscode-foreground);
    border-color: var(--ember-border);
  }
  .ember-btn-sec:hover:not(:disabled) {
    background: color-mix(in srgb, var(--vscode-foreground) 14%, transparent);
    filter: none;
  }

  .ember-btn-danger {
    background: var(--ember-err-soft);
    color: #fca5a5;
    border-color: rgba(239, 68, 68, 0.35);
  }
  .ember-btn-danger:hover:not(:disabled) {
    background: rgba(239, 68, 68, 0.25);
    filter: none;
  }

  .ember-btn-ok {
    background: var(--ember-ok-soft);
    color: #86efac;
    border-color: rgba(34, 197, 94, 0.4);
  }
  .ember-btn-ok:hover:not(:disabled) {
    background: rgba(34, 197, 94, 0.25);
    filter: none;
  }

  .ember-btn-sm {
    padding: 3px 8px;
    font-size: 11px;
  }

  .ember-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 99px;
    font-size: 10.5px;
    font-weight: 600;
    background: color-mix(in srgb, var(--vscode-foreground) 10%, transparent);
    color: var(--vscode-foreground);
  }
  .ember-badge-ok, .status-done, .sev-pass { background: var(--ember-ok-soft); color: #86efac; }
  .ember-badge-warn, .status-waiting_approval, .sev-warn { background: var(--ember-warn-soft); color: #fde68a; }
  .ember-badge-err, .status-failed, .sev-fail { background: var(--ember-err-soft); color: #fca5a5; }
  .ember-badge-info, .status-running { background: var(--ember-info-soft); color: #7dd3fc; }
  .ember-badge-accent { background: var(--ember-accent-soft); color: #fdba74; border: 1px solid var(--ember-accent-border); }

  .ember-segmented {
    display: inline-flex;
    padding: 2px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--vscode-foreground) 7%, transparent);
    border: 1px solid var(--ember-border);
    gap: 2px;
  }
  .ember-segmented button {
    border: none;
    background: transparent;
    color: var(--vscode-descriptionForeground);
    padding: 3px 9px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.14s ease;
  }
  .ember-segmented button.active {
    background: var(--ember-accent-soft);
    color: #fdba74;
    box-shadow: inset 0 0 0 1px var(--ember-accent-border);
  }

  .ember-switch {
    position: relative;
    display: inline-flex;
    align-items: center;
    cursor: pointer;
  }
  .ember-switch input {
    position: absolute;
    opacity: 0;
    width: 0;
    height: 0;
  }
  .ember-switch-track {
    width: 30px;
    height: 17px;
    border-radius: 99px;
    background: color-mix(in srgb, var(--vscode-foreground) 22%, transparent);
    position: relative;
    transition: background 0.15s ease;
    flex-shrink: 0;
  }
  .ember-switch-track::after {
    content: '';
    position: absolute;
    top: 2px;
    left: 2px;
    width: 13px;
    height: 13px;
    border-radius: 50%;
    background: #ffffff;
    transition: transform 0.15s ease;
  }
  .ember-switch input:checked + .ember-switch-track {
    background: var(--ember-accent);
  }
  .ember-switch input:checked + .ember-switch-track::after {
    transform: translateX(13px);
  }

  .ember-progress {
    width: 100%;
    height: 5px;
    border-radius: 99px;
    background: color-mix(in srgb, var(--vscode-foreground) 10%, transparent);
    overflow: hidden;
  }
  .ember-progress-bar {
    height: 100%;
    border-radius: 99px;
    background: linear-gradient(90deg, #f97316, #fb923c);
    transition: width 0.25s ease;
  }

  .ember-diff {
    background: var(--vscode-editor-background);
    border: 1px solid var(--ember-border);
    border-radius: var(--ember-radius-sm);
    padding: 7px 9px;
    font-family: var(--vscode-editor-font-family);
    font-size: 11px;
    line-height: 1.45;
    max-height: 170px;
    overflow: auto;
    white-space: pre;
  }
  .ember-diff-add { color: #86efac; background: rgba(34, 197, 94, 0.12); display: block; }
  .ember-diff-del { color: #fca5a5; background: rgba(239, 68, 68, 0.12); display: block; }
  .ember-diff-hunk { color: #7dd3fc; display: block; }

  .ember-pulse {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ember-accent);
    box-shadow: 0 0 0 0 rgba(249, 115, 22, 0.7);
    animation: emberPulse 1.5s infinite;
  }
  @keyframes emberPulse {
    0% { box-shadow: 0 0 0 0 rgba(249, 115, 22, 0.65); }
    70% { box-shadow: 0 0 0 6px rgba(249, 115, 22, 0); }
    100% { box-shadow: 0 0 0 0 rgba(249, 115, 22, 0); }
  }
`;
