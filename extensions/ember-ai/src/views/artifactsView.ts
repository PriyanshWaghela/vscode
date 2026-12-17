/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { AgentManager } from '../agents/agentManager';
import { EMBER_BASE_CSS, EMBER_FLAME_SVG } from './uiTheme';

type InboundMsg =
	| { type: 'ready' }
	| { type: 'openArtifact'; filePath: string }
	| { type: 'approve'; runId: string; approved: boolean }
	| { type: 'rollback'; runId: string };

export class EmberArtifactsViewProvider implements vscode.WebviewViewProvider {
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
		const root = this.agentManager.getWorkspaceRoot();
		const diskRuns = root ? await this.agentManager.artifacts.listAllRuns(root) : [];
		const checkpoints = root ? await this.agentManager.checkpoints.listCheckpoints(root) : [];
		const liveRuns = this.agentManager.listRuns();
		await this.view.webview.postMessage({
			type: 'state',
			diskRuns,
			checkpoints,
			liveRuns,
		});
	}

	private async handleMessage(msg: InboundMsg): Promise<void> {
		try {
			switch (msg.type) {
				case 'ready':
					await this.refresh();
					break;
				case 'openArtifact': {
					const uri = vscode.Uri.file(msg.filePath);
					if (/\.(png|jpg|jpeg|webp)$/i.test(msg.filePath)) {
						await vscode.commands.executeCommand('vscode.open', uri);
					} else {
						const doc = await vscode.workspace.openTextDocument(uri);
						await vscode.window.showTextDocument(doc);
					}
					break;
				}
				case 'approve':
					this.agentManager.resolveApproval(msg.runId, msg.approved);
					await this.refresh();
					break;
				case 'rollback': {
					const res = await this.agentManager.rollbackRun(msg.runId);
					vscode.window.showInformationMessage(
						`Rolled back ${msg.runId}: restored ${res.restoredFiles.length} file(s), removed ${res.removedFiles.length} file(s).`
					);
					await this.refresh();
					break;
				}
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
  <title>Ember Artifacts</title>
  <style nonce="${nonce}">
    ${EMBER_BASE_CSS}
    .artifact-chip {
      border: 1px solid var(--ember-border);
      background: color-mix(in srgb, var(--vscode-foreground) 6%, transparent);
      color: var(--vscode-textLink-foreground);
      border-radius: 6px;
      padding: 3px 8px;
      font-size: 11px;
      cursor: pointer;
    }
    .artifact-chip:hover {
      border-color: var(--ember-accent-border);
      background: var(--ember-accent-soft);
    }
  </style>
</head>
<body>
  <div class="ember-topbar">
    <div class="ember-brand">${EMBER_FLAME_SVG}<span>Artifacts &amp; Checkpoints</span></div>
    <span id="runsBadge" class="ember-badge ember-badge-accent">0 runs</span>
  </div>
  <div class="ember-page">
    <div id="pendingBox" style="display:flex;flex-direction:column;gap:8px;"></div>
    <div id="runsBox" style="display:flex;flex-direction:column;gap:8px;"></div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const el = {
      runsBadge: document.getElementById('runsBadge'),
      pendingBox: document.getElementById('pendingBox'),
      runsBox: document.getElementById('runsBox'),
    };

    function renderDiff(text) {
      const box = document.createElement('div');
      box.className = 'ember-diff';
      for (const line of (text || '').split(/\\r?\\n/).slice(0, 140)) {
        const s = document.createElement('span');
        s.textContent = line || ' ';
        if (line.startsWith('+') && !line.startsWith('+++')) s.className = 'ember-diff-add';
        else if (line.startsWith('-') && !line.startsWith('---')) s.className = 'ember-diff-del';
        else if (line.startsWith('@@')) s.className = 'ember-diff-hunk';
        box.appendChild(s);
      }
      return box;
    }

    function render(state) {
      el.pendingBox.innerHTML = '';
      el.runsBox.innerHTML = '';

      const liveRuns = state.liveRuns || [];
      for (const r of liveRuns) {
        if (r.pendingApproval && r.pendingApproval.diffPreview) {
          const card = document.createElement('div');
          card.className = 'ember-card ember-card-accent';
          const title = document.createElement('strong');
          title.textContent = 'Pending Diff: ' + r.pendingApproval.title;
          const row = document.createElement('div');
          row.className = 'ember-row-tight';
          const accept = document.createElement('button');
          accept.className = 'ember-btn ember-btn-ok ember-btn-sm';
          accept.textContent = 'Accept & Apply';
          accept.addEventListener('click', () => vscode.postMessage({ type: 'approve', runId: r.id, approved: true }));
          const reject = document.createElement('button');
          reject.className = 'ember-btn ember-btn-danger ember-btn-sm';
          reject.textContent = 'Reject Diff';
          reject.addEventListener('click', () => vscode.postMessage({ type: 'approve', runId: r.id, approved: false }));
          row.append(accept, reject);
          card.append(title, renderDiff(r.pendingApproval.diffPreview), row);
          el.pendingBox.appendChild(card);
        }
      }

      const diskRuns = state.diskRuns || [];
      el.runsBadge.textContent = diskRuns.length + ' run(s)';
      const checkpoints = new Set(state.checkpoints || []);
      if (diskRuns.length === 0) {
        const m = document.createElement('div');
        m.className = 'ember-card ember-meta';
        m.textContent = 'No run artifacts recorded under .ember/artifacts yet.';
        el.runsBox.appendChild(m);
        return;
      }

      for (const run of diskRuns) {
        const card = document.createElement('div');
        card.className = 'ember-card';
        const top = document.createElement('div');
        top.className = 'ember-row';
        const idEl = document.createElement('strong');
        idEl.textContent = run.runId;
        top.appendChild(idEl);
        if (checkpoints.has(run.runId)) {
          const rb = document.createElement('button');
          rb.className = 'ember-btn ember-btn-danger ember-btn-sm';
          rb.textContent = 'Rollback Checkpoint';
          rb.addEventListener('click', () => vscode.postMessage({ type: 'rollback', runId: run.runId }));
          top.appendChild(rb);
        }
        const filesRow = document.createElement('div');
        filesRow.className = 'ember-row-tight';
        for (const a of run.artifacts) {
          const btn = document.createElement('button');
          btn.className = 'artifact-chip';
          btn.textContent = a.name;
          btn.addEventListener('click', () => vscode.postMessage({ type: 'openArtifact', filePath: a.path }));
          filesRow.appendChild(btn);
        }
        card.append(top, filesRow);
        el.runsBox.appendChild(card);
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
