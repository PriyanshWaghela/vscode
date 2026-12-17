/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { AgentManager } from '../agents/agentManager';
import { runSecurityAudit } from '../security/securityChecks';
import { EMBER_BASE_CSS, EMBER_FLAME_SVG } from './uiTheme';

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
    ${EMBER_BASE_CSS}
  </style>
</head>
<body>
  <div class="ember-topbar">
    <div class="ember-brand">${EMBER_FLAME_SVG}<span>Agent Security</span></div>
    <span id="scoreBadge" class="ember-badge ember-badge-ok">0/0 passed</span>
  </div>
  <div class="ember-page">
    <div class="ember-card ember-card-accent">
      <div class="ember-card-title"><span>Permissions &amp; Guardrails</span></div>
      <label class="ember-field" for="presetSel">Permission Preset
        <select id="presetSel">
          <option value="review">review (default — approve all writes &amp; commands)</option>
          <option value="auto">auto (safe reads automatic; writes &amp; commands approved)</option>
          <option value="turbo">turbo (optional auto-writes; dangerous commands still blocked)</option>
        </select>
      </label>
      <label class="ember-row">
        <span class="ember-meta">autoApplyWrites (default false)</span>
        <span class="ember-switch">
          <input id="autoApplyChk" type="checkbox" />
          <span class="ember-switch-track"></span>
        </span>
      </label>
      <button id="runAuditBtn" class="ember-btn" type="button">Run Full Security Audit (/verify)</button>
    </div>

    <div id="checksBox" style="display:flex;flex-direction:column;gap:7px;"></div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const el = {
      scoreBadge: document.getElementById('scoreBadge'),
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
      const checks = state.checks || [];
      const passed = checks.filter(c => c.severity === 'pass').length;
      el.scoreBadge.textContent = passed + '/' + checks.length + ' passed';
      el.scoreBadge.className = 'ember-badge ' + (passed === checks.length ? 'ember-badge-ok' : 'ember-badge-warn');

      for (const c of checks) {
        const card = document.createElement('div');
        card.className = 'ember-card';
        const row = document.createElement('div');
        row.className = 'ember-row';
        const label = document.createElement('strong');
        label.textContent = c.label;
        const badge = document.createElement('span');
        badge.className = 'ember-badge sev-' + c.severity;
        badge.textContent = c.severity.toUpperCase();
        row.append(label, badge);
        const detail = document.createElement('div');
        detail.className = 'ember-meta';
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
