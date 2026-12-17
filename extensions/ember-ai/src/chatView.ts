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
import { EMBER_BASE_CSS, EMBER_FLAME_SVG } from './views/uiTheme';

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

type StudioMode = 'agent' | 'plan' | 'ask';

type WebviewInboundMessage =
	| { type: 'ready' }
	| { type: 'setKey' }
	| { type: 'clearKey' }
	| { type: 'refreshModels' }
	| { type: 'openSettings' }
	| { type: 'openAgents' }
	| { type: 'openSkills' }
	| { type: 'openArtifacts' }
	| { type: 'openSecurity' }
	| { type: 'selectProvider'; provider: ProviderId }
	| { type: 'selectModel'; model: string }
	| { type: 'setStudioMode'; mode: StudioMode }
	| { type: 'send'; text: string; context: ContextFlags; mode?: StudioMode }
	| { type: 'stop' }
	| { type: 'clearChat' }
	| { type: 'resetLocalQuota' }
	| { type: 'copyCode'; code: string }
	| { type: 'insertCode'; code: string }
	| { type: 'approveRun'; runId: string; approved: boolean }
	| { type: 'pauseRun'; runId: string }
	| { type: 'resumeRun'; runId: string }
	| { type: 'stopRun'; runId: string }
	| { type: 'retryRun'; runId: string }
	| { type: 'rollbackRun'; runId: string }
	| { type: 'openArtifact'; filePath: string };

export class EmberChatViewProvider implements vscode.WebviewViewProvider {
	private view: vscode.WebviewView | undefined;
	private messages: UiChatMessage[] = [];
	private models: GroqModel[] = [];
	private activeRequestCts: vscode.CancellationTokenSource | undefined;
	private sending = false;
	private lastError: string | null = null;
	private studioMode: StudioMode = 'agent';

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

	async askWithPrompt(promptText: string): Promise<void> {
		this.studioMode = 'ask';
		await this.handleSend(promptText, { activeFile: true, selection: true, diagnostics: true }, 'ask');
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
			studioMode: this.studioMode,
			agentRuns: this.agentManager.listRuns().slice(0, 3),
			agentCaps: this.agentManager.getCaps(),
			workspaceOpen: Boolean(this.agentManager.getWorkspaceRoot()),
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
					this.lastError = err instanceof Error ? err.message : 'Failed to load models from provider.';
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
			case 'openSkills': {
				await vscode.commands.executeCommand('ember-ai.openSkills');
				break;
			}
			case 'openArtifacts': {
				await vscode.commands.executeCommand('ember-ai.openArtifacts');
				break;
			}
			case 'openSecurity': {
				await vscode.commands.executeCommand('ember-ai.openSecurity');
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
			case 'setStudioMode': {
				this.studioMode = msg.mode;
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
			case 'approveRun': {
				this.agentManager.resolveApproval(msg.runId, msg.approved);
				await this.syncState();
				break;
			}
			case 'pauseRun': {
				this.agentManager.pauseRun(msg.runId);
				await this.syncState();
				break;
			}
			case 'resumeRun': {
				this.agentManager.resumeRun(msg.runId);
				await this.syncState();
				break;
			}
			case 'stopRun': {
				this.agentManager.stopRun(msg.runId);
				await this.syncState();
				break;
			}
			case 'retryRun': {
				await this.agentManager.retryRun(msg.runId);
				await this.syncState();
				break;
			}
			case 'rollbackRun': {
				try {
					const res = await this.agentManager.rollbackRun(msg.runId);
					vscode.window.showInformationMessage(
						`Rolled back ${msg.runId}: restored ${res.restoredFiles.length} file(s), removed ${res.removedFiles.length} file(s).`
					);
				} catch (err) {
					this.lastError = err instanceof Error ? err.message : String(err);
				}
				await this.syncState();
				break;
			}
			case 'openArtifact': {
				try {
					const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(msg.filePath));
					await vscode.window.showTextDocument(doc);
				} catch (err) {
					vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
				}
				break;
			}
			case 'send': {
				await this.handleSend(msg.text, msg.context, msg.mode);
				break;
			}
		}
	}

