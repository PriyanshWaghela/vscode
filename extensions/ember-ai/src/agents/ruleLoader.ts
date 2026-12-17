/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { RuleDefinition, TriggerMode } from './agentTypes';
import { globMatches, parseFrontmatter } from './skillLoader';

const VALID_TRIGGERS = new Set<TriggerMode>(['manual', 'always_on', 'model_decision', 'glob']);

export function parseRuleMarkdown(content: string, filePath: string, defaultAlwaysOn = false): RuleDefinition {
	const { meta, body } = parseFrontmatter(content);
	const baseName = path.basename(filePath, path.extname(filePath));
	const name = typeof meta.name === 'string' && meta.name ? meta.name : baseName;
	const rawTrigger = typeof meta.trigger === 'string' ? meta.trigger : (defaultAlwaysOn ? 'always_on' : 'manual');
	const trigger: TriggerMode = VALID_TRIGGERS.has(rawTrigger as TriggerMode)
		? (rawTrigger as TriggerMode)
		: (defaultAlwaysOn ? 'always_on' : 'manual');
	const globs = Array.isArray(meta.globs)
		? meta.globs
		: typeof meta.globs === 'string'
			? meta.globs.split(',').map(s => s.trim()).filter(Boolean)
			: [];

	return {
		id: name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
		name,
		trigger,
		globs,
		body,
		filePath,
	};
}

export async function loadWorkspaceRules(workspaceRoot: string): Promise<RuleDefinition[]> {
	const rules: RuleDefinition[] = [];

	// Load root AGENTS.md if present (defaults to always_on)
	const agentsMdPath = path.join(workspaceRoot, 'AGENTS.md');
	try {
		const raw = await fs.readFile(agentsMdPath, 'utf8');
		rules.push(parseRuleMarkdown(raw, agentsMdPath, true));
	} catch {
		// no AGENTS.md
	}

	// Load .ember/rules/*.md
	const rulesDir = path.join(workspaceRoot, '.ember', 'rules');
	try {
		const entries = await fs.readdir(rulesDir, { withFileTypes: true });
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) {
				continue;
			}
			const fullPath = path.join(rulesDir, entry.name);
			try {
				const raw = await fs.readFile(fullPath, 'utf8');
				rules.push(parseRuleMarkdown(raw, fullPath, false));
			} catch {
				// ignore unreadable rule
			}
		}
	} catch {
		// .ember/rules does not exist yet
	}

	return rules;
}

export async function createRuleFile(
	workspaceRoot: string,
	name: string,
	trigger: TriggerMode,
	body: string,
	globs: string[] = [],
): Promise<string> {
	const slug = name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'custom-rule';
	const rulesDir = path.join(workspaceRoot, '.ember', 'rules');
	const rulePath = path.join(rulesDir, `${slug}.md`);
	await fs.mkdir(rulesDir, { recursive: true });
	const lines = [
		'---',
		`name: ${name.trim()}`,
		`trigger: ${trigger}`,
	];
	if (globs.length > 0) {
		lines.push(`globs: [${globs.join(', ')}]`);
	}
	lines.push('---', '', body.trim(), '');
	await fs.writeFile(rulePath, lines.join('\n'), 'utf8');
	return rulePath;
}

export function selectRelevantRules(
	rules: RuleDefinition[],
	prompt: string,
	activeFilePath?: string,
): RuleDefinition[] {
	const lowerPrompt = prompt.toLowerCase();
	return rules.filter(rule => {
		if (rule.trigger === 'always_on') {
			return true;
		}
		if (rule.trigger === 'glob' && activeFilePath) {
			return rule.globs.some(g => globMatches(g, activeFilePath));
		}
		if (rule.trigger === 'model_decision') {
			const words = `${rule.name} ${rule.body.slice(0, 200)}`
				.toLowerCase()
				.split(/[^a-z0-9]+/)
				.filter(w => w.length >= 4);
			return words.some(w => lowerPrompt.includes(w));
		}
		return false;
	});
}
