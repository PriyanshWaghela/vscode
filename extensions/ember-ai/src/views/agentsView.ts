/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { AgentManager } from '../agents/agentManager';
import { AgentRunMode } from '../agents/agentTypes';
import { EMBER_BASE_CSS, EMBER_FLAME_SVG } from './uiTheme';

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
    ${EMBER_BASE_CSS}
    .subtree {
      border-left: 2px solid var(--ember-accent-border);
      padding-left: 9px;
      margin-top: 2px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 11px;
    }
    .artifact-chip {
      border: 1px solid var(--ember-border);
      background: color-mix(in srgb, var(--vscode-foreground) 6%, transparent);
      color: var(--vscode-textLink-foreground);
      border-radius: 6px;
      padding: 2px 7px;
      font-size: 10.5px;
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
    <div class="ember-brand">${EMBER_FLAME_SVG}<span>Agents &amp; Subagents</span></div>
    <span id="capsBadge" class="ember-badge ember-badge-accent">0 active</span>
  </div>
  <div class="ember-page">
    <div class="ember-card ember-card-accent">
      <div class="ember-card-title"><span>Launch Agent Run</span></div>
      <input id="runTitle" type="text" placeholder="Task title (e.g. Fix parser edge case)" />
      <select id="runMode">
        <option value="goal">/goal — Autonomous execute with tools &amp; diff approvals</option>
        <option value="plan">/plan — Architecture plan (plan.md &amp; tasks.md)</option>
        <option value="review">/review — Read-only reviewer subagent</option>
        <option value="verify">/verify — Security &amp; verification audit</option>
      </select>
      <textarea id="runGoal" placeholder="Describe the goal or change request..."></textarea>
      <button id="startBtn" class="ember-btn" type="button">Launch Agent</button>
      <div id="capsInfo" class="ember-meta"></div>
    </div>

    <div id="runsList" style="display:flex;flex-direction:column;gap:8px;"></div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const el = {
      capsBadge: document.getElementById('capsBadge'),
      title: document.getElementById('runTitle'),
      mode: document.getElementById('runMode'),
      goal: document.getElementById('runGoal'),
      startBtn: document.getElementById('startBtn'),
      capsInfo: document.getElementById('capsInfo'),
      runsList: document.getElementById('runsList'),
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

    el.startBtn.addEventListener('click', () => {
      const goal = el.goal.value.trim();
      if (!goal) return;
      vscode.postMessage({ type: 'createRun', title: el.title.value.trim() || goal.slice(0, 40), goal, mode: el.mode.value });
      el.title.value = '';
      el.goal.value = '';
    });

    function render(state) {
      el.capsBadge.textContent = (state.activeQueue || 0) + ' active';
      if (state.caps) {
        el.capsInfo.textContent = 'Caps: ' + state.caps.maxRequestsPerRun + ' req · ' + state.caps.maxStepsPerRun + ' steps · ' + state.caps.maxTokensPerRun + ' tok · ' + state.caps.maxMinutesPerRun + 'm · max ' + state.caps.maxParallelAgents + ' parallel';
      }
      el.runsList.innerHTML = '';
      const runs = state.runs || [];
      if (runs.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'ember-card ember-meta';
        empty.textContent = 'No agent runs yet. Launch above or switch Agent Studio to Agent mode.';
        el.runsList.appendChild(empty);
        return;
      }

      for (const r of runs) {
        const card = document.createElement('div');
        card.className = 'ember-card' + (r.status === 'running' || r.status === 'waiting_approval' ? ' ember-card-accent' : '');

        const top = document.createElement('div');
        top.className = 'ember-row';
        const left = document.createElement('div');
        left.className = 'ember-row-tight';
        if (r.status === 'running') {
          const p = document.createElement('span');
          p.className = 'ember-pulse';
          left.appendChild(p);
        }
        const title = document.createElement('strong');
        title.textContent = r.title;
        left.appendChild(title);

        const badge = document.createElement('span');
        badge.className = 'ember-badge status-' + r.status;
        badge.textContent = r.status.replace('_', ' ');
        top.append(left, badge);

        const maxSteps = (state.caps && state.caps.maxStepsPerRun) || 20;
        const pct = Math.min(100, Math.round(((r.stepsUsed || 0) / Math.max(1, maxSteps)) * 100));
        const prog = document.createElement('div');
        prog.className = 'ember-progress';
        const bar = document.createElement('div');
        bar.className = 'ember-progress-bar';
        bar.style.width = pct + '%';
        prog.appendChild(bar);

        const stepEl = document.createElement('div');
        stepEl.className = 'ember-meta';
        const elapsedSec = Math.round(((r.finishedAt ? r.elapsedMs : (Date.now() - r.createdAt)) || 0) / 1000);
        stepEl.textContent = r.currentStep + ' · ' + r.provider + '/' + r.model + ' · ' + r.requestsUsed + ' req · ' + r.tokensUsed + ' tok · ' + elapsedSec + 's';

        const controls = document.createElement('div');
        controls.className = 'ember-row-tight';
        if (r.status === 'running') {
          const b = document.createElement('button');
          b.className = 'ember-btn ember-btn-sec ember-btn-sm';
          b.textContent = 'Pause';
          b.addEventListener('click', () => vscode.postMessage({ type: 'pause', runId: r.id }));
          controls.appendChild(b);
        }
        if (r.status === 'paused') {
          const b = document.createElement('button');
          b.className = 'ember-btn ember-btn-sm';
          b.textContent = 'Resume';
          b.addEventListener('click', () => vscode.postMessage({ type: 'resume', runId: r.id }));
          controls.appendChild(b);
        }
        if (r.status === 'running' || r.status === 'paused' || r.status === 'waiting_approval' || r.status === 'queued') {
          const b = document.createElement('button');
          b.className = 'ember-btn ember-btn-danger ember-btn-sm';
          b.textContent = 'Stop';
          b.addEventListener('click', () => vscode.postMessage({ type: 'stop', runId: r.id }));
          controls.appendChild(b);
        }
        if (r.status === 'done' || r.status === 'failed' || r.status === 'cancelled') {
          const b = document.createElement('button');
          b.className = 'ember-btn ember-btn-sec ember-btn-sm';
          b.textContent = 'Retry';
          b.addEventListener('click', () => vscode.postMessage({ type: 'retry', runId: r.id }));
          controls.appendChild(b);
        }

        card.append(top, prog, stepEl, controls);

        if (r.pendingApproval) {
          const ap = document.createElement('div');
          ap.className = 'ember-card ember-card-accent';
          const apTitle = document.createElement('strong');
          apTitle.textContent = 'Approval Required: ' + r.pendingApproval.title;
          const apDetail = document.createElement('div');
          apDetail.className = 'ember-meta';
          apDetail.textContent = r.pendingApproval.description || r.pendingApproval.detail || '';
          ap.append(apTitle, apDetail);
          if (r.pendingApproval.diffPreview) {
            ap.appendChild(renderDiff(r.pendingApproval.diffPreview));
          }
          if (r.pendingApproval.command) {
            const cmd = document.createElement('div');
            cmd.className = 'ember-diff';
            cmd.textContent = '$ ' + r.pendingApproval.command;
            ap.appendChild(cmd);
          }
          const btns = document.createElement('div');
          btns.className = 'ember-row-tight';
          const accept = document.createElement('button');
          accept.className = 'ember-btn ember-btn-ok ember-btn-sm';
          accept.textContent = 'Accept & Apply';
          accept.addEventListener('click', () => vscode.postMessage({ type: 'approve', runId: r.id, approved: true }));
          const reject = document.createElement('button');
          reject.className = 'ember-btn ember-btn-danger ember-btn-sm';
          reject.textContent = 'Reject';
          reject.addEventListener('click', () => vscode.postMessage({ type: 'approve', runId: r.id, approved: false }));
          btns.append(accept, reject);
          ap.appendChild(btns);
          card.appendChild(ap);
        }

        if (r.subagents && r.subagents.length > 0) {
          const tree = document.createElement('div');
          tree.className = 'subtree';
          const hdr = document.createElement('strong');
          hdr.textContent = 'Subagents';
          tree.appendChild(hdr);
          for (const s of r.subagents) {
            const line = document.createElement('div');
            line.textContent = '[' + s.role + '] ' + s.status + ' (' + s.requestsUsed + ' req, ' + s.tokensUsed + ' tok) — ' + (s.summary || s.task).slice(0, 90);
            tree.appendChild(line);
          }
          card.appendChild(tree);
        }

        if (r.artifacts && r.artifacts.length > 0) {
          const arts = document.createElement('div');
          arts.className = 'ember-row-tight';
          for (const a of r.artifacts) {
            const name = a.name || (typeof a === 'string' ? a.split(/[\\\\/]/).pop() : 'artifact');
            const p = a.path || a;
            const link = document.createElement('button');
            link.className = 'artifact-chip';
            link.textContent = name;
            link.addEventListener('click', () => vscode.postMessage({ type: 'openArtifact', filePath: p }));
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
