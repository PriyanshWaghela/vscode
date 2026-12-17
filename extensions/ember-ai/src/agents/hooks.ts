/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as cp from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { evaluateCommand } from '../security/commandPolicy';
import { redactText } from '../security/redaction';
import { ArtifactStore } from './artifactStore';

export type HookEvent = 'beforeRun' | 'afterRun' | 'beforeToolCall' | 'afterToolCall';

export interface HookEntry {
	type: 'artifact' | 'command';
	name?: string;
	content?: string;
	command?: string;
}

export type HooksConfig = Partial<Record<HookEvent, HookEntry[]>>;

export class HooksRunner {
	constructor(private readonly artifacts: ArtifactStore) { }

	async loadHooks(workspaceRoot: string): Promise<HooksConfig> {
		const hooksPath = path.join(workspaceRoot, '.ember', 'hooks.json');
		try {
			const raw = await fs.readFile(hooksPath, 'utf8');
			return JSON.parse(raw) as HooksConfig;
		} catch {
			return {};
		}
	}

	async runHook(
		event: HookEvent,
		workspaceRoot: string,
		runId: string,
		allowedCommands: string[],
		blockedCommands: string[],
		workspaceTrusted: boolean,
	): Promise<string[]> {
		const config = await this.loadHooks(workspaceRoot);
		const entries = config[event] ?? [];
		const logs: string[] = [];

		for (const entry of entries) {
			if (entry.type === 'artifact') {
				const fileName = entry.name || `hook-${event}.md`;
				const body = (entry.content || `Hook ${event} triggered at ${new Date().toISOString()}`)
					.replace(/\{\{\s*runId\s*\}\}/g, runId);
				await this.artifacts.writeArtifact(workspaceRoot, runId, fileName, body);
				logs.push(`Hook ${event}: wrote artifact ${fileName}`);
			} else if (entry.type === 'command' && entry.command) {
				if (!workspaceTrusted) {
					logs.push(`Hook ${event}: skipped command (workspace untrusted)`);
					continue;
				}
				const evalRes = evaluateCommand(entry.command, { allowedCommands, blockedCommands });
				if (!evalRes.allowed || !evalRes.allowlisted) {
					logs.push(`Hook ${event}: blocked non-allowlisted command "${entry.command}"`);
					continue;
				}
				const out = await new Promise<string>(resolve => {
					cp.exec(entry.command!, { cwd: workspaceRoot, timeout: 15000 }, (err, stdout, stderr) => {
						resolve(redactText(`exit=${err ? 1 : 0} ${(stdout || stderr || '').slice(0, 300)}`).redacted);
					});
				});
				logs.push(`Hook ${event}: ran "${entry.command}" (${out})`);
			}
		}
		return logs;
	}
}
