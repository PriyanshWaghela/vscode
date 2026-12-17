/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

const SECRET_KEY = 'ember-ai.groqApiKey';

export function activate(context: vscode.ExtensionContext): void {
	const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
	statusBarItem.command = 'ember-ai.openChat';

	const updateStatusBar = () => {
		const config = vscode.workspace.getConfiguration('ember-ai');
		const model = config.get<string>('model', 'auto');
		const budget = config.get<number>('dailyBudget', 8000);
		statusBarItem.text = `$(flame) Ember AI: ${budget} left (${model})`;
		statusBarItem.tooltip = 'Open Ember AI Chat';
		statusBarItem.show();
	};

	updateStatusBar();
	context.subscriptions.push(statusBarItem);

	const chatProvider: vscode.WebviewViewProvider = {
		resolveWebviewView(webviewView: vscode.WebviewView) {
			webviewView.webview.options = { enableScripts: true };
			webviewView.webview.html = `<!DOCTYPE html>
<html lang="en">
<body style="font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 12px;">
  <h3>Ember AI</h3>
  <p>Ember AI built-in extension scaffold is active.</p>
</body>
</html>`;
		}
	};

	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider('ember-ai.chatView', chatProvider)
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('ember-ai.setKey', async () => {
			const key = await vscode.window.showInputBox({
				title: 'Ember AI: Set Groq API Key',
				prompt: 'Paste your free Groq API key (stored securely in VS Code SecretStorage)',
				password: true,
				ignoreFocusOut: true
			});
			if (key && key.trim()) {
				await context.secrets.store(SECRET_KEY, key.trim());
				vscode.window.showInformationMessage('Groq API key saved securely.');
			}
		}),
		vscode.commands.registerCommand('ember-ai.clearKey', async () => {
			await context.secrets.delete(SECRET_KEY);
			vscode.window.showInformationMessage('Groq API key cleared.');
		}),
		vscode.commands.registerCommand('ember-ai.openChat', async () => {
			await vscode.commands.executeCommand('workbench.view.extension.ember-ai');
		}),
		vscode.commands.registerCommand('ember-ai.completeAtCursor', async () => {
			await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger');
		}),
		vscode.commands.registerCommand('ember-ai.resetLocalQuota', async () => {
			vscode.window.showInformationMessage('Local quota counter reset.');
		}),
		vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('ember-ai')) {
				updateStatusBar();
			}
		})
	);
}

export function deactivate(): void {
	// Nothing to clean up
}
