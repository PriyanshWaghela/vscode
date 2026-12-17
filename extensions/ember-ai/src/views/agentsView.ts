/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { AgentManager } from '../agents/agentManager';
import { AgentRunMode } from '../agents/agentTypes';

type InboundMsg =
	| { type: 'ready' }
	| { type: 'createRun'; title: string; goal: string; mode: AgentRunMode }
	| { type: 'pause'; runId: string }
	| { type: 'resume'; runId: string }
	| { type: 'stop'; runId: string }
	| { type: 'retry'; runId: string }
	| { type: 'approve'; runId: string; approved: boolean }
	| { type: 'openArtifact'; filePath: string };

export class EmberAgentsViewProvider implements vscode.WebviewViewProvider {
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
		await this.view.webview.postMessage({
			type: 'state',
			runs: this.agentManager.listRuns(),
			caps: this.agentManager.getCaps(),
			activeQueue: this.agentManager.queue.getActiveCount(),
		});
	}

	private async handleMessage(msg: InboundMsg): Promise<void> {
		try {
			switch (msg.type) {
				case 'ready':
					await this.refresh();
					break;
				case 'createRun':
					await this.agentManager.createAndStartRun({
						title: msg.title.trim() || 'Agent Task',
						goal: msg.goal.trim(),
						mode: msg.mode || 'goal',
					});
					break;
				case 'pause':
					this.agentManager.pauseRun(msg.runId);
					break;
				case 'resume':
					this.agentManager.resumeRun(msg.runId);
					break;
				case 'stop':
					this.agentManager.stopRun(msg.runId);
					break;
				case 'retry':
					await this.agentManager.retryRun(msg.runId);
					break;
				case 'approve':
					this.agentManager.resolveApproval(msg.runId, msg.approved);
					break;
				case 'openArtifact': {
					const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(msg.filePath));
					await vscode.window.showTextDocument(doc);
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
  <title>Ember Agents</title>
  <style nonce="${nonce}">
    * { box-sizing: border-box; }
    body { margin: 0; padding: 10px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-sideBar-background); display: flex; flex-direction: column; gap: 10px; }
    .card { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 8px; background: var(--vscode-editor-background); display: flex; flex-direction: column; gap: 6px; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
    input, select, textarea, button { font-family: inherit; font-size: inherit; }
    input, select, textarea { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 3px; padding: 4px 6px; width: 100%; }
    textarea { resize: vertical; min-height: 48px; }
    .btn { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; border-radius: 3px; padding: 4px 8px; cursor: pointer; font-size: 11.5px; }
    .btn-sec { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    .btn-danger { background: var(--vscode-inputValidation-errorBackground); color: var(--vscode-errorForeground); border: 1px solid var(--vscode-inputValidation-errorBorder); }
    .badge { padding: 1px 6px; border-radius: 10px; font-size: 10.5px; font-weight: 600; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
    .status-waiting_approval { background: #78350f; color: #fde68a; }
    .status-running { background: #14532d; color: #86efac; }
    .status-failed { background: #7f1d1d; color: #fca5a5; }
    .meta { font-size: 11px; color: var(--vscode-descriptionForeground); }
    .diff { background: var(--vscode-sideBar-background); border: 1px solid var(--vscode-panel-border); padding: 6px; max-height: 160px; overflow: auto; font-family: var(--vscode-editor-font-family); font-size: 11px; white-space: pre; }
    .subtree { border-left: 2px solid var(--vscode-panel-border); padding-left: 8px; margin-top: 4px; display: flex; flex-direction: column; gap: 3px; font-size: 11px; }
    .link { background: none; border: none; color: var(--vscode-textLink-foreground); padding: 0; cursor: pointer; font-size: 11px; text-decoration: underline; }
  </style>
</head>
<body>
  <div class="card">
    <strong>New Agent Run</strong>
    <input id="runTitle" placeholder="Run title (e.g. Fix parser bug)" />
    <select id="runMode">
      <option value="goal">/goal — Execute with tools &amp; approvals</option>
      <option value="plan">/plan — Plan only (no edits)</option>
      <option value="review">/review — Reviewer subagent (no edits)</option>
      <option value="verify">/verify — Security &amp; verification</option>
    </select>
    <textarea id="runGoal" placeholder="Describe the task for the agent..."></textarea>
    <button id="startBtn" class="btn" type="button">Start Agent Run</button>
    <div id="capsInfo" class="meta"></div>
  </div>

  <div id="runsList" style="display:flex;flex-direction:column;gap:8px;"></div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const el = {
      title: document.getElementById('runTitle'),
      mode: document.getElementById('runMode'),
      goal: document.getElementById('runGoal'),
      startBtn: document.getElementById('startBtn'),
      capsInfo: document.getElementById('capsInfo'),
      runsList: document.getElementById('runsList'),
    };

    el.startBtn.addEventListener('click', () => {
      const goal = el.goal.value.trim();
      if (!goal) return;
      vscode.postMessage({ type: 'createRun', title: el.title.value.trim() || goal.slice(0, 40), goal, mode: el.mode.value });
      el.title.value = '';
      el.goal.value = '';
    });

    function render(state) {
      if (state.caps) {
        el.capsInfo.textContent = 'Caps: ' + state.caps.maxRequestsPerRun + ' req · ' + state.caps.maxStepsPerRun + ' steps · ' + state.caps.maxTokensPerRun + ' tok · ' + state.caps.maxMinutesPerRun + 'm · max parallel ' + state.caps.maxParallelAgents + ' (active ' + state.activeQueue + ')';
      }
      el.runsList.innerHTML = '';
      const runs = state.runs || [];
      if (runs.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'meta';
        empty.textContent = 'No agent runs yet. Start a run above or use /plan or /goal in Chat.';
        el.runsList.appendChild(empty);
        return;
      }

      for (const r of runs) {
        const card = document.createElement('div');
        card.className = 'card';

        const top = document.createElement('div');
        top.className = 'row';
        const title = document.createElement('strong');
        title.textContent = r.title;
        const badge = document.createElement('span');
        badge.className = 'badge status-' + r.status;
        badge.textContent = r.status;
        top.append(title, badge);

        const stepEl = document.createElement('div');
        stepEl.className = 'meta';
        const elapsedSec = Math.round(((r.finishedAt ? r.elapsedMs : (Date.now() - r.createdAt)) || 0) / 1000);
        stepEl.textContent = r.currentStep + ' · ' + r.provider + '/' + r.model + ' · ' + r.requestsUsed + ' req · ' + r.tokensUsed + ' tok · ' + elapsedSec + 's';

        const controls = document.createElement('div');
        controls.className = 'row';
        if (r.status === 'running') {
          const b = document.createElement('button');
          b.className = 'btn btn-sec';
          b.textContent = 'Pause';
          b.onclick = () => vscode.postMessage({ type: 'pause', runId: r.id });
          controls.appendChild(b);
        }
        if (r.status === 'paused') {
          const b = document.createElement('button');
          b.className = 'btn';
          b.textContent = 'Resume';
          b.onclick = () => vscode.postMessage({ type: 'resume', runId: r.id });
          controls.appendChild(b);
        }
        if (r.status === 'running' || r.status === 'paused' || r.status === 'waiting_approval' || r.status === 'queued') {
          const b = document.createElement('button');
          b.className = 'btn btn-danger';
          b.textContent = 'Stop';
          b.onclick = () => vscode.postMessage({ type: 'stop', runId: r.id });
          controls.appendChild(b);
        }
        if (r.status === 'done' || r.status === 'failed' || r.status === 'cancelled') {
          const b = document.createElement('button');
          b.className = 'btn btn-sec';
          b.textContent = 'Retry';
          b.onclick = () => vscode.postMessage({ type: 'retry', runId: r.id });
          controls.appendChild(b);
        }

        card.append(top, stepEl, controls);

        if (r.pendingApproval) {
          const ap = document.createElement('div');
          ap.className = 'card';
          const apTitle = document.createElement('strong');
          apTitle.textContent = 'Approval Required: ' + r.pendingApproval.title;
          const apDetail = document.createElement('div');
          apDetail.className = 'meta';
          apDetail.textContent = r.pendingApproval.detail;
          ap.append(apTitle, apDetail);
          if (r.pendingApproval.diffPreview) {
            const diff = document.createElement('div');
            diff.className = 'diff';
            diff.textContent = r.pendingApproval.diffPreview;
            ap.appendChild(diff);
          }
          if (r.pendingApproval.command) {
            const cmd = document.createElement('div');
            cmd.className = 'diff';
            cmd.textContent = '$ ' + r.pendingApproval.command;
            ap.appendChild(cmd);
          }
          const btns = document.createElement('div');
          btns.className = 'row';
          const accept = document.createElement('button');
          accept.className = 'btn';
          accept.textContent = 'Accept';
          accept.onclick = () => vscode.postMessage({ type: 'approve', runId: r.id, approved: true });
          const reject = document.createElement('button');
          reject.className = 'btn btn-danger';
          reject.textContent = 'Reject';
          reject.onclick = () => vscode.postMessage({ type: 'approve', runId: r.id, approved: false });
          btns.append(accept, reject);
          ap.appendChild(btns);
          card.appendChild(ap);
        }

        if (r.subagents && r.subagents.length > 0) {
          const tree = document.createElement('div');
          tree.className = 'subtree';
          const hdr = document.createElement('strong');
          hdr.textContent = 'Subagents:';
          tree.appendChild(hdr);
          for (const s of r.subagents) {
            const line = document.createElement('div');
            line.textContent = '• [' + s.role + '] ' + s.status + ' (' + s.requestsUsed + ' req, ' + s.tokensUsed + ' tok) — ' + (s.summary || s.task).slice(0, 90);
            tree.appendChild(line);
          }
          card.appendChild(tree);
        }

        if (r.artifacts && r.artifacts.length > 0) {
          const arts = document.createElement('div');
          arts.className = 'row';
          for (const a of r.artifacts) {
            const link = document.createElement('button');
            link.className = 'link';
            link.textContent = a.name;
            link.onclick = () => vscode.postMessage({ type: 'openArtifact', filePath: a.path });
            arts.appendChild(link);
          }
          card.appendChild(arts);
        }

        el.runsList.appendChild(card);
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
