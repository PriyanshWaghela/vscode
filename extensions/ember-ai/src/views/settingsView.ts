/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { AgentManager } from '../agents/agentManager';
import { GroqGateway } from '../groq';
import { QuotaPool } from '../quota';
import { GroqModel, ProviderId } from '../types';
import { EMBER_BASE_CSS, EMBER_FLAME_SVG } from './uiTheme';

type InboundMsg =
	| { type: 'ready' }
	| { type: 'selectProvider'; provider: ProviderId }
	| { type: 'saveCustomEndpoint'; endpoint: string }
	| { type: 'saveKey'; key: string }
	| { type: 'clearKey' }
	| { type: 'refreshModels' }
	| { type: 'selectModel'; model: string }
	| {
		type: 'saveSettings';
		dailyBudget: number;
		autocompleteEnabled: boolean;
		debounceMs: number;
		permissionPreset: string;
		autoApplyWrites: boolean;
		maxRequestsPerRun: number;
		maxStepsPerRun: number;
		maxTokensPerRun: number;
		maxMinutesPerRun: number;
		maxParallelAgents: number;
		allowedCommands: string[];
		blockedCommands: string[];
		schedulerEnabled: boolean;
	}
	| { type: 'resetLocalQuota' };

export class EmberSettingsViewProvider implements vscode.WebviewViewProvider {
	private view: vscode.WebviewView | undefined;
	private models: GroqModel[] = [];
	private statusMessage: { kind: 'ok' | 'err'; text: string } | null = null;

	constructor(
		private readonly groqGateway: GroqGateway,
		private readonly quotaPool: QuotaPool,
		private readonly agentManager: AgentManager,
		private readonly onStateChanged: () => Promise<void>,
	) { }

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
		const provider = this.groqGateway.getActiveProvider();
		const hasKey = await this.groqGateway.hasKey(provider);
		if (hasKey && this.models.length === 0) {
			try {
				this.models = await this.groqGateway.listModels(false, provider);
			} catch {
				// Ignore transient fetch failure
			}
		} else if (!hasKey) {
			this.models = [];
		}

		const rootCfg = vscode.workspace.getConfiguration('ember-ai');
		const agentCfg = vscode.workspace.getConfiguration('ember-ai.agents');
		const quota = await this.quotaPool.getSnapshot();
		const caps = this.agentManager.getCaps();

