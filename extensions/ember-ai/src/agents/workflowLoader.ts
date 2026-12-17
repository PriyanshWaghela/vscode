/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { WorkflowDefinition } from './agentTypes';
import { parseFrontmatter } from './skillLoader';

export interface WorkflowVariables {
	workspace: string;
	file: string;
	selection: string;
}

export function expandWorkflowVariables(text: string, vars: WorkflowVariables): string {
	return text
		.replace(/\{\{\s*workspace\s*\}\}/g, vars.workspace)
		.replace(/\{\{\s*file\s*\}\}/g, vars.file)
		.replace(/\{\{\s*selection\s*\}\}/g, vars.selection);
}

export function parseWorkflowMarkdown(content: string, filePath: string): WorkflowDefinition {
	const { meta, body } = parseFrontmatter(content);
	const baseName = path.basename(filePath, path.extname(filePath));
	const name = typeof meta.name === 'string' && meta.name ? meta.name : baseName;
	const description = typeof meta.description === 'string' ? meta.description : '';

	const steps: string[] = [];
	for (const line of body.split(/\r?\n/)) {
		const m = line.match(/^\s*(?:\d+[.)]|[-*])\s+(.+)$/);
		if (m && m[1].trim()) {
			steps.push(m[1].trim());
		}
	}
	if (steps.length === 0 && body.trim()) {
		steps.push(body.trim());
	}

	return {
		id: name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
		name,
		description,
		steps,
		rawBody: body,
		filePath,
	};
}

export async function loadWorkspaceWorkflows(workspaceRoot: string): Promise<WorkflowDefinition[]> {
	const workflowsDir = path.join(workspaceRoot, '.ember', 'workflows');
	const workflows: WorkflowDefinition[] = [];
	try {
		const entries = await fs.readdir(workflowsDir, { withFileTypes: true });
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) {
				continue;
			}
			const fullPath = path.join(workflowsDir, entry.name);
			try {
				const raw = await fs.readFile(fullPath, 'utf8');
				workflows.push(parseWorkflowMarkdown(raw, fullPath));
			} catch {
				// ignore unreadable workflow
			}
		}
	} catch {
		// .ember/workflows does not exist yet
	}
	return workflows.sort((a, b) => a.name.localeCompare(b.name));
}
