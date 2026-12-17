/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { AgentManager } from './agents/agentManager';
import { TriggerMode } from './agents/agentTypes';
import { EmberInlineCompletionProvider } from './autocomplete';
import { EmberChatViewProvider } from './chatView';
import { GroqGateway } from './groq';
import { QuotaPool } from './quota';
import { AutocompleteState } from './types';
import { EmberAgentsViewProvider } from './views/agentsView';
import { EmberArtifactsViewProvider } from './views/artifactsView';
import { EmberSecurityViewProvider } from './views/securityView';
import { EmberSettingsViewProvider } from './views/settingsView';
import { EmberSkillsViewProvider } from './views/skillsView';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
	const quotaPool = new QuotaPool(context.globalStorageUri);
	const groqGateway = new GroqGateway(context.secrets, quotaPool);
	const agentManager = new AgentManager(groqGateway);
	context.subscriptions.push(agentManager);

	let autocompleteState: AutocompleteState = 'idle';

	const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
	statusBarItem.command = 'ember-ai.openChat';
	context.subscriptions.push(statusBarItem);

	const updateStatusBar = async () => {
		const config = vscode.workspace.getConfiguration('ember-ai');
		const model = config.get<string>('model', 'auto');
		const provider = groqGateway.getActiveProvider();
		const snap = await quotaPool.getSnapshot();
		const hasKey = await groqGateway.hasKey(provider);
		const runs = agentManager.listRuns();
		const caps = agentManager.getCaps();
		const approvalRun = runs.find(r => r.status === 'waiting_approval');
		const activeRun = runs.find(r => r.status === 'running' || r.status === 'queued');

		statusBarItem.backgroundColor = undefined;
		if (approvalRun) {
			statusBarItem.text = `$(bell-dot) Ember Agent: Approval Needed`;
			statusBarItem.tooltip = `${approvalRun.title} is waiting for your diff or command approval. Click to review.`;
			statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
		} else if (activeRun) {
			statusBarItem.text = `$(sync~spin) Ember Agent: Step ${activeRun.stepsUsed}/${caps.maxStepsPerRun} · ${activeRun.title}`;
			statusBarItem.tooltip = `Running ${activeRun.mode} task (${activeRun.requestsUsed}/${caps.maxRequestsPerRun} reqs). Click to view Agent Studio.`;
		} else if (!hasKey) {
			statusBarItem.text = `$(sparkle) Ember AI · Connect Key`;
			statusBarItem.tooltip = `Click to open Ember Agent Studio and configure your ${provider} API key`;
		} else if (snap.remainingDaily <= 0) {
			statusBarItem.text = `$(warning) Ember AI · 0/${snap.globalBudget} left`;
			statusBarItem.tooltip = 'Local daily quota reached — editor remains fully usable';
		} else {
			const acTag = autocompleteState !== 'idle' ? ` · ${autocompleteState}` : '';
			statusBarItem.text = `$(sparkle) Ember · ${provider}/${model} · ${snap.remainingDaily}${acTag}`;
			statusBarItem.tooltip = `Ember Agent Studio | Provider: ${provider} | Model: ${model} | Daily used: ${snap.totalRequests}/${snap.globalBudget} | Autocomplete: ${autocompleteState}`;
		}
		statusBarItem.show();
	};

	const chatProvider = new EmberChatViewProvider(groqGateway, quotaPool, agentManager, updateStatusBar);
	const agentsProvider = new EmberAgentsViewProvider(agentManager);
	const skillsProvider = new EmberSkillsViewProvider(agentManager);
	const artifactsProvider = new EmberArtifactsViewProvider(agentManager);
	const securityProvider = new EmberSecurityViewProvider(agentManager);
	const settingsProvider = new EmberSettingsViewProvider(groqGateway, quotaPool, agentManager, updateStatusBar);

	const refreshAllViews = async () => {
		await Promise.all([
			updateStatusBar(),
			chatProvider.refresh(),
			agentsProvider.refresh(),
			skillsProvider.refresh(),
			artifactsProvider.refresh(),
			securityProvider.refresh(),
			settingsProvider.refresh(),
		]);
	};

	context.subscriptions.push(
		agentManager.onDidChange(() => {
			void chatProvider.refresh();
			void agentsProvider.refresh();
			void artifactsProvider.refresh();
			void skillsProvider.refresh();
			void settingsProvider.refresh();
			void updateStatusBar();
		})
	);

	const inlineProvider = new EmberInlineCompletionProvider(
		groqGateway,
		quotaPool,
		async (nextState: AutocompleteState) => {
			autocompleteState = nextState;
			await updateStatusBar();
			await chatProvider.refresh();
		}
	);
	context.subscriptions.push(inlineProvider);

	await updateStatusBar();

	context.subscriptions.push(
		vscode.languages.registerInlineCompletionItemProvider(
			[{ scheme: 'file' }, { scheme: 'untitled' }],
			inlineProvider
		),
		vscode.window.registerWebviewViewProvider('ember-ai.chatView', chatProvider, {
			webviewOptions: { retainContextWhenHidden: true },
		}),
		vscode.window.registerWebviewViewProvider('ember-ai.agentsView', agentsProvider, {
			webviewOptions: { retainContextWhenHidden: true },
		}),
		vscode.window.registerWebviewViewProvider('ember-ai.skillsView', skillsProvider),
		vscode.window.registerWebviewViewProvider('ember-ai.artifactsView', artifactsProvider),
		vscode.window.registerWebviewViewProvider('ember-ai.securityView', securityProvider),
		vscode.window.registerWebviewViewProvider('ember-ai.settingsView', settingsProvider, {
			webviewOptions: { retainContextWhenHidden: true },
		}),
		vscode.commands.registerCommand('ember-ai.setKey', async () => {
			const provider = groqGateway.getActiveProvider();
			const key = await vscode.window.showInputBox({
				title: `Ember AI: Set ${provider} API Key`,
				prompt: `Paste your ${provider} API key (stored securely in SecretStorage)`,
				password: true,
				ignoreFocusOut: true,
			});
			if (!key || !key.trim()) {
				return false;
			}
			try {
				const models = await vscode.window.withProgress(
					{ location: vscode.ProgressLocation.Notification, title: `Validating ${provider} API key...` },
					() => groqGateway.validateAndSaveKey(key, provider)
				);
				autocompleteState = 'idle';
				await refreshAllViews();
				vscode.window.showInformationMessage(`${provider} API key saved (${models.length} active models loaded).`);
				return true;
			} catch (err) {
				const msg = err instanceof Error ? err.message : `Failed to validate ${provider} API key.`;
				vscode.window.showErrorMessage(msg);
				return false;
			}
		}),
		vscode.commands.registerCommand('ember-ai.clearKey', async () => {
			const provider = groqGateway.getActiveProvider();
			await groqGateway.clearKey(provider);
			autocompleteState = 'idle';
			await refreshAllViews();
			vscode.window.showInformationMessage(`${provider} API key cleared from SecretStorage.`);
		}),
		vscode.commands.registerCommand('ember-ai.openChat', async () => {
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
			await vscode.commands.executeCommand('ember-ai.chatView.focus');
		}),
		vscode.commands.registerCommand('ember-ai.openAgents', async () => {
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
			await vscode.commands.executeCommand('ember-ai.agentsView.focus');
		}),
		vscode.commands.registerCommand('ember-ai.openSkills', async () => {
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
			await vscode.commands.executeCommand('ember-ai.skillsView.focus');
		}),
		vscode.commands.registerCommand('ember-ai.openArtifacts', async () => {
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
			await vscode.commands.executeCommand('ember-ai.artifactsView.focus');
		}),
		vscode.commands.registerCommand('ember-ai.openSecurity', async () => {
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
			await vscode.commands.executeCommand('ember-ai.securityView.focus');
		}),
		vscode.commands.registerCommand('ember-ai.openSettings', async () => {
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
			await vscode.commands.executeCommand('ember-ai.settingsView.focus');
		}),
		vscode.commands.registerCommand('ember-ai.runGoalPrompt', async () => {
			const goal = await vscode.window.showInputBox({
				title: 'Ember Agent: Run Goal',
				prompt: 'Describe what you want Ember Agent to build, fix, or refactor',
				placeHolder: 'e.g. Add input validation and unit tests for src/utils.ts',
				ignoreFocusOut: true,
			});
			if (!goal?.trim()) {
				return;
			}
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
			await vscode.commands.executeCommand('ember-ai.chatView.focus');
			await agentManager.createAndStartRun({
				title: goal.trim().slice(0, 44),
				goal: goal.trim(),
				mode: 'goal',
			});
		}),
		vscode.commands.registerCommand('ember-ai.explainSelection', async () => {
			const editor = vscode.window.activeTextEditor;
			if (!editor || editor.selection.isEmpty) {
				vscode.window.showInformationMessage('Select code in the editor first.');
				return;
			}
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
			await vscode.commands.executeCommand('ember-ai.chatView.focus');
			await chatProvider.askWithPrompt('Explain the selected code clearly, including edge cases and potential issues.');
		}),
		vscode.commands.registerCommand('ember-ai.refactorSelection', async () => {
			const editor = vscode.window.activeTextEditor;
			if (!editor || editor.selection.isEmpty) {
				vscode.window.showInformationMessage('Select code in the editor first.');
				return;
			}
			const instruction = await vscode.window.showInputBox({
				title: 'Ember Agent: Refactor Selection',
				prompt: 'How should Ember Agent refactor the selected code?',
				placeHolder: 'e.g. Extract helper function and simplify error handling',
				ignoreFocusOut: true,
			});
			if (!instruction?.trim()) {
				return;
			}
			const relPath = vscode.workspace.asRelativePath(editor.document.uri, false);
			const selected = editor.document.getText(editor.selection).slice(0, 4000);
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
			await vscode.commands.executeCommand('ember-ai.chatView.focus');
			await agentManager.createAndStartRun({
				title: `Refactor ${relPath}`,
				goal: `Refactor ${relPath} (lines ${editor.selection.start.line + 1}-${editor.selection.end.line + 1}): ${instruction.trim()}\n\nSelected snippet:\n\`\`\`${editor.document.languageId}\n${selected}\n\`\`\``,
				mode: 'goal',
			});
		}),
		vscode.commands.registerCommand('ember-ai.reviewActiveFile', async () => {
			const editor = vscode.window.activeTextEditor;
			if (!editor) {
				vscode.window.showInformationMessage('Open a file to review first.');
				return;
			}
			const relPath = vscode.workspace.asRelativePath(editor.document.uri, false);
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
			await vscode.commands.executeCommand('ember-ai.chatView.focus');
			await agentManager.createAndStartRun({
				title: `Review: ${relPath}`,
				goal: `Review ${relPath} for bugs, security risks, edge cases, and maintainability. Do not modify files.`,
				mode: 'review',
			});
		}),
		vscode.commands.registerCommand('ember-ai.completeAtCursor', async () => {
			await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger');
		}),
		vscode.commands.registerCommand('ember-ai.resetLocalQuota', async () => {
			const confirm = await vscode.window.showWarningMessage(
				'Reset Ember IDE local daily quota counter? This only resets local IDE tracking, not your provider account rate limits.',
				{ modal: true },
				'Local Reset'
			);
			if (confirm !== 'Local Reset') {
				return;
			}
			await quotaPool.resetLocal();
			autocompleteState = 'idle';
			await refreshAllViews();
			vscode.window.showInformationMessage('Local daily quota counter reset.');
		}),
		vscode.commands.registerCommand('ember-ai.createSkill', async () => {
			const name = await vscode.window.showInputBox({ prompt: 'Skill name (e.g. code-review)', ignoreFocusOut: true });
			if (!name) {
				return;
			}
			const description = (await vscode.window.showInputBox({ prompt: 'Skill description', ignoreFocusOut: true })) ?? '';
			const triggerPick = await vscode.window.showQuickPick(['manual', 'always_on', 'model_decision', 'glob'], {
				placeHolder: 'Select skill trigger',
			});
			const trigger = (triggerPick ?? 'manual') as TriggerMode;
			const p = await agentManager.createSkill(name, description, trigger, `# ${name}\n\nProvide step-by-step instructions here.`);
			const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(p));
			await vscode.window.showTextDocument(doc);
			await skillsProvider.refresh();
		}),
		vscode.commands.registerCommand('ember-ai.runSkill', async () => {
			const skills = (await agentManager.getSkills()).filter(s => s.enabled);
			if (skills.length === 0) {
				vscode.window.showInformationMessage('No enabled workspace skills found under .ember/skills/*/SKILL.md.');
				return;
			}
			const pick = await vscode.window.showQuickPick(
				skills.map(s => ({ label: s.name, description: s.description })),
				{ placeHolder: 'Select skill to run as agent task' }
			);
			if (!pick) {
				return;
			}
			await agentManager.createAndStartRun({
				title: `Skill: ${pick.label}`,
				goal: `Run skill "${pick.label}"`,
				mode: 'skill',
				explicitSkillName: pick.label,
			});
		}),
		vscode.commands.registerCommand('ember-ai.createRule', async () => {
			const name = await vscode.window.showInputBox({ prompt: 'Rule name (e.g. strict-typescript)', ignoreFocusOut: true });
			if (!name) {
				return;
			}
			const triggerPick = await vscode.window.showQuickPick(['always_on', 'model_decision', 'glob', 'manual'], {
				placeHolder: 'Select rule trigger',
			});
			const trigger = (triggerPick ?? 'always_on') as TriggerMode;
			const body = (await vscode.window.showInputBox({ prompt: 'Rule content', ignoreFocusOut: true })) ?? `# ${name}`;
			const p = await agentManager.createRule(name, trigger, body);
			const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(p));
			await vscode.window.showTextDocument(doc);
		}),
		vscode.commands.registerCommand('ember-ai.runWorkflow', async () => {
			const workflows = await agentManager.getWorkflows();
			if (workflows.length === 0) {
				vscode.window.showInformationMessage('No workflows found under .ember/workflows/*.md.');
				return;
			}
			const pick = await vscode.window.showQuickPick(
				workflows.map(w => ({ label: w.name, description: w.description })),
				{ placeHolder: 'Select workflow to execute' }
			);
			if (!pick) {
				return;
			}
			await agentManager.createAndStartRun({
				title: `Workflow: ${pick.label}`,
				goal: `Execute workflow "${pick.label}"`,
				mode: 'workflow',
				explicitWorkflowName: pick.label,
			});
		}),
		vscode.commands.registerCommand('ember-ai.rollbackRun', async () => {
			const root = agentManager.getWorkspaceRoot();
			if (!root) {
				vscode.window.showWarningMessage('Open a workspace folder first.');
				return;
			}
			const checkpoints = await agentManager.checkpoints.listCheckpoints(root);
			if (checkpoints.length === 0) {
				vscode.window.showInformationMessage('No checkpoints found under .ember/checkpoints/.');
				return;
			}
			const runId = await vscode.window.showQuickPick(checkpoints, { placeHolder: 'Select checkpoint runId to roll back' });
			if (!runId) {
				return;
			}
			const res = await agentManager.rollbackRun(runId);
			vscode.window.showInformationMessage(
				`Rolled back ${runId}: restored ${res.restoredFiles.length} file(s), removed ${res.removedFiles.length} file(s).`
			);
		}),
		vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('ember-ai')) {
				void refreshAllViews();
			}
		}),
		vscode.workspace.onDidGrantWorkspaceTrust(() => {
			void securityProvider.refresh();
		}),
		vscode.window.onDidChangeActiveTextEditor(() => {
			void chatProvider.refresh();
		}),
		vscode.window.onDidChangeTextEditorSelection(() => {
			void chatProvider.refresh();
		}),
		vscode.languages.onDidChangeDiagnostics(() => {
			void chatProvider.refresh();
		})
	);

	// Open the right-side Ember AI Secondary Side Bar on initial launch (Antigravity-style layout)
	if (!context.globalState.get<boolean>('ember-ai.rightPanelInitialized')) {
		void context.globalState.update('ember-ai.rightPanelInitialized', true);
		void vscode.commands.executeCommand('workbench.view.extension.ember-ai');
	}
}

export function deactivate(): void {
	// Nothing to clean up
}
