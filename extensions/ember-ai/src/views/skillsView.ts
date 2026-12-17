/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { AgentManager } from '../agents/agentManager';
import { TriggerMode } from '../agents/agentTypes';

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
    * { box-sizing: border-box; }
    body { margin: 0; padding: 10px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-sideBar-background); display: flex; flex-direction: column; gap: 10px; }
    .card { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 8px; background: var(--vscode-editor-background); display: flex; flex-direction: column; gap: 6px; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    input, select, textarea, button { font-family: inherit; font-size: inherit; }
    input, select, textarea { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 3px; padding: 4px 6px; width: 100%; }
    textarea { resize: vertical; min-height: 52px; }
    .btn { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; border-radius: 3px; padding: 4px 8px; cursor: pointer; font-size: 11.5px; }
    .btn-sec { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    .meta { font-size: 11px; color: var(--vscode-descriptionForeground); }
    .badge { padding: 1px 6px; border-radius: 10px; font-size: 10.5px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  </style>
</head>
<body>
  <div class="card">
    <strong>Create Workspace Skill (.ember/skills)</strong>
    <input id="skillName" placeholder="Skill name (e.g. code-review)" />
    <input id="skillDesc" placeholder="Short description" />
    <select id="skillTrigger">
      <option value="manual">trigger: manual</option>
      <option value="always_on">trigger: always_on</option>
      <option value="model_decision">trigger: model_decision</option>
      <option value="glob">trigger: glob</option>
    </select>
    <textarea id="skillBody" placeholder="Skill instructions in Markdown..."></textarea>
    <button id="createBtn" class="btn" type="button">Create Skill</button>
  </div>

  <div id="skillsList" style="display:flex;flex-direction:column;gap:8px;"></div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const el = {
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
      el.list.innerHTML = '';
      if (!skills || skills.length === 0) {
        const m = document.createElement('div');
        m.className = 'meta';
        m.textContent = 'No skills found under .ember/skills/*/SKILL.md.';
        el.list.appendChild(m);
        return;
      }
      for (const s of skills) {
        const card = document.createElement('div');
        card.className = 'card';
        const top = document.createElement('div');
        top.className = 'row';
        const name = document.createElement('strong');
        name.textContent = s.name;
        const trig = document.createElement('span');
        trig.className = 'badge';
        trig.textContent = s.trigger;
        top.append(name, trig);

        const desc = document.createElement('div');
        desc.className = 'meta';
        desc.textContent = s.description || '(no description)';

        const actions = document.createElement('div');
        actions.className = 'row';
        const openBtn = document.createElement('button');
        openBtn.className = 'btn btn-sec';
        openBtn.textContent = 'Open';
        openBtn.onclick = () => vscode.postMessage({ type: 'openSkill', filePath: s.filePath });

        const toggleBtn = document.createElement('button');
        toggleBtn.className = 'btn btn-sec';
        toggleBtn.textContent = s.enabled ? 'Disable' : 'Enable';
        toggleBtn.onclick = () => vscode.postMessage({ type: 'toggleSkill', skillId: s.id, enabled: !s.enabled });

        const runBtn = document.createElement('button');
        runBtn.className = 'btn';
        runBtn.textContent = 'Run';
        runBtn.disabled = !s.enabled;
        runBtn.onclick = () => vscode.postMessage({ type: 'runSkill', skillName: s.name });

        actions.append(openBtn, toggleBtn, runBtn);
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
