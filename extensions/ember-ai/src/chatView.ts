/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { AgentManager } from './agents/agentManager';
import { parseSlashCommand } from './agents/slashCommands';
import { GroqGateway } from './groq';
import { QuotaPool } from './quota';
import { redactText } from './security/redaction';
import { ChatMessageInput, GroqModel, ProviderId, QuotaSnapshot } from './types';

interface UiChatMessage {
	id: string;
	role: 'user' | 'assistant';
	content: string;
	model?: string;
	latencyMs?: number;
	tokensUsed?: number;
}

interface ContextFlags {
	activeFile: boolean;
	selection: boolean;
	diagnostics: boolean;
}

interface ContextPreview {
	activeFileName: string | null;
	hasSelection: boolean;
	selectionLines: number;
	diagnosticsCount: number;
}

type WebviewInboundMessage =
	| { type: 'ready' }
	| { type: 'setKey' }
	| { type: 'clearKey' }
	| { type: 'refreshModels' }
	| { type: 'openSettings' }
	| { type: 'openAgents' }
	| { type: 'selectProvider'; provider: ProviderId }
	| { type: 'selectModel'; model: string }
	| { type: 'send'; text: string; context: ContextFlags }
	| { type: 'stop' }
	| { type: 'clearChat' }
	| { type: 'resetLocalQuota' }
	| { type: 'copyCode'; code: string }
	| { type: 'insertCode'; code: string };

export class EmberChatViewProvider implements vscode.WebviewViewProvider {
	private view: vscode.WebviewView | undefined;
	private messages: UiChatMessage[] = [];
	private models: GroqModel[] = [];
	private activeRequestCts: vscode.CancellationTokenSource | undefined;
	private sending = false;
	private lastError: string | null = null;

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

		webviewView.webview.onDidReceiveMessage((msg: WebviewInboundMessage) => {
			void this.handleMessage(msg);
		});

		webviewView.onDidChangeVisibility(() => {
			if (webviewView.visible) {
				void this.syncState();
			}
		});

