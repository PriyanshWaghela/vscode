/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as cp from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { redactText } from '../security/redaction';
import { formatSecurityReportMarkdown, runSecurityAudit, SecurityAuditInput } from '../security/securityChecks';
import { PendingApproval } from './agentTypes';
import { ArtifactStore } from './artifactStore';
import { CheckpointManager } from './checkpointManager';
import { evaluatePermission, PermissionPolicyConfig } from './permissions';

const IGNORED_DIRS = new Set(['node_modules', '.git', '.ember', 'out', 'out-build', 'out-vscode-min', 'dist', 'release', '.build']);

export interface ToolExecutionContext {
	runId: string;
	agentRole: string;
	workspaceRoot: string;
	policy: PermissionPolicyConfig;
	securityAuditInput: SecurityAuditInput;
	requestApproval: (approval: Omit<PendingApproval, 'id' | 'runId' | 'createdAt'>) => Promise<boolean>;
	onCheckpointCreated: () => void;
	onDiffWritten: () => void;
	onTaskListUpdated: (markdown: string) => void;
	onMcpCall?: (server: string, tool: string, args: Record<string, unknown>) => Promise<string>;
	onBrowserCheck?: (url: string, runId: string) => Promise<string>;
}

export interface ToolResult {
	ok: boolean;
	output: string;
}

export function resolveSafeWorkspacePath(workspaceRoot: string, relOrAbs: string): string {
	const resolved = path.isAbsolute(relOrAbs)
		? path.resolve(relOrAbs)
		: path.resolve(workspaceRoot, relOrAbs);
	const rel = path.relative(workspaceRoot, resolved);
	if (rel.startsWith('..') || path.isAbsolute(rel)) {
		throw new Error(`Access denied: path "${relOrAbs}" escapes workspace root.`);
	}
	return resolved;
}

export function createSimpleUnifiedDiff(relPath: string, before: string, after: string): string {
	const oldLines = before === '' ? [] : before.split(/\r?\n/);
	const newLines = after === '' ? [] : after.split(/\r?\n/);
	const lines: string[] = [
		`--- a/${relPath}`,
		`+++ b/${relPath}`,
		`@@ -1,${oldLines.length} +1,${newLines.length} @@`,
	];
	for (const l of oldLines.slice(0, 120)) {
		lines.push(`-${l}`);
	}
	if (oldLines.length > 120) {
		lines.push(`-... (${oldLines.length - 120} more removed lines)`);
	}
	for (const l of newLines.slice(0, 120)) {
		lines.push(`+${l}`);
	}
	if (newLines.length > 120) {
		lines.push(`+... (${newLines.length - 120} more added lines)`);
	}
	return lines.join('\n');
}

function execShellCommand(workspaceRoot: string, command: string): Promise<{ code: number; stdout: string; stderr: string }> {
	return new Promise(resolve => {
		cp.exec(command, { cwd: workspaceRoot, timeout: 60000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
			const exitCode = err && typeof (err as cp.ExecException).code === 'number'
				? (err as cp.ExecException).code as number
				: (err ? 1 : 0);
			resolve({
				code: exitCode,
				stdout: (stdout ?? '').slice(0, 12000),
				stderr: (stderr ?? '').slice(0, 8000),
			});
		});
	});
}

export class ToolRegistry {
	constructor(
		private readonly artifacts: ArtifactStore,
		private readonly checkpoints: CheckpointManager,
	) { }

	getToolNames(): string[] {
		return [
			'read_file',
			'list_files',
			'search_workspace',
			'write_file',
			'apply_patch',
			'run_command',
			'run_tests',
			'create_artifact',
			'update_task_list',
			'run_security_checks',
			'mcp_call',
			'browser_check',
		];
	}

