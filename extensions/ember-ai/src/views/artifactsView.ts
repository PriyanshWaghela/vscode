/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { AgentManager } from '../agents/agentManager';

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
    * { box-sizing: border-box; }
    body { margin: 0; padding: 10px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-sideBar-background); display: flex; flex-direction: column; gap: 10px; }
    .card { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 8px; background: var(--vscode-editor-background); display: flex; flex-direction: column; gap: 6px; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
    .btn { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; border-radius: 3px; padding: 3px 8px; cursor: pointer; font-size: 11px; }
    .btn-sec { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    .btn-danger { background: var(--vscode-inputValidation-errorBackground); color: var(--vscode-errorForeground); border: 1px solid var(--vscode-inputValidation-errorBorder); }
    .meta { font-size: 11px; color: var(--vscode-descriptionForeground); }
    .diff { background: var(--vscode-sideBar-background); border: 1px solid var(--vscode-panel-border); padding: 6px; max-height: 150px; overflow: auto; font-family: var(--vscode-editor-font-family); font-size: 11px; white-space: pre; }
    .link { background: none; border: none; color: var(--vscode-textLink-foreground); padding: 2px 4px; cursor: pointer; font-size: 11.5px; text-decoration: underline; }
  </style>
</head>
<body>
  <div id="pendingBox"></div>
  <div id="runsBox" style="display:flex;flex-direction:column;gap:8px;"></div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const el = {
      pendingBox: document.getElementById('pendingBox'),
      runsBox: document.getElementById('runsBox'),
    };

    function render(state) {
      el.pendingBox.innerHTML = '';
      el.runsBox.innerHTML = '';

      const liveRuns = state.liveRuns || [];
      for (const r of liveRuns) {
        if (r.pendingApproval && r.pendingApproval.diffPreview) {
          const card = document.createElement('div');
          card.className = 'card';
          const title = document.createElement('strong');
          title.textContent = 'Pending Diff: ' + r.pendingApproval.title;
          const diff = document.createElement('div');
          diff.className = 'diff';
          diff.textContent = r.pendingApproval.diffPreview;
          const row = document.createElement('div');
          row.className = 'row';
          const accept = document.createElement('button');
          accept.className = 'btn';
          accept.textContent = 'Accept Diff';
          accept.onclick = () => vscode.postMessage({ type: 'approve', runId: r.id, approved: true });
          const reject = document.createElement('button');
          reject.className = 'btn btn-danger';
          reject.textContent = 'Reject Diff';
          reject.onclick = () => vscode.postMessage({ type: 'approve', runId: r.id, approved: false });
          row.append(accept, reject);
          card.append(title, diff, row);
          el.pendingBox.appendChild(card);
        }
      }

      const diskRuns = state.diskRuns || [];
      const checkpoints = new Set(state.checkpoints || []);
      if (diskRuns.length === 0) {
        const m = document.createElement('div');
        m.className = 'meta';
        m.textContent = 'No run artifacts recorded under .ember/artifacts yet.';
        el.runsBox.appendChild(m);
        return;
      }

      for (const run of diskRuns) {
        const card = document.createElement('div');
        card.className = 'card';
        const top = document.createElement('div');
        top.className = 'row';
        const idEl = document.createElement('strong');
        idEl.textContent = run.runId;
        top.appendChild(idEl);
        if (checkpoints.has(run.runId)) {
          const rb = document.createElement('button');
          rb.className = 'btn btn-sec';
          rb.textContent = 'Rollback Checkpoint';
          rb.onclick = () => vscode.postMessage({ type: 'rollback', runId: run.runId });
          top.appendChild(rb);
        }
        const filesRow = document.createElement('div');
        filesRow.className = 'row';
        for (const a of run.artifacts) {
          const btn = document.createElement('button');
          btn.className = 'link';
          btn.textContent = a.name;
          btn.onclick = () => vscode.postMessage({ type: 'openArtifact', filePath: a.path });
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
