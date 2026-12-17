/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { EmberInlineCompletionProvider } from './autocomplete';
import { EmberChatViewProvider } from './chatView';
import { GroqGateway } from './groq';
import { QuotaPool } from './quota';
import { AutocompleteState } from './types';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
	const quotaPool = new QuotaPool(context.globalStorageUri);
	const groqGateway = new GroqGateway(context.secrets, quotaPool);
	let autocompleteState: AutocompleteState = 'idle';

	const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
	statusBarItem.command = 'ember-ai.openChat';
	context.subscriptions.push(statusBarItem);

	const updateStatusBar = async () => {
		const config = vscode.workspace.getConfiguration('ember-ai');
		const model = config.get<string>('model', 'auto');
		const snap = await quotaPool.getSnapshot();
		const hasKey = await groqGateway.hasKey();
		if (!hasKey) {
			statusBarItem.text = `$(flame) Ember AI: Set Key`;
			statusBarItem.tooltip = 'Click to open Ember AI and configure your Groq API key';
		} else if (snap.remainingDaily <= 0) {
			statusBarItem.text = `$(warning) Ember AI: 0/${snap.globalBudget} left`;
			statusBarItem.tooltip = 'Local daily Groq quota reached — editor remains fully usable';
		} else {
			const acTag = autocompleteState !== 'idle' ? ` · ac:${autocompleteState}` : '';
			statusBarItem.text = `$(flame) Ember AI: ${snap.remainingDaily} left (${model})${acTag}`;
			statusBarItem.tooltip = `Model: ${model} | Daily used: ${snap.totalRequests}/${snap.globalBudget} | Autocomplete: ${autocompleteState}`;
		}
		statusBarItem.show();
	};

	const chatProvider = new EmberChatViewProvider(groqGateway, quotaPool, updateStatusBar);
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
		vscode.commands.registerCommand('ember-ai.setKey', async () => {
			const key = await vscode.window.showInputBox({
				title: 'Ember AI: Set Groq API Key',
				prompt: 'Paste your free Groq API key (stored securely in SecretStorage)',
				password: true,
				ignoreFocusOut: true,
			});
			if (!key || !key.trim()) {
				return false;
			}
			try {
				const models = await vscode.window.withProgress(
					{ location: vscode.ProgressLocation.Notification, title: 'Validating Groq API key...' },
					() => groqGateway.validateAndSaveKey(key)
				);
				autocompleteState = 'idle';
				await updateStatusBar();
				await chatProvider.refresh();
				vscode.window.showInformationMessage(`Groq API key saved (${models.length} active models loaded).`);
				return true;
			} catch (err) {
				const msg = err instanceof Error ? err.message : 'Failed to validate Groq API key.';
				vscode.window.showErrorMessage(msg);
				return false;
			}
		}),
		vscode.commands.registerCommand('ember-ai.clearKey', async () => {
			await groqGateway.clearKey();
			autocompleteState = 'idle';
			await updateStatusBar();
			await chatProvider.refresh();
			vscode.window.showInformationMessage('Groq API key cleared from SecretStorage.');
		}),
		vscode.commands.registerCommand('ember-ai.openChat', async () => {
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
		}),
		vscode.commands.registerCommand('ember-ai.completeAtCursor', async () => {
			await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger');
		}),
		vscode.commands.registerCommand('ember-ai.resetLocalQuota', async () => {
			const confirm = await vscode.window.showWarningMessage(
				'Reset Ember IDE local daily quota counter? This only resets local IDE tracking, not your Groq account rate limits.',
				{ modal: true },
				'Local Reset'
			);
			if (confirm !== 'Local Reset') {
				return;
			}
			await quotaPool.resetLocal();
			autocompleteState = 'idle';
			await updateStatusBar();
			await chatProvider.refresh();
			vscode.window.showInformationMessage('Local daily quota counter reset.');
		}),
		vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('ember-ai')) {
				void updateStatusBar();
				void chatProvider.refresh();
			}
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
}

export function deactivate(): void {
	// Nothing to clean up
}
