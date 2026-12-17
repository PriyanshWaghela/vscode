/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as cp from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export interface McpServerConfig {
	command: string;
	args?: string[];
	env?: Record<string, string>;
}

export interface McpConfigFile {
	servers?: Record<string, McpServerConfig>;
}

export interface McpToolInfo {
	server: string;
	name: string;
	description?: string;
}

export class McpClient {
	async loadConfig(workspaceRoot: string): Promise<Record<string, McpServerConfig>> {
		const mcpPath = path.join(workspaceRoot, '.ember', 'mcp.json');
		try {
			const raw = await fs.readFile(mcpPath, 'utf8');
			const parsed = JSON.parse(raw) as McpConfigFile;
			return parsed.servers ?? {};
		} catch {
			return {};
		}
	}

	private async sendStdioRpc(
		serverConfig: McpServerConfig,
		workspaceRoot: string,
		method: string,
		params: Record<string, unknown>,
	): Promise<unknown> {
		return new Promise((resolve, reject) => {
			const proc = cp.spawn(serverConfig.command, serverConfig.args ?? [], {
				cwd: workspaceRoot,
				env: { ...process.env, ...(serverConfig.env ?? {}) },
				stdio: ['pipe', 'pipe', 'pipe'],
			});

			let buffer = '';
			const timer = setTimeout(() => {
				proc.kill();
				reject(new Error(`MCP request ${method} timed out after 15s.`));
			}, 15000);

			const cleanup = () => {
				clearTimeout(timer);
				try {
					proc.kill();
				} catch {
					// ignore
				}
			};

			proc.on('error', err => {
				cleanup();
				reject(err);
			});

			proc.stdout.on('data', (chunk: Buffer) => {
				buffer += chunk.toString('utf8');
				const lines = buffer.split(/\r?\n/);
				buffer = lines.pop() ?? '';
				for (const line of lines) {
					const trimmed = line.trim();
					if (!trimmed) {
						continue;
					}
					try {
						const msg = JSON.parse(trimmed) as { id?: number; result?: unknown; error?: { message?: string } };
						if (msg.id === 2) {
							cleanup();
							if (msg.error) {
								reject(new Error(msg.error.message ?? 'MCP error'));
							} else {
								resolve(msg.result);
							}
							return;
						}
					} catch {
						// ignore non-JSON lines
					}
				}
			});

			const initReq = JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'initialize',
				params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'EmberIDE', version: '0.1.0' } },
			});
			const callReq = JSON.stringify({ jsonrpc: '2.0', id: 2, method, params });
			proc.stdin.write(`${initReq}\n${callReq}\n`);
		});
	}

	async discoverTools(workspaceRoot: string): Promise<McpToolInfo[]> {
		const servers = await this.loadConfig(workspaceRoot);
		const tools: McpToolInfo[] = [];
		for (const [serverName, cfg] of Object.entries(servers)) {
			try {
				const res = (await this.sendStdioRpc(cfg, workspaceRoot, 'tools/list', {})) as {
					tools?: Array<{ name: string; description?: string }>;
				};
				for (const t of res?.tools ?? []) {
					tools.push({ server: serverName, name: t.name, description: t.description });
				}
			} catch {
				// Skip unavailable server
			}
		}
		return tools;
	}

	async callTool(
		workspaceRoot: string,
		serverName: string,
		toolName: string,
		args: Record<string, unknown>,
	): Promise<string> {
		const servers = await this.loadConfig(workspaceRoot);
		const cfg = servers[serverName];
		if (!cfg) {
			throw new Error(`MCP server "${serverName}" is not configured in .ember/mcp.json.`);
		}
		const res = await this.sendStdioRpc(cfg, workspaceRoot, 'tools/call', {
			name: toolName,
			arguments: args,
		});
		return JSON.stringify(res, null, 2);
	}
}