	async execute(toolName: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolResult> {
		let decisionText = 'allow';
		let result: ToolResult;

		try {
			switch (toolName) {
				case 'read_file': {
					const perm = evaluatePermission({ kind: 'read' }, ctx.policy);
					decisionText = perm.decision;
					const filePath = resolveSafeWorkspacePath(ctx.workspaceRoot, String(args.path ?? ''));
					const content = await fs.readFile(filePath, 'utf8');
					const redacted = redactText(content.slice(0, 16000)).redacted;
					result = { ok: true, output: redacted };
					break;
				}
				case 'list_files': {
					const perm = evaluatePermission({ kind: 'read' }, ctx.policy);
					decisionText = perm.decision;
					const targetDir = resolveSafeWorkspacePath(ctx.workspaceRoot, String(args.path ?? '.'));
					const collected: string[] = [];
					const walk = async (dir: string, depth: number) => {
						if (depth > 4 || collected.length >= 250) {
							return;
						}
						const entries = await fs.readdir(dir, { withFileTypes: true });
						for (const entry of entries) {
							if (IGNORED_DIRS.has(entry.name)) {
								continue;
							}
							const full = path.join(dir, entry.name);
							const rel = path.relative(ctx.workspaceRoot, full).replace(/\\/g, '/');
							collected.push(entry.isDirectory() ? `${rel}/` : rel);
							if (entry.isDirectory()) {
								await walk(full, depth + 1);
							}
							if (collected.length >= 250) {
								break;
							}
						}
					};
					await walk(targetDir, 0);
					result = { ok: true, output: collected.join('\n') || '(empty)' };
					break;
				}
				case 'search_workspace': {
					const perm = evaluatePermission({ kind: 'read' }, ctx.policy);
					decisionText = perm.decision;
					const query = String(args.query ?? '').trim();
					if (!query) {
						result = { ok: false, output: 'Missing search query.' };
						break;
					}
					const hits: string[] = [];
					const lowerQ = query.toLowerCase();
					const scan = async (dir: string, depth: number) => {
						if (depth > 4 || hits.length >= 40) {
							return;
						}
						const entries = await fs.readdir(dir, { withFileTypes: true });
						for (const entry of entries) {
							if (IGNORED_DIRS.has(entry.name)) {
								continue;
							}
							const full = path.join(dir, entry.name);
							if (entry.isDirectory()) {
								await scan(full, depth + 1);
							} else if (entry.isFile()) {
								try {
									const stat = await fs.stat(full);
									if (stat.size > 256 * 1024) {
										continue;
									}
									const text = await fs.readFile(full, 'utf8');
									const lines = text.split(/\r?\n/);
									for (let i = 0; i < lines.length; i++) {
										if (lines[i].toLowerCase().includes(lowerQ)) {
											const rel = path.relative(ctx.workspaceRoot, full).replace(/\\/g, '/');
											hits.push(`${rel}:${i + 1}: ${redactText(lines[i].trim()).redacted}`);
											if (hits.length >= 40) {
												break;
											}
										}
									}
								} catch {
									// ignore binary/unreadable file
								}
							}
						}
					};
					await scan(ctx.workspaceRoot, 0);
					result = { ok: true, output: hits.join('\n') || `No matches for "${query}".` };
					break;
				}
				case 'write_file': {
					const relArg = String(args.path ?? '');
					const targetPath = resolveSafeWorkspacePath(ctx.workspaceRoot, relArg);
					const relPath = path.relative(ctx.workspaceRoot, targetPath).replace(/\\/g, '/');
					const nextContent = String(args.content ?? '');
					let before = '';
					try {
						before = await fs.readFile(targetPath, 'utf8');
					} catch {
						before = '';
					}
					const diffPreview = createSimpleUnifiedDiff(relPath, before, nextContent);
					const perm = evaluatePermission({ kind: 'write', filePath: relPath }, ctx.policy);
					decisionText = perm.decision;
					if (perm.decision === 'deny') {
						result = { ok: false, output: perm.reason };
						break;
					}
					if (perm.decision === 'ask') {
						const approved = await ctx.requestApproval({
							kind: 'write_file',
							title: `Write file: ${relPath}`,
							detail: perm.reason,
							filePath: relPath,
							diffPreview,
							requestedBy: ctx.agentRole,
						});
						if (!approved) {
							result = { ok: false, output: `User rejected write to ${relPath}.` };
							break;
						}
					}
					await this.checkpoints.backupFileBeforeEdit(ctx.workspaceRoot, ctx.runId, targetPath);
					ctx.onCheckpointCreated();
					await fs.mkdir(path.dirname(targetPath), { recursive: true });
					await fs.writeFile(targetPath, nextContent, 'utf8');
					await this.artifacts.appendDiff(ctx.workspaceRoot, ctx.runId, diffPreview);
					ctx.onDiffWritten();
					result = { ok: true, output: `Wrote ${relPath} (${nextContent.length} chars) with checkpoint backup.` };
					break;
				}
				case 'apply_patch': {
					const relArg = String(args.path ?? '');
					const targetPath = resolveSafeWorkspacePath(ctx.workspaceRoot, relArg);
					const relPath = path.relative(ctx.workspaceRoot, targetPath).replace(/\\/g, '/');
					const targetText = String(args.target ?? '');
					const replacementText = String(args.replacement ?? '');
					const before = await fs.readFile(targetPath, 'utf8');
					if (!targetText || !before.includes(targetText)) {
						result = { ok: false, output: `Target snippet not found in ${relPath}.` };
						break;
					}
					const after = before.replace(targetText, replacementText);
					const diffPreview = createSimpleUnifiedDiff(relPath, before, after);
					const perm = evaluatePermission({ kind: 'write', filePath: relPath }, ctx.policy);
					decisionText = perm.decision;
					if (perm.decision === 'deny') {
						result = { ok: false, output: perm.reason };
						break;
					}
					if (perm.decision === 'ask') {
						const approved = await ctx.requestApproval({
							kind: 'apply_patch',
							title: `Apply patch: ${relPath}`,
							detail: perm.reason,
							filePath: relPath,
							diffPreview,
							requestedBy: ctx.agentRole,
						});
						if (!approved) {
							result = { ok: false, output: `User rejected patch to ${relPath}.` };
							break;
						}
					}
					await this.checkpoints.backupFileBeforeEdit(ctx.workspaceRoot, ctx.runId, targetPath);
					ctx.onCheckpointCreated();
					await fs.writeFile(targetPath, after, 'utf8');
					await this.artifacts.appendDiff(ctx.workspaceRoot, ctx.runId, diffPreview);
					ctx.onDiffWritten();
					result = { ok: true, output: `Patched ${relPath} with checkpoint backup.` };
					break;
				}
				case 'run_command':
				case 'run_tests': {
					const command = String(args.command ?? '').trim();
					const perm = evaluatePermission({ kind: 'command', command }, ctx.policy);
					decisionText = perm.decision;
					if (perm.decision === 'deny') {
						result = { ok: false, output: perm.reason };
						break;
					}
					if (perm.decision === 'ask') {
						const approved = await ctx.requestApproval({
							kind: toolName === 'run_tests' ? 'run_tests' : 'run_command',
							title: `${toolName === 'run_tests' ? 'Run tests' : 'Run command'}: ${command}`,
							detail: perm.reason,
							command,
							requestedBy: ctx.agentRole,
						});
						if (!approved) {
							result = { ok: false, output: `User rejected command: ${command}` };
							break;
						}
					}
					const execRes = await execShellCommand(ctx.workspaceRoot, command);
					const combined = redactText(`Exit code: ${execRes.code}\nSTDOUT:\n${execRes.stdout}\nSTDERR:\n${execRes.stderr}`).redacted;
					if (toolName === 'run_tests') {
						await this.artifacts.writeArtifact(
							ctx.workspaceRoot,
							ctx.runId,
							'test-report.md',
							`# Test Report\n\nCommand: \`${command}\`\nExit Code: ${execRes.code}\n\n\`\`\`\n${combined}\n\`\`\`\n`
						);
					}
					result = { ok: execRes.code === 0, output: combined };
					break;
				}
				case 'create_artifact': {
					const perm = evaluatePermission({ kind: 'artifact' }, ctx.policy);
					decisionText = perm.decision;
					const name = String(args.name ?? 'note.md');
					const content = String(args.content ?? '');
					const entry = await this.artifacts.writeArtifact(ctx.workspaceRoot, ctx.runId, name, content);
					result = { ok: true, output: `Created artifact ${entry.name}.` };
					break;
				}
				case 'update_task_list': {
					const perm = evaluatePermission({ kind: 'artifact' }, ctx.policy);
					decisionText = perm.decision;
					const markdown = String(args.markdown ?? '');
					await this.artifacts.writeArtifact(ctx.workspaceRoot, ctx.runId, 'tasks.md', markdown);
					ctx.onTaskListUpdated(markdown);
					result = { ok: true, output: 'Updated tasks.md.' };
					break;
				}
				case 'run_security_checks': {
					const perm = evaluatePermission({ kind: 'artifact' }, ctx.policy);
					decisionText = perm.decision;
					const checks = runSecurityAudit(ctx.securityAuditInput);
					const md = formatSecurityReportMarkdown(checks);
					await this.artifacts.writeArtifact(ctx.workspaceRoot, ctx.runId, 'security-report.md', md);
					result = { ok: true, output: md };
					break;
				}
				case 'mcp_call': {
					const server = String(args.server ?? '');
					const mcpTool = String(args.tool ?? '');
					const mcpArgs = (args.arguments && typeof args.arguments === 'object') ? (args.arguments as Record<string, unknown>) : {};
					const perm = evaluatePermission({ kind: 'mcp', server, tool: mcpTool }, ctx.policy);
					decisionText = perm.decision;
					if (perm.decision === 'deny') {
						result = { ok: false, output: perm.reason };
						break;
					}
					const approved = await ctx.requestApproval({
						kind: 'mcp_call',
						title: `MCP call: ${server}.${mcpTool}`,
						detail: perm.reason,
						requestedBy: ctx.agentRole,
					});
					if (!approved) {
						result = { ok: false, output: `User rejected MCP call ${server}.${mcpTool}.` };
						break;
					}
					if (!ctx.onMcpCall) {
						result = { ok: false, output: 'MCP client is not configured.' };
						break;
					}
					const out = await ctx.onMcpCall(server, mcpTool, mcpArgs);
					result = { ok: true, output: redactText(out).redacted };
					break;
				}
				case 'browser_check': {
					const url = String(args.url ?? '');
					const perm = evaluatePermission({ kind: 'browser', url }, ctx.policy);
					decisionText = perm.decision;
					if (perm.decision === 'deny') {
						result = { ok: false, output: perm.reason };
						break;
					}
					const approved = await ctx.requestApproval({
						kind: 'browser_check',
						title: `Browser verification: ${url}`,
						detail: perm.reason,
						requestedBy: ctx.agentRole,
					});
					if (!approved) {
						result = { ok: false, output: `User rejected browser check for ${url}.` };
						break;
					}
					if (!ctx.onBrowserCheck) {
						result = { ok: false, output: 'Browser verifier is not available.' };
						break;
					}
					const out = await ctx.onBrowserCheck(url, ctx.runId);
					result = { ok: true, output: redactText(out).redacted };
					break;
				}
				default:
					result = { ok: false, output: `Unknown tool: ${toolName}` };
			}
		} catch (err) {
			result = { ok: false, output: err instanceof Error ? err.message : String(err) };
		}

		await this.artifacts.appendToolLog(ctx.workspaceRoot, ctx.runId, {
			timestamp: new Date().toISOString(),
			agentRole: ctx.agentRole,
			tool: toolName,
			argsSummary: JSON.stringify(args).slice(0, 400),
			decision: decisionText,
			success: result.ok,
			outputSummary: result.output.slice(0, 500),
		});

		return result;
	}
}
