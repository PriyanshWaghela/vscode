/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { AgentManager } from '../agents/agentManager';
import { runSecurityAudit } from '../security/securityChecks';

type InboundMsg =
	| { type: 'ready' }
	| { type: 'setPreset'; preset: string }
	| { type: 'setAutoApply'; enabled: boolean }
	| { type: 'runChecks' };

export class EmberSecurityViewProvider implements vscode.WebviewViewProvider {
	private view: vscode.WebviewView | undefined;

	constructor(private readonly agentManager: AgentManager) { }

	resolveWebviewView(webviewView: vscode.WebviewView): void {
		this.view = webviewView;
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = this.getHtml(webviewView.webview);
		webviewView.webview.onDidReceiveMessage((msg: InboundMsg) => {
			void this.handleMessage(msg);
		});
		webviewView.onDidChangeVisibility(() => {
			if (webviewView.visible) {
				void this.refresh();
			}
		});
		webviewView.onDidDispose(() => {
			if (this.view === webviewView) {
				this.view = undefined;
			}
		});
	}

	async refresh(): Promise<void> {
		if (!this.view) {
			return;
		}
		const input = this.agentManager.getSecurityAuditInput();
		const checks = runSecurityAudit(input);
		await this.view.webview.postMessage({ type: 'state', input, checks });
	}

	private async handleMessage(msg: InboundMsg): Promise<void> {
		const cfg = vscode.workspace.getConfiguration('ember-ai.agents');
		switch (msg.type) {
			case 'ready':
				await this.refresh();
				break;
			case 'setPreset':
				await cfg.update('permissionPreset', msg.preset, vscode.ConfigurationTarget.Global);
				await this.refresh();
				break;
			case 'setAutoApply':
				await cfg.update('autoApplyWrites', msg.enabled, vscode.ConfigurationTarget.Global);
				await this.refresh();
				break;
			case 'runChecks':
				await this.agentManager.createAndStartRun({
					title: 'Security Audit',
					goal: 'Run security checks and produce security-report.md',
					mode: 'verify',
				});
				await this.refresh();
				break;
		}
	}

	private getHtml(webview: vscode.Webview): string {
		const nonce = crypto.randomBytes(16).toString('base64');
		return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Ember Security</title>
  <style nonce="${nonce}">
    * { box-sizing: border-box; }
    body { margin: 0; padding: 10px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-sideBar-background); display: flex; flex-direction: column; gap: 10px; }
    .card { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 8px; background: var(--vscode-editor-background); display: flex; flex-direction: column; gap: 6px; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    select, button { font-family: inherit; font-size: inherit; }
    select { background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); padding: 4px 6px; border-radius: 3px; width: 100%; }
    .btn { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; border-radius: 3px; padding: 4px 8px; cursor: pointer; font-size: 11.5px; }
    .badge { padding: 1px 6px; border-radius: 10px; font-size: 10px; font-weight: 600; }
    .sev-pass { background: #14532d; color: #86efac; }
    .sev-warn { background: #78350f; color: #fde68a; }
    .sev-fail { background: #7f1d1d; color: #fca5a5; }
    .meta { font-size: 11px; color: var(--vscode-descriptionForeground); }
  </style>
</head>
<body>
  <div class="card">
    <strong>Agent Permissions &amp; Policy</strong>
    <label class="meta" for="presetSel">Permission Preset</label>
    <select id="presetSel">
      <option value="review">review (default — approve all writes &amp; commands)</option>
      <option value="auto">auto (safe reads automatic; writes &amp; commands approved)</option>
      <option value="turbo">turbo (optional auto-writes; dangerous commands still blocked)</option>
    </select>
    <label class="row meta">
      <span>autoApplyWrites (default false)</span>
      <input id="autoApplyChk" type="checkbox" />
    </label>
    <button id="runAuditBtn" class="btn" type="button">Run Security Audit (/verify)</button>
  </div>

  <div id="checksBox" style="display:flex;flex-direction:column;gap:6px;"></div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const el = {
      presetSel: document.getElementById('presetSel'),
      autoApplyChk: document.getElementById('autoApplyChk'),
      runAuditBtn: document.getElementById('runAuditBtn'),
      checksBox: document.getElementById('checksBox'),
    };

    el.presetSel.addEventListener('change', () => vscode.postMessage({ type: 'setPreset', preset: el.presetSel.value }));
    el.autoApplyChk.addEventListener('change', () => vscode.postMessage({ type: 'setAutoApply', enabled: el.autoApplyChk.checked }));
    el.runAuditBtn.addEventListener('click', () => vscode.postMessage({ type: 'runChecks' }));

    function render(state) {
      el.presetSel.value = state.input.permissionPreset || 'review';
      el.autoApplyChk.checked = Boolean(state.input.autoApplyWrites);
      el.checksBox.innerHTML = '';
      for (const c of state.checks || []) {
        const card = document.createElement('div');
        card.className = 'card';
        const row = document.createElement('div');
        row.className = 'row';
        const label = document.createElement('strong');
        label.textContent = c.label;
        const badge = document.createElement('span');
        badge.className = 'badge sev-' + c.severity;
        badge.textContent = c.severity.toUpperCase();
        row.append(label, badge);
        const detail = document.createElement('div');
        detail.className = 'meta';
        detail.textContent = c.detail;
        card.append(row, detail);
        el.checksBox.appendChild(card);
      }
    }

    window.addEventListener('message', e => {
      if (e.data && e.data.type === 'state') {
        render(e.data);
      }
    });
    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
	}
}