	private async handleSlashCommand(trimmed: string, contextFlags: ContextFlags): Promise<boolean> {
		const parsed = parseSlashCommand(trimmed);
		if (!parsed) {
			return false;
		}
		const pushReply = async (text: string, modelLabel = 'ember-agent') => {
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
					await pushReply(`Started **Plan** run \`${run.id}\`. Live step progress, subtasks, and artifacts appear in the Agent Run Deck above.`);
					return true;
				}
				case 'goal': {
					const goal = parsed.arg || 'Complete requested task in current workspace.';
					const run = await this.agentManager.createAndStartRun({ title: `Goal: ${goal.slice(0, 36)}`, goal, mode: 'goal' });
					await pushReply(`Started **Agent Goal** run \`${run.id}\`. Diff previews and command approvals will surface directly above.`);
					return true;
				}
				case 'review': {
					const target = parsed.arg || vscode.window.activeTextEditor?.document.uri.fsPath || 'current workspace';
					const run = await this.agentManager.createAndStartRun({
						title: `Review: ${path.basename(target)}`,
						goal: `Review ${target} for bugs, edge cases, and security issues without modifying files.`,
						mode: 'review',
					});
					await pushReply(`Started read-only **Reviewer** run \`${run.id}\` for \`${target}\`.`);
					return true;
				}
				case 'verify': {
					const run = await this.agentManager.createAndStartRun({
						title: 'Verify & Security Audit',
						goal: parsed.arg || 'Run security checks and produce security-report.md',
						mode: 'verify',
					});
					await pushReply(`Started **Verify & Security Audit** run \`${run.id}\`.`);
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
					await pushReply(`Started skill run \`${run.id}\` for \`${parsed.arg}\`.`);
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
					await pushReply(`Started \`/browser\` verification run \`${run.id}\` (approval required above).`);
					return true;
				}
				case 'schedule': {
					if (!parsed.arg) {
						await pushReply('Usage: `/schedule <task>` (enable `ember-ai.scheduler.enabled` in AI Settings first).');
						return true;
					}
					const task = this.agentManager.scheduler.schedule(parsed.arg, 15, scheduledGoal => {
						void this.agentManager.createAndStartRun({
							title: `Scheduled: ${scheduledGoal.slice(0, 30)}`,
							goal: scheduledGoal,
							mode: 'plan',
						});
					});
					await pushReply(`Scheduled recurring plan task \`${task.id}\` every 15m while IDE is open.`);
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
					await pushReply(`Created checkpoint \`${cpId}\` under \`.ember/checkpoints/${cpId}/\`.`);
					return true;
				}
				case 'rollback': {
					if (!parsed.arg) {
						await pushReply('Usage: `/rollback <runId>`');
						return true;
					}
					const res = await this.agentManager.rollbackRun(parsed.arg);
					await pushReply(`Rolled back \`${parsed.arg}\`: restored ${res.restoredFiles.length} file(s), removed ${res.removedFiles.length} file(s).`);
					return true;
				}
				case 'grill-me': {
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

	private async handleSend(rawText: string, contextFlags: ContextFlags, modeOverride?: StudioMode): Promise<void> {
		const trimmed = rawText.trim();
		if (!trimmed || this.sending) {
			return;
		}
		if (await this.handleSlashCommand(trimmed, contextFlags)) {
			return;
		}

		const mode = modeOverride ?? this.studioMode;
		this.lastError = null;

		if (mode === 'agent' || mode === 'plan') {
			const contextNote = this.getContextPreview().activeFileName
				? ` (Active file: ${this.getContextPreview().activeFileName})`
				: '';
			try {
				const run = await this.agentManager.createAndStartRun({
					title: `${mode === 'plan' ? 'Plan: ' : ''}${trimmed.slice(0, 38)}`,
					goal: `${trimmed}${contextNote}`,
					mode: mode === 'plan' ? 'plan' : 'goal',
				});
				this.messages = [
					...this.messages,
					{ id: `u-${Date.now()}`, role: 'user', content: trimmed },
					{
						id: `a-${Date.now() + 1}`,
						role: 'assistant',
						content: `Launched **${mode === 'plan' ? 'Plan' : 'Agent'}** run \`${run.id}\`. Watch live steps, tool calls, diff previews, and artifacts in the Agent Run Deck above.`,
						model: `ember-${mode}`,
					},
				];
			} catch (err) {
				this.lastError = err instanceof Error ? err.message : 'Failed to start agent run.';
			}
			await this.onStateChanged();
			await this.syncState();
			return;
		}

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
					content: 'You are Ember AI, the native agentic coding assistant inside Ember IDE. Keep answers crisp, accurate, and use fenced code blocks with language tags.',
				},
			];
			const contextText = this.buildContextSystemMessage(contextFlags);
			if (contextText) {
				apiMessages.push({ role: 'system', content: redactText(contextText).redacted });
			}
			for (const m of this.messages.slice(-12)) {
				apiMessages.push({ role: m.role, content: redactText(m.content).redacted });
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
				this.lastError = err instanceof Error ? err.message : 'AI request failed.';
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
  <title>Ember Agent Studio</title>
  <style nonce="${nonce}">
    ${EMBER_BASE_CSS}
    body {
      height: 100vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .studio-subbar {
      padding: 5px 12px;
      border-bottom: 1px solid var(--ember-border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
      background: color-mix(in srgb, var(--ember-surface) 75%, transparent);
    }
    .link-btn {
      background: none;
      border: none;
      padding: 0;
      color: var(--vscode-textLink-foreground);
      cursor: pointer;
      font-size: 11px;
      font-family: inherit;
    }
    .link-btn:hover { text-decoration: underline; }
    .banner {
      padding: 7px 12px;
      font-size: 11.5px;
      border-bottom: 1px solid var(--ember-border);
    }
    .banner-warn {
      background: var(--ember-warn-soft);
      color: #fde68a;
    }
    .banner-err {
      background: var(--ember-err-soft);
      color: #fca5a5;
    }
    .studio-stream {
      flex: 1;
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .run-deck {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .run-card {
      background: var(--ember-surface);
      border: 1px solid var(--ember-accent-border);
      border-radius: var(--ember-radius);
      padding: 10px 11px;
      display: flex;
      flex-direction: column;
      gap: 7px;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.14);
    }
    .run-card.run-idle {
      border-color: var(--ember-border);
      box-shadow: none;
    }
    .hero-card {
      margin: auto 0;
      padding: 18px 14px;
      border: 1px solid var(--ember-accent-border);
      border-radius: 12px;
      background: radial-gradient(circle at top right, rgba(249, 115, 22, 0.12), transparent 65%), var(--ember-surface);
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 10px;
    }
    .hero-title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      font-weight: 600;
    }
    .starter-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      width: 100%;
    }
    .starter-pill {
      text-align: left;
      padding: 7px 9px;
      border-radius: 8px;
      border: 1px solid var(--ember-border);
      background: color-mix(in srgb, var(--vscode-editor-background) 70%, transparent);
      color: var(--vscode-foreground);
      cursor: pointer;
      font-size: 11px;
      line-height: 1.3;
      transition: border-color 0.14s ease, background 0.14s ease;
    }
    .starter-pill:hover {
      border-color: var(--ember-accent-border);
      background: var(--ember-accent-soft);
    }
    .starter-pill strong {
      display: block;
      font-size: 11.5px;
      margin-bottom: 2px;
    }
    .starter-pill span {
      color: var(--vscode-descriptionForeground);
      font-size: 10.5px;
    }
    .msg {
      border: 1px solid var(--ember-border);
      border-radius: var(--ember-radius);
      padding: 9px 11px;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .msg-user {
      background: color-mix(in srgb, var(--ember-accent-soft) 55%, var(--vscode-editor-background));
      border-color: var(--ember-accent-border);
      align-self: flex-end;
      width: 92%;
    }
    .msg-assistant {
      background: var(--ember-surface);
    }
    .msg-meta {
      font-size: 10.5px;
      color: var(--vscode-descriptionForeground);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }
    .msg-stats {
      color: #fdba74;
      font-size: 10.5px;
    }
    .msg-body { line-height: 1.48; word-break: break-word; }
    .msg-text { white-space: pre-wrap; }
    .code-block {
      margin: 7px 0;
      border: 1px solid var(--ember-border);
      border-radius: 8px;
      overflow: hidden;
      background: var(--vscode-editor-background);
    }
    .code-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 4px 9px;
      background: color-mix(in srgb, var(--vscode-foreground) 5%, transparent);
      border-bottom: 1px solid var(--ember-border);
      font-size: 10.5px;
      color: var(--vscode-descriptionForeground);
    }
    .code-actions { display: flex; gap: 4px; }
    .code-actions button {
      background: color-mix(in srgb, var(--vscode-foreground) 8%, transparent);
      color: var(--vscode-foreground);
      border: 1px solid var(--ember-border);
      border-radius: 4px;
      padding: 2px 7px;
      font-size: 10.5px;
      cursor: pointer;
    }
    .code-actions button:hover {
      background: var(--ember-accent-soft);
      border-color: var(--ember-accent-border);
    }
    .code-block pre {
      margin: 0;
      padding: 9px;
      overflow-x: auto;
      font-family: var(--vscode-editor-font-family);
      font-size: 11.5px;
    }
    .composer-wrap {
      padding: 8px 12px 11px;
      border-top: 1px solid var(--ember-border);
      background: var(--vscode-sideBar-background);
    }
    .composer-box {
      background: var(--vscode-input-background);
      border: 1px solid var(--ember-border-strong);
      border-radius: 12px;
      padding: 8px 9px;
      display: flex;
      flex-direction: column;
      gap: 7px;
      transition: border-color 0.14s ease, box-shadow 0.14s ease;
    }
    .composer-box:focus-within {
      border-color: var(--ember-accent);
      box-shadow: 0 0 0 1px var(--ember-accent-soft);
    }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .chip {
      border: 1px solid var(--ember-border);
      background: color-mix(in srgb, var(--vscode-foreground) 5%, transparent);
      color: var(--vscode-descriptionForeground);
      border-radius: 99px;
      padding: 2px 8px;
      font-size: 10.5px;
      cursor: pointer;
    }
    .chip.active {
      border-color: var(--ember-accent-border);
      color: #fdba74;
      background: var(--ember-accent-soft);
    }
    .composer-box textarea {
      border: none;
      background: transparent;
      padding: 2px 2px;
      min-height: 46px;
      max-height: 150px;
      resize: vertical;
      box-shadow: none;
    }
    .composer-box textarea:focus {
      box-shadow: none;
      border: none;
    }
    .composer-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-wrap: wrap;
      padding-top: 4px;
      border-top: 1px solid var(--ember-border);
    }
    .compact-sel {
      width: auto;
      padding: 3px 6px;
      font-size: 11px;
      border-radius: 6px;
      max-width: 135px;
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
    <div class="ember-brand">
      ${EMBER_FLAME_SVG}
      <span>Ember Studio</span>
      <span id="providerPill" class="ember-badge ember-badge-accent">groq</span>
    </div>
    <div class="ember-nav-pills">
      <button id="openAgentsBtn" class="ember-icon-btn" title="Agent Queue &amp; Runs">Agents</button>
      <button id="openSkillsBtn" class="ember-icon-btn" title="Workspace Skills">Skills</button>
      <button id="openArtifactsBtn" class="ember-icon-btn" title="Artifacts &amp; Rollback">Files</button>
      <button id="openSecurityBtn" class="ember-icon-btn" title="Security Audit">Shield</button>
      <button id="openSettingsBtn" class="ember-icon-btn" title="Dedicated AI Settings">Settings</button>
    </div>
  </div>

  <div class="studio-subbar">
    <span id="quotaText">Quota: --</span>
    <span class="ember-row-tight">
      <button id="clearChatBtn" class="link-btn">Clear</button>
      <span>·</span>
      <button id="localResetBtn" class="link-btn" title="Resets local IDE counter only">Reset Quota</button>
    </span>
  </div>

  <div id="quotaBanner" class="banner banner-warn" style="display:none;">
    Daily request budget reached — editor, terminal, and git continue working normally.
  </div>
  <div id="errorBanner" class="banner banner-err" style="display:none;"></div>

  <div id="stream" class="studio-stream">
    <div id="runDeck" class="run-deck"></div>
    <div id="messages"></div>
  </div>

  <div class="composer-wrap">
    <div class="composer-box">
      <div class="ember-row">
        <div class="chips">
          <button id="chipFile" class="chip active" type="button">Active File</button>
          <button id="chipSelection" class="chip active" type="button">Selection</button>
          <button id="chipDiagnostics" class="chip" type="button">Diagnostics</button>
        </div>
        <div class="ember-segmented" role="group" aria-label="Execution Mode">
          <button id="modeAgent" type="button" data-mode="agent" title="Autonomous multi-step Ember Agent with checkpoints &amp; diff approval">Agent</button>
          <button id="modePlan" type="button" data-mode="plan" title="Read-only plan producing plan.md &amp; tasks.md">Plan</button>
          <button id="modeAsk" type="button" data-mode="ask" title="Direct single-turn or conversational Q&amp;A">Ask</button>
        </div>
      </div>

      <textarea id="promptInput" placeholder="Describe a goal for Ember Agent, /plan, /review, or ask about your code..."></textarea>

      <div class="composer-footer">
        <div class="ember-row-tight">
          <select id="providerPicker" class="compact-sel" aria-label="AI Provider">
            <option value="groq">Groq</option>
            <option value="openrouter">OpenRouter</option>
            <option value="custom">Custom</option>
          </select>
          <select id="modelPicker" class="compact-sel" aria-label="Model">
            <option value="auto">Auto (quota)</option>
          </select>
          <button id="refreshModelsBtn" class="ember-icon-btn" title="Refresh Models">↻</button>
          <button id="setKeyBtn" class="ember-icon-btn" title="Set API Key">Key</button>
        </div>
        <div class="ember-row-tight">
          <button id="sendBtn" class="ember-btn" type="button">Run</button>
          <button id="stopBtn" class="ember-btn ember-btn-sec" type="button" style="display:none;">Stop</button>
        </div>
      </div>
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
      agentRuns: [],
      agentCaps: null,
      workspaceOpen: true,
      sending: false,
      error: null,
      studioMode: 'agent',
      contextPreview: null,
      context: { activeFile: true, selection: true, diagnostics: false }
    };

    const el = {
      providerPill: document.getElementById('providerPill'),
      providerPicker: document.getElementById('providerPicker'),
      modelPicker: document.getElementById('modelPicker'),
      refreshModelsBtn: document.getElementById('refreshModelsBtn'),
      setKeyBtn: document.getElementById('setKeyBtn'),
      openAgentsBtn: document.getElementById('openAgentsBtn'),
      openSkillsBtn: document.getElementById('openSkillsBtn'),
      openArtifactsBtn: document.getElementById('openArtifactsBtn'),
      openSecurityBtn: document.getElementById('openSecurityBtn'),
      openSettingsBtn: document.getElementById('openSettingsBtn'),
      quotaText: document.getElementById('quotaText'),
      clearChatBtn: document.getElementById('clearChatBtn'),
      localResetBtn: document.getElementById('localResetBtn'),
      quotaBanner: document.getElementById('quotaBanner'),
      errorBanner: document.getElementById('errorBanner'),
      stream: document.getElementById('stream'),
      runDeck: document.getElementById('runDeck'),
      messages: document.getElementById('messages'),
      chipFile: document.getElementById('chipFile'),
      chipSelection: document.getElementById('chipSelection'),
      chipDiagnostics: document.getElementById('chipDiagnostics'),
      modeAgent: document.getElementById('modeAgent'),
      modePlan: document.getElementById('modePlan'),
      modeAsk: document.getElementById('modeAsk'),
      promptInput: document.getElementById('promptInput'),
      sendBtn: document.getElementById('sendBtn'),
      stopBtn: document.getElementById('stopBtn'),
    };

    function renderDiffElement(diffText) {
      const box = document.createElement('div');
      box.className = 'ember-diff';
      const lines = (diffText || '').split(/\\r?\\n/).slice(0, 120);
      for (const line of lines) {
        const span = document.createElement('span');
        span.textContent = line || ' ';
        if (line.startsWith('+') && !line.startsWith('+++')) span.className = 'ember-diff-add';
        else if (line.startsWith('-') && !line.startsWith('---')) span.className = 'ember-diff-del';
        else if (line.startsWith('@@')) span.className = 'ember-diff-hunk';
        box.appendChild(span);
      }
      return box;
    }

    function renderRunDeck() {
      el.runDeck.innerHTML = '';
      if (!state.agentRuns || state.agentRuns.length === 0) {
        return;
      }
      for (const r of state.agentRuns) {
        const isActive = r.status === 'running' || r.status === 'waiting_approval' || r.status === 'queued';
        const card = document.createElement('div');
        card.className = 'run-card ' + (isActive ? '' : 'run-idle');

        const top = document.createElement('div');
        top.className = 'ember-row';

        const leftTitle = document.createElement('div');
        leftTitle.className = 'ember-row-tight';
        if (r.status === 'running') {
          const pulse = document.createElement('span');
          pulse.className = 'ember-pulse';
          leftTitle.appendChild(pulse);
        }
        const titleEl = document.createElement('strong');
        titleEl.textContent = r.title;
        leftTitle.appendChild(titleEl);

        const badge = document.createElement('span');
        badge.className = 'ember-badge status-' + r.status;
        badge.textContent = r.status.replace('_', ' ');
        top.append(leftTitle, badge);
        card.appendChild(top);

        const maxSteps = (state.agentCaps && state.agentCaps.maxStepsPerRun) || 20;
        const maxReqs = (state.agentCaps && state.agentCaps.maxRequestsPerRun) || 10;
        const pct = Math.min(100, Math.round(((r.stepsUsed || 0) / Math.max(1, maxSteps)) * 100));
        const prog = document.createElement('div');
        prog.className = 'ember-progress';
        const bar = document.createElement('div');
        bar.className = 'ember-progress-bar';
        bar.style.width = pct + '%';
        prog.appendChild(bar);
        card.appendChild(prog);

        const meta = document.createElement('div');
        meta.className = 'ember-meta';
        meta.textContent = r.mode + ' · ' + (r.currentStep || 'running') + ' · step ' + r.stepsUsed + '/' + maxSteps + ' · req ' + r.requestsUsed + '/' + maxReqs + ' · ' + r.tokensUsed + ' tok';
        card.appendChild(meta);

        if (r.pendingApproval) {
          const apprBox = document.createElement('div');
          apprBox.className = 'ember-card ember-card-accent';
          const apprTitle = document.createElement('strong');
          apprTitle.textContent = 'Approval Needed: ' + r.pendingApproval.title;
          const apprDesc = document.createElement('div');
          apprDesc.className = 'ember-meta';
          apprDesc.textContent = r.pendingApproval.detail || '';
          apprBox.append(apprTitle, apprDesc);
          if (r.pendingApproval.diffPreview) {
            apprBox.appendChild(renderDiffElement(r.pendingApproval.diffPreview));
          }
          if (r.pendingApproval.command) {
            const cmd = document.createElement('div');
            cmd.className = 'ember-diff';
            cmd.textContent = '$ ' + r.pendingApproval.command;
            apprBox.appendChild(cmd);
          }
          const apprBtns = document.createElement('div');
          apprBtns.className = 'ember-row-tight';
          const okBtn = document.createElement('button');
          okBtn.className = 'ember-btn ember-btn-ok ember-btn-sm';
          okBtn.textContent = 'Accept & Apply';
          okBtn.addEventListener('click', () => vscode.postMessage({ type: 'approveRun', runId: r.id, approved: true }));
          const noBtn = document.createElement('button');
          noBtn.className = 'ember-btn ember-btn-danger ember-btn-sm';
          noBtn.textContent = 'Reject';
          noBtn.addEventListener('click', () => vscode.postMessage({ type: 'approveRun', runId: r.id, approved: false }));
          apprBtns.append(okBtn, noBtn);
          apprBox.appendChild(apprBtns);
          card.appendChild(apprBox);
        }

        const ctrlRow = document.createElement('div');
        ctrlRow.className = 'ember-row';

        const btns = document.createElement('div');
        btns.className = 'ember-row-tight';
        if (r.status === 'running') {
          const b = document.createElement('button');
          b.className = 'ember-btn ember-btn-sec ember-btn-sm';
          b.textContent = 'Pause';
          b.addEventListener('click', () => vscode.postMessage({ type: 'pauseRun', runId: r.id }));
          btns.appendChild(b);
        }
        if (r.status === 'paused') {
          const b = document.createElement('button');
          b.className = 'ember-btn ember-btn-sm';
          b.textContent = 'Resume';
          b.addEventListener('click', () => vscode.postMessage({ type: 'resumeRun', runId: r.id }));
          btns.appendChild(b);
        }
        if (isActive || r.status === 'paused') {
          const b = document.createElement('button');
          b.className = 'ember-btn ember-btn-danger ember-btn-sm';
          b.textContent = 'Stop';
          b.addEventListener('click', () => vscode.postMessage({ type: 'stopRun', runId: r.id }));
          btns.appendChild(b);
        } else {
          const rBtn = document.createElement('button');
          rBtn.className = 'ember-btn ember-btn-sec ember-btn-sm';
          rBtn.textContent = 'Retry';
          rBtn.addEventListener('click', () => vscode.postMessage({ type: 'retryRun', runId: r.id }));
          btns.appendChild(rBtn);
          if (r.checkpointCreated) {
            const rbBtn = document.createElement('button');
            rbBtn.className = 'ember-btn ember-btn-danger ember-btn-sm';
            rbBtn.textContent = 'Rollback';
            rbBtn.addEventListener('click', () => vscode.postMessage({ type: 'rollbackRun', runId: r.id }));
            btns.appendChild(rbBtn);
          }
        }

        const artChips = document.createElement('div');
        artChips.className = 'ember-row-tight';
        for (const a of (r.artifacts || []).slice(0, 4)) {
          const name = (a && a.name) || (typeof a === 'string' ? a.split(/[\\\\/]/).pop() : 'artifact');
          const filePath = (a && a.path) || a;
          const chip = document.createElement('button');
          chip.className = 'artifact-chip';
          chip.textContent = name;
          chip.addEventListener('click', () => vscode.postMessage({ type: 'openArtifact', filePath }));
          artChips.appendChild(chip);
        }

        ctrlRow.append(btns, artChips);
        card.appendChild(ctrlRow);
        el.runDeck.appendChild(card);
      }
    }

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

    function triggerStarter(mode, text) {
      state.studioMode = mode;
      vscode.postMessage({ type: 'setStudioMode', mode });
      vscode.postMessage({ type: 'send', text, context: state.context, mode });
    }

    function renderMessages() {
      el.messages.innerHTML = '';
      if (!state.hasKey) {
        const card = document.createElement('div');
        card.className = 'hero-card';
        const title = document.createElement('div');
        title.className = 'hero-title';
        title.textContent = 'Connect Your AI Provider';
        const desc = document.createElement('div');
        desc.className = 'ember-meta';
        desc.textContent = 'Add a Groq, OpenRouter, or Custom OpenAI-compatible API key in SecretStorage to unlock Agent Studio, autonomous coding runs, and inline completions.';
        const row = document.createElement('div');
        row.className = 'ember-row-tight';
        const keyBtn = document.createElement('button');
        keyBtn.className = 'ember-btn';
        keyBtn.textContent = 'Set API Key';
        keyBtn.addEventListener('click', () => vscode.postMessage({ type: 'setKey' }));
        const cfgBtn = document.createElement('button');
        cfgBtn.className = 'ember-btn ember-btn-sec';
        cfgBtn.textContent = 'Open AI Settings';
        cfgBtn.addEventListener('click', () => vscode.postMessage({ type: 'openSettings' }));
        row.append(keyBtn, cfgBtn);
        card.append(title, desc, row);
        el.messages.appendChild(card);
        return;
      }

      if (state.messages.length === 0 && !state.sending && (!state.agentRuns || state.agentRuns.length === 0)) {
        const card = document.createElement('div');
        card.className = 'hero-card';
        const title = document.createElement('div');
        title.className = 'hero-title';
        title.textContent = 'Ember Agent Studio';
        const desc = document.createElement('div');
        desc.className = 'ember-meta';
        desc.textContent = 'Plan architecture, execute multi-step edits with checkpoint rollback & diff approvals, or ask grounded questions about your workspace.';

        const grid = document.createElement('div');
        grid.className = 'starter-grid';
        const starters = [
          { title: 'Plan Feature', sub: 'Read-only plan.md & tasks.md', mode: 'plan', prompt: 'Inspect the current workspace and produce an implementation plan.' },
          { title: 'Explain File', sub: 'Summarize flow & edge cases', mode: 'ask', prompt: 'Explain the active file cleanly and highlight any subtle bugs or risks.' },
          { title: 'Review Code', sub: 'Read-only reviewer agent', mode: 'ask', prompt: '/review' },
          { title: 'Security Check', sub: 'Audit rules, caps & policy', mode: 'ask', prompt: '/verify' },
        ];
        for (const s of starters) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'starter-pill';
          const st = document.createElement('strong');
          st.textContent = s.title;
          const sp = document.createElement('span');
          sp.textContent = s.sub;
          b.append(st, sp);
          b.addEventListener('click', () => triggerStarter(s.mode, s.prompt));
          grid.appendChild(b);
        }
        card.append(title, desc, grid);
        el.messages.appendChild(card);
        return;
      }

      for (const msg of state.messages) {
        const box = document.createElement('div');
        box.className = 'msg ' + (msg.role === 'user' ? 'msg-user' : 'msg-assistant');

        const meta = document.createElement('div');
        meta.className = 'msg-meta';
        const who = document.createElement('strong');
        who.textContent = msg.role === 'user' ? 'You' : 'Ember Agent';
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
              copyBtn.addEventListener('click', () => vscode.postMessage({ type: 'copyCode', code: seg.code }));

              const insertBtn = document.createElement('button');
              insertBtn.type = 'button';
              insertBtn.textContent = 'Insert';
              insertBtn.addEventListener('click', () => vscode.postMessage({ type: 'insertCode', code: seg.code }));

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
        thinking.className = 'msg msg-assistant ember-row-tight';
        const p = document.createElement('span');
        p.className = 'ember-pulse';
        const t = document.createElement('span');
        t.className = 'ember-meta';
        t.textContent = 'Ember Agent is reasoning...';
        thinking.append(p, t);
        el.messages.appendChild(thinking);
      }
      el.stream.scrollTop = el.stream.scrollHeight;
    }

    function render() {
      el.providerPill.textContent = state.selectedProvider || 'groq';
      el.providerPicker.value = state.selectedProvider || 'groq';
      const currentVal = state.selectedModel || 'auto';
      el.modelPicker.innerHTML = '';
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = 'Auto (quota)';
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

      el.modeAgent.classList.toggle('active', state.studioMode === 'agent');
      el.modePlan.classList.toggle('active', state.studioMode === 'plan');
      el.modeAsk.classList.toggle('active', state.studioMode === 'ask');

      el.promptInput.placeholder = state.studioMode === 'agent'
        ? 'Give Ember Agent a goal (edits require diff approval)...'
        : state.studioMode === 'plan'
          ? 'Describe a task to plan (read-only plan.md & tasks.md)...'
          : 'Ask Ember AI or run /goal, /plan, /review, /verify...';
      el.sendBtn.textContent = state.studioMode === 'ask' ? 'Send' : state.studioMode === 'plan' ? 'Plan' : 'Run Agent';

      if (state.quota) {
        const used = state.quota.totalRequests || 0;
        el.quotaText.textContent = 'Budget: ' + state.quota.remainingDaily + '/' + state.quota.globalBudget + ' left · Chat ' + state.quota.features.chat + ' · Agent ' + state.quota.features.agent + ' (used ' + used + ')';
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
      el.sendBtn.style.display = state.sending ? 'none' : 'inline-flex';
      el.sendBtn.disabled = !state.hasKey || quotaExhausted;
      el.stopBtn.style.display = state.sending ? 'inline-flex' : 'none';

      renderRunDeck();
      renderMessages();
    }

    function sendPrompt() {
      const text = el.promptInput.value.trim();
      if (!text || state.sending || (!state.hasKey && !text.startsWith('/'))) return;
      el.promptInput.value = '';
      vscode.postMessage({ type: 'send', text, context: state.context, mode: state.studioMode });
    }

    el.providerPicker.addEventListener('change', () => vscode.postMessage({ type: 'selectProvider', provider: el.providerPicker.value }));
    el.modelPicker.addEventListener('change', () => vscode.postMessage({ type: 'selectModel', model: el.modelPicker.value }));
    el.refreshModelsBtn.addEventListener('click', () => vscode.postMessage({ type: 'refreshModels' }));
    el.setKeyBtn.addEventListener('click', () => vscode.postMessage({ type: 'setKey' }));
    el.openAgentsBtn.addEventListener('click', () => vscode.postMessage({ type: 'openAgents' }));
    el.openSkillsBtn.addEventListener('click', () => vscode.postMessage({ type: 'openSkills' }));
    el.openArtifactsBtn.addEventListener('click', () => vscode.postMessage({ type: 'openArtifacts' }));
    el.openSecurityBtn.addEventListener('click', () => vscode.postMessage({ type: 'openSecurity' }));
    el.openSettingsBtn.addEventListener('click', () => vscode.postMessage({ type: 'openSettings' }));
    el.clearChatBtn.addEventListener('click', () => vscode.postMessage({ type: 'clearChat' }));
    el.localResetBtn.addEventListener('click', () => vscode.postMessage({ type: 'resetLocalQuota' }));
    el.sendBtn.addEventListener('click', sendPrompt);
    el.stopBtn.addEventListener('click', () => vscode.postMessage({ type: 'stop' }));

    for (const btn of [el.modeAgent, el.modePlan, el.modeAsk]) {
      btn.addEventListener('click', () => {
        state.studioMode = btn.dataset.mode;
        vscode.postMessage({ type: 'setStudioMode', mode: state.studioMode });
        render();
      });
    }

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
        state.agentRuns = msg.agentRuns || [];
        state.agentCaps = msg.agentCaps || null;
        state.workspaceOpen = Boolean(msg.workspaceOpen);
        state.sending = Boolean(msg.sending);
        state.error = msg.error || null;
        if (msg.studioMode) state.studioMode = msg.studioMode;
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
