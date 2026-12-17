/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as cp from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export interface CheckpointFileEntry {
	relativePath: string;
	existed: boolean;
	backupRelativePath?: string;
}

export interface CheckpointManifest {
	runId: string;
	createdAt: string;
	gitBranch?: string;
	gitHead?: string;
	gitStashRef?: string;
	files: Record<string, CheckpointFileEntry>;
}

function runGit(workspaceRoot: string, args: string[]): Promise<string | null> {
	return new Promise(resolve => {
		cp.execFile('git', args, { cwd: workspaceRoot, timeout: 5000 }, (err, stdout) => {
			if (err) {
				resolve(null);
			} else {
				resolve((stdout ?? '').trim());
			}
		});
	});
}

export class CheckpointManager {
	getCheckpointDir(workspaceRoot: string, runId: string): string {
		return path.join(workspaceRoot, '.ember', 'checkpoints', runId);
	}

	private getManifestPath(workspaceRoot: string, runId: string): string {
		return path.join(this.getCheckpointDir(workspaceRoot, runId), 'manifest.json');
	}

	async initCheckpoint(workspaceRoot: string, runId: string): Promise<CheckpointManifest> {
		const dir = this.getCheckpointDir(workspaceRoot, runId);
		await fs.mkdir(path.join(dir, 'files'), { recursive: true });
		const manifestPath = this.getManifestPath(workspaceRoot, runId);
		try {
			const existing = await fs.readFile(manifestPath, 'utf8');
			return JSON.parse(existing) as CheckpointManifest;
		} catch {
			const isGit = await runGit(workspaceRoot, ['rev-parse', '--is-inside-work-tree']);
			const gitBranch = isGit === 'true' ? (await runGit(workspaceRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])) ?? undefined : undefined;
			const gitHead = isGit === 'true' ? (await runGit(workspaceRoot, ['rev-parse', 'HEAD'])) ?? undefined : undefined;
			const gitStashRef = isGit === 'true' ? (await runGit(workspaceRoot, ['stash', 'create', `ember-checkpoint-${runId}`])) || undefined : undefined;

			const manifest: CheckpointManifest = {
				runId,
				createdAt: new Date().toISOString(),
				gitBranch,
				gitHead,
				gitStashRef,
				files: {},
			};
			await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
			return manifest;
		}
	}

	async backupFileBeforeEdit(workspaceRoot: string, runId: string, targetFilePath: string): Promise<CheckpointManifest> {
		const manifest = await this.initCheckpoint(workspaceRoot, runId);
		const relPath = path.relative(workspaceRoot, targetFilePath).replace(/\\/g, '/');
		if (!relPath || relPath.startsWith('..') || path.isAbsolute(relPath)) {
			throw new Error(`Cannot checkpoint file outside workspace: ${targetFilePath}`);
		}

		// Preserve the first snapshot of this file for the run
		if (manifest.files[relPath]) {
			return manifest;
		}

		let existed = false;
		let content: Buffer | null = null;
		try {
			content = await fs.readFile(targetFilePath);
			existed = true;
		} catch {
			existed = false;
		}

		if (existed && content !== null) {
			const backupRel = relPath;
			const backupDest = path.join(this.getCheckpointDir(workspaceRoot, runId), 'files', backupRel);
			await fs.mkdir(path.dirname(backupDest), { recursive: true });
			await fs.writeFile(backupDest, content);
			manifest.files[relPath] = {
				relativePath: relPath,
				existed: true,
				backupRelativePath: backupRel,
			};
		} else {
			manifest.files[relPath] = {
				relativePath: relPath,
				existed: false,
			};
		}

		await fs.writeFile(this.getManifestPath(workspaceRoot, runId), JSON.stringify(manifest, null, 2), 'utf8');
		return manifest;
	}

	async hasCheckpoint(workspaceRoot: string, runId: string): Promise<boolean> {
		try {
			await fs.stat(this.getManifestPath(workspaceRoot, runId));
			return true;
		} catch {
			return false;
		}
	}

	async listCheckpoints(workspaceRoot: string): Promise<string[]> {
		const root = path.join(workspaceRoot, '.ember', 'checkpoints');
		try {
			const entries = await fs.readdir(root, { withFileTypes: true });
			return entries.filter(e => e.isDirectory()).map(e => e.name).sort().reverse();
		} catch {
			return [];
		}
	}

	async rollbackRun(
		workspaceRoot: string,
		runId: string,
	): Promise<{ restoredFiles: string[]; removedFiles: string[] }> {
		const manifestPath = this.getManifestPath(workspaceRoot, runId);
		const raw = await fs.readFile(manifestPath, 'utf8');
		const manifest = JSON.parse(raw) as CheckpointManifest;
		const restoredFiles: string[] = [];
		const removedFiles: string[] = [];

		for (const entry of Object.values(manifest.files)) {
			const targetPath = path.resolve(workspaceRoot, entry.relativePath);
			const relCheck = path.relative(workspaceRoot, targetPath);
			if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
				continue;
			}
			if (entry.existed && entry.backupRelativePath) {
				const backupPath = path.join(this.getCheckpointDir(workspaceRoot, runId), 'files', entry.backupRelativePath);
				const data = await fs.readFile(backupPath);
				await fs.mkdir(path.dirname(targetPath), { recursive: true });
				await fs.writeFile(targetPath, data);
				restoredFiles.push(entry.relativePath);
			} else {
				try {
					await fs.unlink(targetPath);
					removedFiles.push(entry.relativePath);
				} catch {
					// already deleted
				}
			}
		}

		return { restoredFiles, removedFiles };
	}
}
