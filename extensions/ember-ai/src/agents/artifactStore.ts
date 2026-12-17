/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { redactText } from '../security/redaction';
import { ArtifactEntry, ToolCallRecord } from './agentTypes';

export class ArtifactStore {
	getRunDir(workspaceRoot: string, runId: string): string {
		return path.join(workspaceRoot, '.ember', 'artifacts', runId);
	}

	async ensureRunDir(workspaceRoot: string, runId: string): Promise<string> {
		const dir = this.getRunDir(workspaceRoot, runId);
		await fs.mkdir(dir, { recursive: true });
		return dir;
	}

	async writeArtifact(
		workspaceRoot: string,
		runId: string,
		fileName: string,
		content: string,
	): Promise<ArtifactEntry> {
		const safeName = path.basename(fileName);
		const dir = await this.ensureRunDir(workspaceRoot, runId);
		const fullPath = path.join(dir, safeName);
		const redacted = redactText(content).redacted;
		await fs.writeFile(fullPath, redacted, 'utf8');
		return { name: safeName, path: fullPath };
	}

	async appendDiff(workspaceRoot: string, runId: string, patchChunk: string): Promise<ArtifactEntry> {
		const dir = await this.ensureRunDir(workspaceRoot, runId);
		const fullPath = path.join(dir, 'diff.patch');
		const redacted = redactText(patchChunk).redacted;
		await fs.appendFile(fullPath, redacted.endsWith('\n') ? redacted : `${redacted}\n`, 'utf8');
		return { name: 'diff.patch', path: fullPath };
	}

	async appendToolLog(workspaceRoot: string, runId: string, record: ToolCallRecord): Promise<void> {
		const dir = await this.ensureRunDir(workspaceRoot, runId);
		const logPath = path.join(dir, 'tool-calls.json');
		let records: ToolCallRecord[] = [];
		try {
			const existing = await fs.readFile(logPath, 'utf8');
			const parsed = JSON.parse(existing);
			if (Array.isArray(parsed)) {
				records = parsed as ToolCallRecord[];
			}
		} catch {
			// new log
		}
		records.push({
			...record,
			argsSummary: redactText(record.argsSummary).redacted,
			outputSummary: redactText(record.outputSummary).redacted,
		});
		await fs.writeFile(logPath, JSON.stringify(records, null, 2), 'utf8');
	}

	async listArtifacts(workspaceRoot: string, runId: string): Promise<ArtifactEntry[]> {
		const dir = this.getRunDir(workspaceRoot, runId);
		try {
			const entries = await fs.readdir(dir, { withFileTypes: true });
			return entries
				.filter(e => e.isFile())
				.map(e => ({ name: e.name, path: path.join(dir, e.name) }))
				.sort((a, b) => a.name.localeCompare(b.name));
		} catch {
			return [];
		}
	}

	async listAllRuns(workspaceRoot: string): Promise<Array<{ runId: string; artifacts: ArtifactEntry[] }>> {
		const root = path.join(workspaceRoot, '.ember', 'artifacts');
		try {
			const entries = await fs.readdir(root, { withFileTypes: true });
			const dirs = entries.filter(e => e.isDirectory()).map(e => e.name).sort().reverse();
			const out: Array<{ runId: string; artifacts: ArtifactEntry[] }> = [];
			for (const runId of dirs) {
				const artifacts = await this.listArtifacts(workspaceRoot, runId);
				out.push({ runId, artifacts });
			}
			return out;
		} catch {
			return [];
		}
	}
}
