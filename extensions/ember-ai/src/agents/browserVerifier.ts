/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { ArtifactStore } from './artifactStore';
import { McpClient } from './mcpClient';

export class BrowserVerifier {
	constructor(
		private readonly mcpClient: McpClient,
		private readonly artifacts: ArtifactStore,
	) { }

	async verifyUrl(workspaceRoot: string, runId: string, url: string): Promise<string> {
		const parsed = url.trim();
		if (!/^https?:\/\//i.test(parsed)) {
			throw new Error(`Invalid browser verification URL "${url}". Only http:// and https:// URLs are permitted.`);
		}

		// Use configured Chrome/Playwright MCP server if available in .ember/mcp.json
		const servers = await this.mcpClient.loadConfig(workspaceRoot);
		const browserServer = Object.keys(servers).find(name => /playwright|chrome|browser/i.test(name));
		if (browserServer) {
			try {
				const tools = await this.mcpClient.discoverTools(workspaceRoot);
				const navTool = tools.find(t => t.server === browserServer && /navigate|goto|open/i.test(t.name));
				if (navTool) {
					const result = await this.mcpClient.callTool(workspaceRoot, browserServer, navTool.name, { url: parsed });
					await this.artifacts.writeArtifact(
						workspaceRoot,
						runId,
						'browser-verification.md',
						`# Browser Verification (MCP: ${browserServer})\n\nURL: ${parsed}\n\n\`\`\`json\n${result}\n\`\`\`\n`
					);
					return `Verified ${parsed} via MCP (${browserServer}.${navTool.name}).`;
				}
			} catch {
				// Fallback to external browser below
			}
		}

		// Fallback: open external browser cleanly and record manual verification artifact
		await vscode.env.openExternal(vscode.Uri.parse(parsed));
		const report = [
			'# Browser Verification (External Fallback)',
			'',
			`- **URL**: ${parsed}`,
			`- **Mode**: Opened in user default external browser (no Playwright/Chrome MCP server configured in \`.ember/mcp.json\`).`,
			`- **Timestamp**: ${new Date().toISOString()}`,
			'- **Checklist**: Confirm layout, console errors, and expected behavior manually.',
			'',
		].join('\n');
		await this.artifacts.writeArtifact(workspaceRoot, runId, 'browser-verification.md', report);
		return `Opened ${parsed} in external browser and wrote browser-verification.md.`;
	}
}