		await this.view.webview.postMessage({
			type: 'state',
			provider,
			customEndpoint: rootCfg.get<string>('customEndpoint', ''),
			hasKey,
			models: this.models,
			selectedModel: rootCfg.get<string>('model', 'auto'),
			dailyBudget: rootCfg.get<number>('dailyBudget', 8000),
			autocompleteEnabled: rootCfg.get<boolean>('autocomplete.enabled', true),
			debounceMs: rootCfg.get<number>('autocomplete.debounceMs', 450),
			schedulerEnabled: rootCfg.get<boolean>('scheduler.enabled', false),
			permissionPreset: agentCfg.get<string>('permissionPreset', 'review'),
			autoApplyWrites: agentCfg.get<boolean>('autoApplyWrites', false),
			allowedCommands: agentCfg.get<string[]>('allowedCommands', []),
			blockedCommands: agentCfg.get<string[]>('blockedCommands', []),
			caps,
			quota,
			statusMessage: this.statusMessage,
		});
	}

	private async handleMessage(msg: InboundMsg): Promise<void> {
		const rootCfg = vscode.workspace.getConfiguration('ember-ai');
		const agentCfg = vscode.workspace.getConfiguration('ember-ai.agents');
		this.statusMessage = null;

		try {
			switch (msg.type) {
				case 'ready':
					await this.refresh();
					return;
				case 'selectProvider':
					await rootCfg.update('provider', msg.provider, vscode.ConfigurationTarget.Global);
					this.models = [];
					break;
				case 'saveCustomEndpoint':
					await rootCfg.update('customEndpoint', msg.endpoint.trim(), vscode.ConfigurationTarget.Global);
					this.statusMessage = { kind: 'ok', text: 'Custom endpoint saved.' };
					break;
				case 'saveKey': {
					const provider = this.groqGateway.getActiveProvider();
					const models = await this.groqGateway.validateAndSaveKey(msg.key, provider);
					this.models = models;
					this.statusMessage = { kind: 'ok', text: `Saved ${provider} key (${models.length} active models loaded).` };
					break;
				}
				case 'clearKey': {
					const provider = this.groqGateway.getActiveProvider();
					await this.groqGateway.clearKey(provider);
					this.models = [];
					this.statusMessage = { kind: 'ok', text: `Cleared ${provider} key from SecretStorage.` };
					break;
				}
				case 'refreshModels': {
					const provider = this.groqGateway.getActiveProvider();
					this.models = await this.groqGateway.listModels(true, provider);
					this.statusMessage = { kind: 'ok', text: `Loaded ${this.models.length} active ${provider} models.` };
					break;
				}
				case 'selectModel':
					await rootCfg.update('model', msg.model, vscode.ConfigurationTarget.Global);
					break;
				case 'saveSettings':
					await rootCfg.update('dailyBudget', Math.max(1, Math.floor(msg.dailyBudget || 8000)), vscode.ConfigurationTarget.Global);
					await rootCfg.update('autocomplete.enabled', Boolean(msg.autocompleteEnabled), vscode.ConfigurationTarget.Global);
					await rootCfg.update('autocomplete.debounceMs', Math.max(100, Math.min(3000, Math.floor(msg.debounceMs || 450))), vscode.ConfigurationTarget.Global);
					await rootCfg.update('scheduler.enabled', Boolean(msg.schedulerEnabled), vscode.ConfigurationTarget.Global);
					await agentCfg.update('permissionPreset', msg.permissionPreset, vscode.ConfigurationTarget.Global);
					await agentCfg.update('autoApplyWrites', Boolean(msg.autoApplyWrites), vscode.ConfigurationTarget.Global);
					await agentCfg.update('maxRequestsPerRun', Math.max(1, Math.floor(msg.maxRequestsPerRun || 10)), vscode.ConfigurationTarget.Global);
					await agentCfg.update('maxStepsPerRun', Math.max(1, Math.floor(msg.maxStepsPerRun || 20)), vscode.ConfigurationTarget.Global);
					await agentCfg.update('maxTokensPerRun', Math.max(500, Math.floor(msg.maxTokensPerRun || 20000)), vscode.ConfigurationTarget.Global);
					await agentCfg.update('maxMinutesPerRun', Math.max(1, Math.floor(msg.maxMinutesPerRun || 5)), vscode.ConfigurationTarget.Global);
					await agentCfg.update('maxParallelAgents', Math.max(1, Math.min(4, Math.floor(msg.maxParallelAgents || 2))), vscode.ConfigurationTarget.Global);
					await agentCfg.update('allowedCommands', msg.allowedCommands, vscode.ConfigurationTarget.Global);
					await agentCfg.update('blockedCommands', msg.blockedCommands, vscode.ConfigurationTarget.Global);
					this.statusMessage = { kind: 'ok', text: 'AI Settings saved.' };
					break;
				case 'resetLocalQuota':
					await vscode.commands.executeCommand('ember-ai.resetLocalQuota');
					break;
			}
		} catch (err) {
			this.statusMessage = {
				kind: 'err',
				text: err instanceof Error ? err.message : String(err),
			};
		}

		await this.onStateChanged();
		await this.refresh();
	}

	private getHtml(webview: vscode.Webview): string {
		const nonce = crypto.randomBytes(16).toString('base64');
		return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Ember AI Settings</title>
  <style nonce="${nonce}">
    ${EMBER_BASE_CSS}
    .status-toast { padding: 8px 10px; border-radius: 8px; font-size: 11.5px; }
    .status-ok { background: var(--ember-ok-soft); border: 1px solid rgba(34, 197, 94, 0.38); color: #86efac; }
    .status-err { background: var(--ember-err-soft); border: 1px solid rgba(239, 68, 68, 0.38); color: #fca5a5; }
  </style>
</head>
<body>
  <div class="ember-topbar">
    <div class="ember-brand">${EMBER_FLAME_SVG}<span>AI Settings</span></div>
    <span id="keyBadge" class="ember-badge ember-badge-warn">Not Set</span>
  </div>

  <div class="ember-page">
    <div id="statusBox" style="display:none;"></div>

    <div class="ember-card ember-card-accent">
      <div class="ember-card-title"><span>Provider &amp; Authentication</span></div>
      <label class="ember-field">Provider
        <select id="providerSel">
          <option value="groq">Groq (api.groq.com)</option>
          <option value="openrouter">OpenRouter (openrouter.ai)</option>
          <option value="custom">Custom OpenAI-Compatible</option>
        </select>
      </label>
      <div id="customEndpointRow" style="display:none;">
        <label class="ember-field">Custom Endpoint Base URL (ending with /v1)
          <div class="ember-row-tight">
            <input id="customEndpointInput" type="text" placeholder="https://example.com/v1" style="flex:1;" />
            <button id="saveEndpointBtn" class="ember-btn ember-btn-sec ember-btn-sm" type="button">Save</button>
          </div>
        </label>
      </div>
      <label class="ember-field">API Key (Encrypted in SecretStorage)
        <input id="apiKeyInput" type="password" placeholder="Paste API key (e.g. gsk_...)" />
      </label>
      <div class="ember-row-tight">
        <button id="saveKeyBtn" class="ember-btn" type="button">Save &amp; Validate Key</button>
        <button id="clearKeyBtn" class="ember-btn ember-btn-danger" type="button">Clear Key</button>
      </div>
    </div>

    <div class="ember-card">
      <div class="ember-card-title"><span>Model Routing &amp; Quota</span></div>
      <label class="ember-field">Active Model
        <div class="ember-row-tight">
          <select id="modelSel" style="flex:1;">
            <option value="auto">Auto (quota-aware)</option>
          </select>
          <button id="refreshModelsBtn" class="ember-btn ember-btn-sec ember-btn-sm" type="button">↻</button>
        </div>
      </label>
      <div class="ember-progress"><div id="quotaProgressBar" class="ember-progress-bar" style="width:100%;"></div></div>
      <div class="ember-row">
        <span id="quotaInfo" class="ember-meta">Daily quota: --</span>
        <button id="resetQuotaBtn" class="ember-btn ember-btn-sec ember-btn-sm" type="button">Local Reset</button>
      </div>
      <div class="ember-grid2">
        <label class="ember-field">Daily Budget
          <input id="dailyBudgetInput" type="number" min="1" />
        </label>
        <label class="ember-field">Autocomplete Debounce (ms)
          <input id="debounceInput" type="number" min="100" max="3000" />
        </label>
      </div>
      <label class="ember-row">
        <span class="ember-meta">Inline Code Autocomplete</span>
        <span class="ember-switch">
          <input id="autocompleteChk" type="checkbox" />
          <span class="ember-switch-track"></span>
        </span>
      </label>
    </div>

    <div class="ember-card">
      <div class="ember-card-title"><span>Agent Guardrails &amp; Caps</span></div>
      <label class="ember-field">Permission Preset
        <select id="presetSel">
          <option value="review">review (approve all writes &amp; commands)</option>
          <option value="auto">auto (reads automatic; writes &amp; commands approved)</option>
          <option value="turbo">turbo (optional auto-writes; dangerous commands blocked)</option>
        </select>
      </label>
      <label class="ember-row">
        <span class="ember-meta">autoApplyWrites (turbo only)</span>
        <span class="ember-switch">
          <input id="autoApplyChk" type="checkbox" />
          <span class="ember-switch-track"></span>
        </span>
      </label>
      <div class="ember-grid2">
        <label class="ember-field">Max Requests / Run <input id="maxReqInput" type="number" min="1" /></label>
        <label class="ember-field">Max Steps / Run <input id="maxStepsInput" type="number" min="1" /></label>
        <label class="ember-field">Max Tokens / Run <input id="maxTokensInput" type="number" min="500" /></label>
        <label class="ember-field">Max Minutes / Run <input id="maxMinInput" type="number" min="1" /></label>
      </div>
      <label class="ember-field">Max Parallel Agents (1–4)
        <input id="maxParallelInput" type="number" min="1" max="4" />
      </label>
      <label class="ember-field">Allowed Command Prefixes (one per line)
        <textarea id="allowedCmdsInput" placeholder="npm test&#10;pnpm run typecheck"></textarea>
      </label>
      <label class="ember-field">Blocked Command Patterns (one per line)
        <textarea id="blockedCmdsInput" placeholder="git push --force"></textarea>
      </label>
      <label class="ember-row">
        <span class="ember-meta">Experimental Scheduler (IDE-open only)</span>
        <span class="ember-switch">
          <input id="schedulerChk" type="checkbox" />
          <span class="ember-switch-track"></span>
        </span>
      </label>
      <button id="saveSettingsBtn" class="ember-btn" type="button">Save AI Settings</button>
    </div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const el = {
      statusBox: document.getElementById('statusBox'),
      keyBadge: document.getElementById('keyBadge'),
      providerSel: document.getElementById('providerSel'),
      customEndpointRow: document.getElementById('customEndpointRow'),
      customEndpointInput: document.getElementById('customEndpointInput'),
      saveEndpointBtn: document.getElementById('saveEndpointBtn'),
      apiKeyInput: document.getElementById('apiKeyInput'),
      saveKeyBtn: document.getElementById('saveKeyBtn'),
      clearKeyBtn: document.getElementById('clearKeyBtn'),
      modelSel: document.getElementById('modelSel'),
      refreshModelsBtn: document.getElementById('refreshModelsBtn'),
      quotaProgressBar: document.getElementById('quotaProgressBar'),
      quotaInfo: document.getElementById('quotaInfo'),
      resetQuotaBtn: document.getElementById('resetQuotaBtn'),
      dailyBudgetInput: document.getElementById('dailyBudgetInput'),
      debounceInput: document.getElementById('debounceInput'),
      autocompleteChk: document.getElementById('autocompleteChk'),
      presetSel: document.getElementById('presetSel'),
      autoApplyChk: document.getElementById('autoApplyChk'),
      maxReqInput: document.getElementById('maxReqInput'),
      maxStepsInput: document.getElementById('maxStepsInput'),
      maxTokensInput: document.getElementById('maxTokensInput'),
      maxMinInput: document.getElementById('maxMinInput'),
      maxParallelInput: document.getElementById('maxParallelInput'),
      allowedCmdsInput: document.getElementById('allowedCmdsInput'),
      blockedCmdsInput: document.getElementById('blockedCmdsInput'),
      schedulerChk: document.getElementById('schedulerChk'),
      saveSettingsBtn: document.getElementById('saveSettingsBtn'),
    };

    function parseLines(text) {
      return text.split(/\\r?\\n/).map(s => s.trim()).filter(Boolean);
    }

    el.providerSel.addEventListener('change', () => {
      vscode.postMessage({ type: 'selectProvider', provider: el.providerSel.value });
    });
    el.saveEndpointBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'saveCustomEndpoint', endpoint: el.customEndpointInput.value });
    });
    el.saveKeyBtn.addEventListener('click', () => {
      const k = el.apiKeyInput.value.trim();
      if (!k) return;
      el.apiKeyInput.value = '';
      vscode.postMessage({ type: 'saveKey', key: k });
    });
    el.clearKeyBtn.addEventListener('click', () => vscode.postMessage({ type: 'clearKey' }));
    el.refreshModelsBtn.addEventListener('click', () => vscode.postMessage({ type: 'refreshModels' }));
    el.modelSel.addEventListener('change', () => vscode.postMessage({ type: 'selectModel', model: el.modelSel.value }));
    el.resetQuotaBtn.addEventListener('click', () => vscode.postMessage({ type: 'resetLocalQuota' }));
    el.saveSettingsBtn.addEventListener('click', () => {
      vscode.postMessage({
        type: 'saveSettings',
        dailyBudget: Number(el.dailyBudgetInput.value),
        autocompleteEnabled: el.autocompleteChk.checked,
        debounceMs: Number(el.debounceInput.value),
        permissionPreset: el.presetSel.value,
        autoApplyWrites: el.autoApplyChk.checked,
        maxRequestsPerRun: Number(el.maxReqInput.value),
        maxStepsPerRun: Number(el.maxStepsInput.value),
        maxTokensPerRun: Number(el.maxTokensInput.value),
        maxMinutesPerRun: Number(el.maxMinInput.value),
        maxParallelAgents: Number(el.maxParallelInput.value),
        allowedCommands: parseLines(el.allowedCmdsInput.value),
        blockedCommands: parseLines(el.blockedCmdsInput.value),
        schedulerEnabled: el.schedulerChk.checked,
      });
    });

    window.addEventListener('message', e => {
      const s = e.data;
      if (!s || s.type !== 'state') return;

      if (s.statusMessage) {
        el.statusBox.style.display = 'block';
        el.statusBox.className = 'status-toast ' + (s.statusMessage.kind === 'err' ? 'status-err' : 'status-ok');
        el.statusBox.textContent = s.statusMessage.text;
      } else {
        el.statusBox.style.display = 'none';
      }

      el.providerSel.value = s.provider || 'groq';
      el.customEndpointRow.style.display = s.provider === 'custom' ? 'block' : 'none';
      el.customEndpointInput.value = s.customEndpoint || '';

      el.keyBadge.textContent = s.hasKey ? 'Key Saved' : 'Not Set';
      el.keyBadge.className = 'ember-badge ' + (s.hasKey ? 'ember-badge-ok' : 'ember-badge-warn');
      el.clearKeyBtn.disabled = !s.hasKey;

      const prevModel = s.selectedModel || 'auto';
      el.modelSel.innerHTML = '';
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = 'Auto (quota-aware)';
      el.modelSel.appendChild(autoOpt);
      for (const m of s.models || []) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.id;
        el.modelSel.appendChild(opt);
      }
      el.modelSel.value = Array.from(el.modelSel.options).some(o => o.value === prevModel) ? prevModel : 'auto';
      el.modelSel.disabled = !s.hasKey;
      el.refreshModelsBtn.disabled = !s.hasKey;

      if (s.quota) {
        el.quotaInfo.textContent = 'Remaining: ' + s.quota.remainingDaily + ' / ' + s.quota.globalBudget;
        const pct = Math.max(0, Math.min(100, Math.round((s.quota.remainingDaily / Math.max(1, s.quota.globalBudget)) * 100)));
        el.quotaProgressBar.style.width = pct + '%';
      }
      el.dailyBudgetInput.value = String(s.dailyBudget ?? 8000);
      el.debounceInput.value = String(s.debounceMs ?? 450);
      el.autocompleteChk.checked = Boolean(s.autocompleteEnabled);
      el.presetSel.value = s.permissionPreset || 'review';
      el.autoApplyChk.checked = Boolean(s.autoApplyWrites);
      if (s.caps) {
        el.maxReqInput.value = String(s.caps.maxRequestsPerRun);
        el.maxStepsInput.value = String(s.caps.maxStepsPerRun);
        el.maxTokensInput.value = String(s.caps.maxTokensPerRun);
        el.maxMinInput.value = String(s.caps.maxMinutesPerRun);
        el.maxParallelInput.value = String(s.caps.maxParallelAgents);
      }
      el.allowedCmdsInput.value = (s.allowedCommands || []).join('\\n');
      el.blockedCmdsInput.value = (s.blockedCommands || []).join('\\n');
      el.schedulerChk.checked = Boolean(s.schedulerEnabled);
    });

    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
	}
}