		webviewView.onDidDispose(() => {
			if (this.view === webviewView) {
				this.view = undefined;
			}
		});
	}

	async refresh(): Promise<void> {
		await this.syncState();
	}

	private getContextPreview(): ContextPreview {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			return {
				activeFileName: null,
				hasSelection: false,
				selectionLines: 0,
				diagnosticsCount: 0,
			};
		}
		const sel = editor.selection;
		const hasSelection = !sel.isEmpty;
		const selectionLines = hasSelection ? sel.end.line - sel.start.line + 1 : 0;
		const diagnostics = vscode.languages.getDiagnostics(editor.document.uri);
		return {
			activeFileName: path.basename(editor.document.fileName || editor.document.uri.fsPath),
			hasSelection,
			selectionLines,
			diagnosticsCount: diagnostics.length,
		};
	}

	private buildContextSystemMessage(flags: ContextFlags): string | null {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			return null;
		}
		const sections: string[] = [];
		const fileName = path.basename(editor.document.fileName || editor.document.uri.fsPath);
		const lang = editor.document.languageId;

		if (flags.selection && !editor.selection.isEmpty) {
			const selectedText = editor.document.getText(editor.selection).slice(0, 6000);
			sections.push(`Selected code in ${fileName} (${lang}):\n\`\`\`${lang}\n${selectedText}\n\`\`\``);
		}

		if (flags.activeFile) {
			const docText = editor.document.getText().slice(0, 8000);
			sections.push(`Active file ${fileName} (${lang}):\n\`\`\`${lang}\n${docText}\n\`\`\``);
		}

		if (flags.diagnostics) {
			const diags = vscode.languages.getDiagnostics(editor.document.uri).slice(0, 20);
			if (diags.length > 0) {
				const formatted = diags
					.map(d => {
						const sev = d.severity === vscode.DiagnosticSeverity.Error ? 'ERROR'
							: d.severity === vscode.DiagnosticSeverity.Warning ? 'WARN'
								: 'INFO';
						return `- [${sev}] Line ${d.range.start.line + 1}: ${d.message}`;
					})
					.join('\n');
				sections.push(`Diagnostics for ${fileName}:\n${formatted}`);
			}
		}

		return sections.length > 0 ? sections.join('\n\n') : null;
	}

	private async syncState(): Promise<void> {
		if (!this.view) {
			return;
		}
		const hasKey = await this.groqGateway.hasKey();
		if (hasKey && this.models.length === 0) {
			try {
				this.models = await this.groqGateway.listModels(false);
			} catch {
				// Ignore transient model load failure during initial sync
			}
		} else if (!hasKey) {
			this.models = [];
		}

		const config = vscode.workspace.getConfiguration('ember-ai');
		const selectedModel = config.get<string>('model', 'auto');
		const selectedProvider = this.groqGateway.getActiveProvider();
		const quota: QuotaSnapshot = await this.quotaPool.getSnapshot();

		await this.view.webview.postMessage({
			type: 'state',
			hasKey,
			models: this.models,
			selectedModel,
			selectedProvider,
			quota,
			messages: this.messages,
			sending: this.sending,
			error: this.lastError,
			contextPreview: this.getContextPreview(),
		});
	}

	private async handleMessage(msg: WebviewInboundMessage): Promise<void> {
		switch (msg.type) {
			case 'ready': {
				await this.syncState();
				break;
			}
			case 'setKey': {
				await vscode.commands.executeCommand('ember-ai.setKey');
				this.lastError = null;
				if (await this.groqGateway.hasKey()) {
					try {
						this.models = await this.groqGateway.listModels(true);
					} catch {
						// ignored
					}
				}
				await this.syncState();
				break;
			}
			case 'clearKey': {
				await vscode.commands.executeCommand('ember-ai.clearKey');
				this.models = [];
				this.lastError = null;
				await this.syncState();
				break;
			}
			case 'refreshModels': {
				this.lastError = null;
				try {
					this.models = await this.groqGateway.listModels(true);
				} catch (err) {
					this.lastError = err instanceof Error ? err.message : 'Failed to load Groq models.';
				}
				await this.syncState();
				break;
			}
			case 'openSettings': {
				await vscode.commands.executeCommand('ember-ai.openSettings');
				break;
			}
			case 'openAgents': {
				await vscode.commands.executeCommand('ember-ai.openAgents');
				break;
			}
			case 'selectProvider': {
				await vscode.workspace.getConfiguration('ember-ai').update('provider', msg.provider, vscode.ConfigurationTarget.Global);
				this.models = [];
				this.lastError = null;
				await this.onStateChanged();
				await this.syncState();
				break;
			}
			case 'selectModel': {
				await vscode.workspace.getConfiguration('ember-ai').update('model', msg.model, vscode.ConfigurationTarget.Global);
				await this.onStateChanged();
				await this.syncState();
				break;
			}
			case 'stop': {
				this.activeRequestCts?.cancel();
				break;
			}
			case 'clearChat': {
				this.messages = [];
				this.lastError = null;
				await this.syncState();
				break;
			}
			case 'resetLocalQuota': {
				await vscode.commands.executeCommand('ember-ai.resetLocalQuota');
				this.lastError = null;
				await this.syncState();
				break;
			}
			case 'copyCode': {
				await vscode.env.clipboard.writeText(msg.code);
				vscode.window.setStatusBarMessage('Ember AI: Code copied to clipboard', 2500);
				break;
			}
			case 'insertCode': {
				const editor = vscode.window.activeTextEditor;
				if (!editor) {
					vscode.window.showWarningMessage('Open a text editor to insert code at cursor.');
					return;
				}
				await editor.edit(editBuilder => {
					editBuilder.replace(editor.selection, msg.code);
				});
				await vscode.window.showTextDocument(editor.document, editor.viewColumn);
				break;
			}
			case 'send': {
				await this.handleSend(msg.text, msg.context);
				break;
			}
		}
	}

	private async handleSlashCommand(trimmed: string, contextFlags: ContextFlags): Promise<boolean> {
		const parsed = parseSlashCommand(trimmed);
		if (!parsed) {
			return false;
		}
		const pushReply = async (text: string, modelLabel = 'ember-agents') => {
			this.messages = [
				...this.messages,
				{ id: `u-${Date.now()}`, role: 'user', content: trimmed },
				{ id: `a-${Date.now() + 1}`, role: 'assistant', content: text, model: modelLabel },
			];
			await this.syncState();
		};

		try {
			switch (parsed.command) {
				case 'plan': {
					const goal = parsed.arg || 'Analyze the current workspace and create a plan.';
					const run = await this.agentManager.createAndStartRun({ title: `Plan: ${goal.slice(0, 36)}`, goal, mode: 'plan' });
					await pushReply(`Started plan-only run **${run.id}**. Open **Ember AI → Agents** / **Artifacts** to inspect \`plan.md\` and \`tasks.md\`.`);
					return true;
				}
				case 'goal': {
					const goal = parsed.arg || 'Complete requested task in current workspace.';
					const run = await this.agentManager.createAndStartRun({ title: `Goal: ${goal.slice(0, 36)}`, goal, mode: 'goal' });
					await pushReply(`Started \`/goal\` run **${run.id}**. Review pending approvals in **Ember AI → Agents**.`);
					return true;
				}
				case 'review': {
					const target = parsed.arg || vscode.window.activeTextEditor?.document.uri.fsPath || 'current workspace';
					const run = await this.agentManager.createAndStartRun({
						title: `Review: ${path.basename(target)}`,
						goal: `Review ${target} for bugs, edge cases, and security issues without modifying files.`,
						mode: 'review',
					});
					await pushReply(`Started read-only reviewer run **${run.id}** for \`${target}\`.`);
					return true;
				}
				case 'verify': {
					const run = await this.agentManager.createAndStartRun({
						title: 'Verify & Security Audit',
						goal: parsed.arg || 'Run security checks and produce security-report.md',
						mode: 'verify',
					});
					await pushReply(`Started \`/verify\` run **${run.id}**.`);
					return true;
				}
				case 'skill': {
					if (!parsed.arg) {
						await pushReply('Usage: `/skill <name>`');
						return true;
					}
					const run = await this.agentManager.createAndStartRun({
						title: `Skill: ${parsed.arg}`,
						goal: `Execute skill "${parsed.arg}".`,
						mode: 'skill',
						explicitSkillName: parsed.arg,
					});
					await pushReply(`Started skill run **${run.id}** for \`${parsed.arg}\`.`);
					return true;
				}
				case 'browser': {
					if (!parsed.arg) {
						await pushReply('Usage: `/browser <url>`');
						return true;
					}
					const root = this.agentManager.getWorkspaceRoot();
					if (!root) {
						await pushReply('Open a workspace folder first.');
						return true;
					}
					const run = await this.agentManager.createAndStartRun({
						title: `Browser: ${parsed.arg.slice(0, 36)}`,
						goal: `Run browser_check on ${parsed.arg} and summarize findings.`,
						mode: 'browser',
					});
					await pushReply(`Started \`/browser\` verification run **${run.id}** (requires approval in Agents view).`);
					return true;
				}
				case 'schedule': {
					if (!parsed.arg) {
						await pushReply('Usage: `/schedule <task>` (enable `ember-ai.scheduler.enabled` in Settings first).');
						return true;
					}
					const task = this.agentManager.scheduler.schedule(parsed.arg, 15, scheduledGoal => {
						void this.agentManager.createAndStartRun({
							title: `Scheduled: ${scheduledGoal.slice(0, 30)}`,
							goal: scheduledGoal,
							mode: 'plan',
						});
					});
					await pushReply(`Scheduled recurring plan task **${task.id}** every 15m while IDE is open.`);
					return true;
				}
				case 'learn': {
					const lastUser = [...this.messages].reverse().find(m => m.role === 'user')?.content ?? parsed.arg;
					if (!lastUser) {
						await pushReply('Nothing to learn yet. Provide feedback or run `/learn <rule text>`.');
						return true;
					}
					const ruleText = parsed.arg || lastUser;
					const rulePath = await this.agentManager.createRule(`learned-${Date.now()}`, 'always_on', ruleText);
					await pushReply(`Saved learned rule to \`${rulePath}\`.`);
					return true;
				}
				case 'checkpoint': {
					const root = this.agentManager.getWorkspaceRoot();
					if (!root) {
						await pushReply('Open a workspace folder before creating a checkpoint.');
						return true;
					}
					const cpId = `manual-${Date.now()}`;
					const activeFile = vscode.window.activeTextEditor?.document.uri.fsPath;
					if (activeFile) {
						await this.agentManager.checkpoints.backupFileBeforeEdit(root, cpId, activeFile);
					} else {
						await this.agentManager.checkpoints.initCheckpoint(root, cpId);
					}
					await pushReply(`Created checkpoint **${cpId}** under \`.ember/checkpoints/${cpId}/\`.`);
					return true;
				}
				case 'rollback': {
					if (!parsed.arg) {
						await pushReply('Usage: `/rollback <runId>`');
						return true;
					}
					const res = await this.agentManager.rollbackRun(parsed.arg);
					await pushReply(`Rolled back **${parsed.arg}**: restored ${res.restoredFiles.length} file(s), removed ${res.removedFiles.length} file(s).`);
					return true;
				}
				case 'grill-me': {
					// Handle via model chat with clarifying-questions system prompt
					const promptText = parsed.arg || 'Clarify requirements for my current task.';
					this.messages = [...this.messages, { id: `u-${Date.now()}`, role: 'user', content: trimmed }];
					this.sending = true;
					await this.syncState();
					const cts = new vscode.CancellationTokenSource();
					this.activeRequestCts = cts;
					try {
						const ctx = this.buildContextSystemMessage(contextFlags);
						const msgs: ChatMessageInput[] = [
							{ role: 'system', content: 'Ask 3 to 5 concise, high-signal clarifying questions to resolve ambiguity before planning. Do NOT write code or propose edits yet.' },
						];
						if (ctx) {
							msgs.push({ role: 'system', content: redactText(ctx).redacted });
						}
						msgs.push({ role: 'user', content: redactText(promptText).redacted });
						const selectedModel = vscode.workspace.getConfiguration('ember-ai').get<string>('model', 'auto');
						const res = await this.groqGateway.chatCompletion({ model: selectedModel, messages: msgs, feature: 'chat' }, cts.token);
						this.messages = [
							...this.messages,
							{ id: `a-${Date.now()}`, role: 'assistant', content: res.content, model: res.model, latencyMs: res.latencyMs, tokensUsed: res.tokensUsed },
						];
					} finally {
						cts.dispose();
						this.activeRequestCts = undefined;
						this.sending = false;
						await this.onStateChanged();
						await this.syncState();
					}
					return true;
				}
			}
		} catch (err) {
			await pushReply(`Command error: ${err instanceof Error ? err.message : String(err)}`);
			return true;
		}
		return false;
	}

	private async handleSend(rawText: string, contextFlags: ContextFlags): Promise<void> {
		const trimmed = rawText.trim();
		if (!trimmed || this.sending) {
			return;
		}
		if (await this.handleSlashCommand(trimmed, contextFlags)) {
			return;
		}
		this.lastError = null;
		const userMsg: UiChatMessage = {
			id: `u-${Date.now()}`,
			role: 'user',
			content: trimmed,
		};
		this.messages = [...this.messages, userMsg];
		this.sending = true;
		await this.syncState();

		const cts = new vscode.CancellationTokenSource();
		this.activeRequestCts = cts;

		try {
			const apiMessages: ChatMessageInput[] = [
				{
					role: 'system',
					content: 'You are Ember AI, a concise and practical coding assistant inside Ember IDE. Use fenced code blocks with language tags for code.',
				},
			];
			const contextText = this.buildContextSystemMessage(contextFlags);
			if (contextText) {
				apiMessages.push({ role: 'system', content: contextText });
			}
			for (const m of this.messages.slice(-12)) {
				apiMessages.push({ role: m.role, content: m.content });
			}

			const selectedModel = vscode.workspace.getConfiguration('ember-ai').get<string>('model', 'auto');
			const res = await this.groqGateway.chatCompletion(
				{
					model: selectedModel,
					messages: apiMessages,
					feature: 'chat',
				},
				cts.token
			);

			this.messages = [
				...this.messages,
				{
					id: `a-${Date.now()}`,
					role: 'assistant',
					content: res.content,
					model: res.model,
					latencyMs: res.latencyMs,
					tokensUsed: res.tokensUsed,
				},
			];
		} catch (err) {
			if (err instanceof vscode.CancellationError) {
				this.lastError = 'Request stopped.';
			} else {
				this.lastError = err instanceof Error ? err.message : 'Groq chat request failed.';
			}
		} finally {
			if (this.activeRequestCts === cts) {
				this.activeRequestCts = undefined;
			}
			cts.dispose();
			this.sending = false;
			await this.onStateChanged();
			await this.syncState();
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
  <title>Ember AI</title>
  <style nonce="${nonce}">
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-sideBar-background);
      height: 100vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .header {
      padding: 8px 10px;
      border-bottom: 1px solid var(--vscode-panel-border);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .header-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    select, button, textarea {
      font-family: inherit;
      font-size: inherit;
    }
    select {
      flex: 1;
      min-width: 0;
      background: var(--vscode-dropdown-background);
      color: var(--vscode-dropdown-foreground);
      border: 1px solid var(--vscode-dropdown-border);
      padding: 4px 6px;
      border-radius: 3px;
    }
    .btn {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border: none;
      padding: 4px 9px;
      border-radius: 3px;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn:hover:not(:disabled) {
      background: var(--vscode-button-hoverBackground);
    }
    .btn-secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    .btn-secondary:hover:not(:disabled) {
      background: var(--vscode-button-secondaryHoverBackground);
    }
    .btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .quota-line {
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }
    .link-btn {
      background: none;
      border: none;
      padding: 0;
      color: var(--vscode-textLink-foreground);
      cursor: pointer;
      font-size: 11px;
    }
    .link-btn:hover { text-decoration: underline; }
    .banner {
      padding: 8px 10px;
      font-size: 12px;
      border-bottom: 1px solid var(--vscode-panel-border);
    }
    .banner-warn {
      background: var(--vscode-inputValidation-warningBackground);
      border-color: var(--vscode-inputValidation-warningBorder);
      color: var(--vscode-foreground);
    }
    .banner-err {
      background: var(--vscode-inputValidation-errorBackground);
      border-color: var(--vscode-inputValidation-errorBorder);
      color: var(--vscode-errorForeground);
    }
    .messages {
      flex: 1;
      overflow-y: auto;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .empty-card {
      margin: auto 0;
      padding: 14px;
      border: 1px dashed var(--vscode-panel-border);
      border-radius: 6px;
      text-align: center;
      display: flex;
      flex-direction: column;
      gap: 8px;
      align-items: center;
    }
    .empty-card p {
      margin: 0;
      color: var(--vscode-descriptionForeground);
      line-height: 1.4;
    }
    .msg {
      border: 1px solid var(--vscode-panel-border);
      border-radius: 6px;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .msg-user {
      background: var(--vscode-editor-background);
    }
    .msg-assistant {
      background: var(--vscode-sideBarSectionHeader-background);
    }
    .msg-meta {
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 4px;
    }
    .msg-stats {
      color: var(--vscode-textLink-foreground);
      font-size: 10.5px;
    }
    .msg-body {
      line-height: 1.45;
      word-break: break-word;
    }
    .msg-text {
      white-space: pre-wrap;
    }
    .code-block {
      margin: 6px 0;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 4px;
      overflow: hidden;
      background: var(--vscode-editor-background);
    }
    .code-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 3px 8px;
      background: var(--vscode-editorGroupHeader-tabsBackground);
      border-bottom: 1px solid var(--vscode-panel-border);
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
    }
    .code-actions {
      display: flex;
      gap: 4px;
    }
    .code-actions button {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
      border: none;
      border-radius: 2px;
      padding: 2px 6px;
      font-size: 10.5px;
      cursor: pointer;
    }
    .code-actions button:hover {
      background: var(--vscode-button-secondaryHoverBackground);
    }
    .code-block pre {
      margin: 0;
      padding: 8px;
      overflow-x: auto;
      font-family: var(--vscode-editor-font-family);
      font-size: 12px;
    }
    .composer {
      border-top: 1px solid var(--vscode-panel-border);
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 7px;
      background: var(--vscode-sideBar-background);
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .chip {
      border: 1px solid var(--vscode-panel-border);
      background: var(--vscode-editor-background);
      color: var(--vscode-descriptionForeground);
      border-radius: 12px;
      padding: 2px 8px;
      font-size: 11px;
      cursor: pointer;
    }
    .chip.active {
      border-color: var(--vscode-focusBorder);
      color: var(--vscode-foreground);
      background: var(--vscode-badge-background);
    }
    .input-row {
      display: flex;
      gap: 6px;
      align-items: flex-end;
    }
    textarea {
      flex: 1;
      resize: none;
      min-height: 54px;
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border);
      border-radius: 4px;
      padding: 6px 8px;
    }
    textarea:focus {
      outline: 1px solid var(--vscode-focusBorder);
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="header-row">
      <select id="providerPicker" aria-label="AI Provider" style="max-width:105px;">
        <option value="groq">Groq</option>
        <option value="openrouter">OpenRouter</option>
        <option value="custom">Custom</option>
      </select>
      <select id="modelPicker" aria-label="Groq Model">
        <option value="auto">Auto (quota-aware)</option>
      </select>
      <button id="refreshModelsBtn" class="btn btn-secondary" title="Refresh Models">↻</button>
      <button id="setKeyBtn" class="btn btn-secondary" title="Configure API Key">Key</button>
      <button id="openAgentsBtn" class="btn btn-secondary" title="Open Ember Agents">Agents</button>
      <button id="openSettingsBtn" class="btn btn-secondary" title="Open Dedicated AI Settings">⚙</button>
    </div>
    <div class="quota-line">
      <span id="quotaText">Quota: --</span>
      <span>
        <button id="clearChatBtn" class="link-btn">Clear</button>
        ·
        <button id="localResetBtn" class="link-btn" title="Resets local IDE counter only">Local Reset</button>
      </span>
    </div>
  </div>

  <div id="quotaBanner" class="banner banner-warn" style="display:none;">
    Free Groq quota reached — editor still works.
  </div>
  <div id="errorBanner" class="banner banner-err" style="display:none;"></div>

  <div id="messages" class="messages"></div>

  <div class="composer">
    <div class="chips">
      <button id="chipFile" class="chip active" type="button">Active File</button>
      <button id="chipSelection" class="chip active" type="button">Selection</button>
      <button id="chipDiagnostics" class="chip" type="button">Diagnostics</button>
    </div>
    <div class="input-row">
      <textarea id="promptInput" placeholder="Ask Groq about your code... (Enter to send, Shift+Enter for newline)"></textarea>
      <button id="sendBtn" class="btn" type="button">Send</button>
      <button id="stopBtn" class="btn btn-secondary" type="button" style="display:none;">Stop</button>
    </div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const state = {
      hasKey: false,
      models: [],
      selectedModel: 'auto',
      selectedProvider: 'groq',
      quota: null,
      messages: [],
      sending: false,
      error: null,
      contextPreview: null,
      context: { activeFile: true, selection: true, diagnostics: false }
    };

    const el = {
      providerPicker: document.getElementById('providerPicker'),
      modelPicker: document.getElementById('modelPicker'),
      refreshModelsBtn: document.getElementById('refreshModelsBtn'),
      setKeyBtn: document.getElementById('setKeyBtn'),
      openAgentsBtn: document.getElementById('openAgentsBtn'),
      openSettingsBtn: document.getElementById('openSettingsBtn'),
      quotaText: document.getElementById('quotaText'),
      clearChatBtn: document.getElementById('clearChatBtn'),
      localResetBtn: document.getElementById('localResetBtn'),
      quotaBanner: document.getElementById('quotaBanner'),
      errorBanner: document.getElementById('errorBanner'),
      messages: document.getElementById('messages'),
      chipFile: document.getElementById('chipFile'),
      chipSelection: document.getElementById('chipSelection'),
      chipDiagnostics: document.getElementById('chipDiagnostics'),
      promptInput: document.getElementById('promptInput'),
      sendBtn: document.getElementById('sendBtn'),
      stopBtn: document.getElementById('stopBtn'),
    };

    function parseSegments(content) {
      const segments = [];
      const regex = /\`\`\`([a-zA-Z0-9_+-]*)[ \\t]*\\r?\\n([\\s\\S]*?)\`\`\`/g;
      let lastIndex = 0;
      let match;
      while ((match = regex.exec(content)) !== null) {
        if (match.index > lastIndex) {
          segments.push({ type: 'text', text: content.slice(lastIndex, match.index) });
        }
        segments.push({ type: 'code', lang: match[1] || 'code', code: match[2].replace(/\\r?\\n$/, '') });
        lastIndex = regex.lastIndex;
      }
      if (lastIndex < content.length) {
        segments.push({ type: 'text', text: content.slice(lastIndex) });
      }
      return segments;
    }

    function renderMessages() {
      el.messages.innerHTML = '';
      if (!state.hasKey) {
        const card = document.createElement('div');
        card.className = 'empty-card';
        const h = document.createElement('strong');
        h.textContent = 'Connect Free Groq API Key';
        const p = document.createElement('p');
        p.textContent = 'Your key is stored securely in VS Code SecretStorage and never written to settings or logs.';
        const btn = document.createElement('button');
        btn.className = 'btn';
        btn.textContent = 'Set Groq API Key';
        btn.onclick = () => vscode.postMessage({ type: 'setKey' });
        card.append(h, p, btn);
        el.messages.appendChild(card);
        return;
      }

      if (state.messages.length === 0 && !state.sending) {
        const p = document.createElement('p');
        p.style.color = 'var(--vscode-descriptionForeground)';
        p.textContent = 'Ask Ember AI to explain code, find bugs, or write snippets.';
        el.messages.appendChild(p);
        return;
      }

      for (const msg of state.messages) {
        const box = document.createElement('div');
        box.className = 'msg ' + (msg.role === 'user' ? 'msg-user' : 'msg-assistant');

        const meta = document.createElement('div');
        meta.className = 'msg-meta';
        const who = document.createElement('strong');
        who.textContent = msg.role === 'user' ? 'You' : 'Ember AI';
        meta.appendChild(who);

        if (msg.role === 'assistant' && msg.model) {
          const stats = document.createElement('span');
          stats.className = 'msg-stats';
          const parts = [msg.model];
          if (typeof msg.latencyMs === 'number') parts.push(msg.latencyMs + 'ms');
          if (typeof msg.tokensUsed === 'number') parts.push(msg.tokensUsed + ' tok');
          stats.textContent = parts.join(' · ');
          meta.appendChild(stats);
        }

        const body = document.createElement('div');
        body.className = 'msg-body';

        if (msg.role === 'user') {
          const t = document.createElement('div');
          t.className = 'msg-text';
          t.textContent = msg.content;
          body.appendChild(t);
        } else {
          for (const seg of parseSegments(msg.content)) {
            if (seg.type === 'text') {
              const t = document.createElement('div');
              t.className = 'msg-text';
              t.textContent = seg.text;
              body.appendChild(t);
            } else {
              const block = document.createElement('div');
              block.className = 'code-block';

              const hdr = document.createElement('div');
              hdr.className = 'code-header';
              const langSpan = document.createElement('span');
              langSpan.textContent = seg.lang;
              const actions = document.createElement('div');
              actions.className = 'code-actions';

              const copyBtn = document.createElement('button');
              copyBtn.type = 'button';
              copyBtn.textContent = 'Copy';
              copyBtn.onclick = () => vscode.postMessage({ type: 'copyCode', code: seg.code });

              const insertBtn = document.createElement('button');
              insertBtn.type = 'button';
              insertBtn.textContent = 'Insert at cursor';
              insertBtn.onclick = () => vscode.postMessage({ type: 'insertCode', code: seg.code });

              actions.append(copyBtn, insertBtn);
              hdr.append(langSpan, actions);

              const pre = document.createElement('pre');
              const codeEl = document.createElement('code');
              codeEl.textContent = seg.code;
              pre.appendChild(codeEl);

              block.append(hdr, pre);
              body.appendChild(block);
            }
          }
        }

        box.append(meta, body);
        el.messages.appendChild(box);
      }

      if (state.sending) {
        const thinking = document.createElement('div');
        thinking.className = 'msg msg-assistant';
        thinking.textContent = 'Thinking...';
        el.messages.appendChild(thinking);
      }
      el.messages.scrollTop = el.messages.scrollHeight;
    }

    function render() {
      el.providerPicker.value = state.selectedProvider || 'groq';
      const currentVal = state.selectedModel || 'auto';
      el.modelPicker.innerHTML = '';
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = 'Auto (quota-aware)';
      el.modelPicker.appendChild(autoOpt);
      for (const m of state.models) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.id;
        el.modelPicker.appendChild(opt);
      }
      el.modelPicker.value = Array.from(el.modelPicker.options).some(o => o.value === currentVal) ? currentVal : 'auto';
      el.modelPicker.disabled = !state.hasKey;
      el.refreshModelsBtn.disabled = !state.hasKey || state.sending;

      if (state.quota) {
        const chatUsed = state.quota.features.chat || 0;
        const chatCap = state.quota.featureCaps.chat || 1800;
        el.quotaText.textContent = 'Quota: ' + state.quota.remainingDaily + '/' + state.quota.globalBudget + ' left (Chat ' + chatUsed + '/' + chatCap + ')';
      }

      const quotaExhausted = Boolean(state.quota && (state.quota.remainingDaily <= 0 || state.quota.features.chat >= state.quota.featureCaps.chat));
      el.quotaBanner.style.display = quotaExhausted ? 'block' : 'none';

      if (state.error) {
        el.errorBanner.textContent = state.error;
        el.errorBanner.style.display = 'block';
      } else {
        el.errorBanner.style.display = 'none';
      }

      const cp = state.contextPreview;
      el.chipFile.textContent = cp && cp.activeFileName ? 'File: ' + cp.activeFileName : 'Active File';
      el.chipSelection.textContent = cp && cp.hasSelection ? 'Selection (' + cp.selectionLines + 'L)' : 'Selection';
      el.chipDiagnostics.textContent = cp && cp.diagnosticsCount > 0 ? 'Diagnostics (' + cp.diagnosticsCount + ')' : 'Diagnostics';

      el.chipFile.classList.toggle('active', state.context.activeFile);
      el.chipSelection.classList.toggle('active', state.context.selection);
      el.chipDiagnostics.classList.toggle('active', state.context.diagnostics);

      el.promptInput.disabled = !state.hasKey || quotaExhausted || state.sending;
      el.sendBtn.style.display = state.sending ? 'none' : 'inline-block';
      el.sendBtn.disabled = !state.hasKey || quotaExhausted;
      el.stopBtn.style.display = state.sending ? 'inline-block' : 'none';

      renderMessages();
    }

    function sendPrompt() {
      const text = el.promptInput.value.trim();
      if (!text || state.sending || (!state.hasKey && !text.startsWith('/'))) return;
      el.promptInput.value = '';
      vscode.postMessage({ type: 'send', text, context: state.context });
    }

    el.providerPicker.addEventListener('change', () => {
      vscode.postMessage({ type: 'selectProvider', provider: el.providerPicker.value });
    });
    el.modelPicker.addEventListener('change', () => {
      vscode.postMessage({ type: 'selectModel', model: el.modelPicker.value });
    });
    el.refreshModelsBtn.addEventListener('click', () => vscode.postMessage({ type: 'refreshModels' }));
    el.setKeyBtn.addEventListener('click', () => vscode.postMessage({ type: 'setKey' }));
    el.openAgentsBtn.addEventListener('click', () => vscode.postMessage({ type: 'openAgents' }));
    el.openSettingsBtn.addEventListener('click', () => vscode.postMessage({ type: 'openSettings' }));
    el.clearChatBtn.addEventListener('click', () => vscode.postMessage({ type: 'clearChat' }));
    el.localResetBtn.addEventListener('click', () => vscode.postMessage({ type: 'resetLocalQuota' }));
    el.sendBtn.addEventListener('click', sendPrompt);
    el.stopBtn.addEventListener('click', () => vscode.postMessage({ type: 'stop' }));

    el.chipFile.addEventListener('click', () => { state.context.activeFile = !state.context.activeFile; render(); });
    el.chipSelection.addEventListener('click', () => { state.context.selection = !state.context.selection; render(); });
    el.chipDiagnostics.addEventListener('click', () => { state.context.diagnostics = !state.context.diagnostics; render(); });

    el.promptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendPrompt();
      }
    });

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg && msg.type === 'state') {
        state.hasKey = msg.hasKey;
        state.models = msg.models || [];
        state.selectedModel = msg.selectedModel || 'auto';
        state.selectedProvider = msg.selectedProvider || 'groq';
        state.quota = msg.quota;
        state.messages = msg.messages || [];
        state.sending = Boolean(msg.sending);
        state.error = msg.error || null;
        state.contextPreview = msg.contextPreview || null;
        render();
      }
    });

    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
	}
}
