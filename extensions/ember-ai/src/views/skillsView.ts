/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { AgentManager } from '../agents/agentManager';
import { TriggerMode } from '../agents/agentTypes';
import { EMBER_BASE_CSS, EMBER_FLAME_SVG } from './uiTheme';

type InboundMsg =
	| { type: 'ready' }
	| { type: 'createSkill'; name: string; description: string; trigger: TriggerMode; body: string }
	| { type: 'openSkill'; filePath: string }
	| { type: 'toggleSkill'; skillId: string; enabled: boolean }
	| { type: 'runSkill'; skillName: string };

export class EmberSkillsViewProvider implements vscode.WebviewViewProvider {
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
		const skills = await this.agentManager.getSkills();
		await this.view.webview.postMessage({ type: 'state', skills });
	}

	private async handleMessage(msg: InboundMsg): Promise<void> {
		try {
			switch (msg.type) {
				case 'ready':
					await this.refresh();
					break;
				case 'createSkill': {
					const filePath = await this.agentManager.createSkill(msg.name, msg.description, msg.trigger, msg.body);
					const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
					await vscode.window.showTextDocument(doc);
					await this.refresh();
					break;
				}
				case 'openSkill': {
					const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(msg.filePath));
					await vscode.window.showTextDocument(doc);
					break;
				}
				case 'toggleSkill':
					await this.agentManager.toggleSkill(msg.skillId, msg.enabled);
					await this.refresh();
					break;
				case 'runSkill':
					await this.agentManager.createAndStartRun({
						title: `Skill: ${msg.skillName}`,
						goal: `Run skill "${msg.skillName}" on the current workspace.`,
						mode: 'skill',
						explicitSkillName: msg.skillName,
					});
					await vscode.commands.executeCommand('ember-ai.agentsView.focus');
					break;
			}
		} catch (err) {
			vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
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
  <title>Ember Skills</title>
  <style nonce="${nonce}">
    ${EMBER_BASE_CSS}
  </style>
</head>
<body>
  <div class="ember-topbar">
    <div class="ember-brand">${EMBER_FLAME_SVG}<span>Workspace Skills</span></div>
    <span id="skillsCountBadge" class="ember-badge ember-badge-accent">0</span>
  </div>
  <div class="ember-page">
    <div class="ember-card ember-card-accent">
      <div class="ember-card-title"><span>Create Skill (.ember/skills)</span></div>
      <input id="skillName" type="text" placeholder="Skill name (e.g. code-review)" />
      <input id="skillDesc" type="text" placeholder="Short description" />
      <select id="skillTrigger">
        <option value="manual">trigger: manual</option>
        <option value="always_on">trigger: always_on</option>
        <option value="model_decision">trigger: model_decision</option>
        <option value="glob">trigger: glob</option>
      </select>
      <textarea id="skillBody" placeholder="Skill instructions in Markdown..."></textarea>
      <button id="createBtn" class="ember-btn" type="button">Create Skill</button>
    </div>

    <div id="skillsList" style="display:flex;flex-direction:column;gap:8px;"></div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const el = {
      countBadge: document.getElementById('skillsCountBadge'),
      name: document.getElementById('skillName'),
      desc: document.getElementById('skillDesc'),
      trigger: document.getElementById('skillTrigger'),
      body: document.getElementById('skillBody'),
      createBtn: document.getElementById('createBtn'),
      list: document.getElementById('skillsList'),
    };

    el.createBtn.addEventListener('click', () => {
      const name = el.name.value.trim();
      if (!name) return;
      vscode.postMessage({
        type: 'createSkill',
        name,
        description: el.desc.value.trim(),
        trigger: el.trigger.value,
        body: el.body.value.trim() || '# ' + name + '\\nDescribe steps here.',
      });
      el.name.value = '';
      el.desc.value = '';
      el.body.value = '';
    });

    function render(skills) {
      el.countBadge.textContent = String((skills || []).length);
      el.list.innerHTML = '';
      if (!skills || skills.length === 0) {
        const m = document.createElement('div');
        m.className = 'ember-card ember-meta';
        m.textContent = 'No skills found under .ember/skills/*/SKILL.md.';
        el.list.appendChild(m);
        return;
      }
      for (const s of skills) {
        const card = document.createElement('div');
        card.className = 'ember-card';
        const top = document.createElement('div');
        top.className = 'ember-row';
        const name = document.createElement('strong');
        name.textContent = s.name;
        const rightMeta = document.createElement('div');
        rightMeta.className = 'ember-row-tight';
        const trig = document.createElement('span');
        trig.className = 'ember-badge ember-badge-accent';
        trig.textContent = s.trigger;

        const sw = document.createElement('label');
        sw.className = 'ember-switch';
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = Boolean(s.enabled);
        chk.addEventListener('change', () => vscode.postMessage({ type: 'toggleSkill', skillId: s.id, enabled: chk.checked }));
        const track = document.createElement('span');
        track.className = 'ember-switch-track';
        sw.append(chk, track);

        rightMeta.append(trig, sw);
        top.append(name, rightMeta);

        const desc = document.createElement('div');
        desc.className = 'ember-meta';
        desc.textContent = s.description || '(no description)';

        const actions = document.createElement('div');
        actions.className = 'ember-row-tight';
        const openBtn = document.createElement('button');
        openBtn.className = 'ember-btn ember-btn-sec ember-btn-sm';
        openBtn.textContent = 'Edit SKILL.md';
        openBtn.addEventListener('click', () => vscode.postMessage({ type: 'openSkill', filePath: s.filePath }));

        const runBtn = document.createElement('button');
        runBtn.className = 'ember-btn ember-btn-sm';
        runBtn.textContent = 'Run Skill';
        runBtn.disabled = !s.enabled;
        runBtn.addEventListener('click', () => vscode.postMessage({ type: 'runSkill', skillName: s.name }));

        actions.append(openBtn, runBtn);
        card.append(top, desc, actions);
        el.list.appendChild(card);
      }
    }

    window.addEventListener('message', e => {
      if (e.data && e.data.type === 'state') {
        render(e.data.skills);
      }
    });
    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
	}
}
