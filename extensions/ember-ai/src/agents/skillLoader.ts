/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { SkillDefinition, TriggerMode } from './agentTypes';

const VALID_TRIGGERS = new Set<TriggerMode>(['manual', 'always_on', 'model_decision', 'glob']);

export function parseFrontmatter(content: string): { meta: Record<string, string | string[]>; body: string } {
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) {
		return { meta: {}, body: content.trim() };
	}
	const rawYaml = match[1];
	const body = match[2].trim();
	const meta: Record<string, string | string[]> = {};
	let currentArrayKey: string | null = null;

	for (const line of rawYaml.split(/\r?\n/)) {
		const arrayItem = line.match(/^\s*-\s+(.+)$/);
		if (arrayItem && currentArrayKey) {
			const existing = meta[currentArrayKey];
			const val = arrayItem[1].trim().replace(/^['"]|['"]$/g, '');
			if (Array.isArray(existing)) {
				existing.push(val);
			} else {
				meta[currentArrayKey] = [val];
			}
			continue;
		}
		currentArrayKey = null;
		const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
		if (!kv) {
			continue;
		}
		const key = kv[1].trim();
		const rawVal = kv[2].trim();
		if (!rawVal) {
			meta[key] = [];
			currentArrayKey = key;
		} else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
			meta[key] = rawVal
				.slice(1, -1)
				.split(',')
				.map(s => s.trim().replace(/^['"]|['"]$/g, ''))
				.filter(Boolean);
		} else {
			meta[key] = rawVal.replace(/^['"]|['"]$/g, '');
		}
	}

	return { meta, body };
}

export function globMatches(pattern: string, targetPath: string): boolean {
	const normTarget = targetPath.replace(/\\/g, '/').toLowerCase();
	const normPattern = pattern.replace(/\\/g, '/').toLowerCase();
	const escaped = normPattern
		.replace(/[.+^${}()|[\]\\]/g, '\\$&')
		.replace(/\*\*/g, '::DOUBLE_STAR::')
		.replace(/\*/g, '[^/]*')
		.replace(/::DOUBLE_STAR::/g, '.*');
	const regex = new RegExp(`(?:^|/)${escaped}$`);
	return regex.test(normTarget);
}

export function parseSkillMarkdown(content: string, filePath: string, enabled = true): SkillDefinition {
	const { meta, body } = parseFrontmatter(content);
	const fallbackName = path.basename(path.dirname(filePath)) || 'untitled-skill';
	const name = typeof meta.name === 'string' && meta.name ? meta.name : fallbackName;
	const description = typeof meta.description === 'string' ? meta.description : '';
	const rawTrigger = typeof meta.trigger === 'string' ? meta.trigger : 'manual';
	const trigger: TriggerMode = VALID_TRIGGERS.has(rawTrigger as TriggerMode)
		? (rawTrigger as TriggerMode)
		: 'manual';
	const globs = Array.isArray(meta.globs)
		? meta.globs
		: typeof meta.globs === 'string'
			? meta.globs.split(',').map(s => s.trim()).filter(Boolean)
			: [];

	return {
		id: name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
		name,
		description,
		trigger,
		globs,
		body,
		filePath,
		enabled,
	};
}

export async function loadDisabledSkillIds(workspaceRoot: string): Promise<Set<string>> {
	const configPath = path.join(workspaceRoot, '.ember', 'agents.json');
	try {
		const raw = await fs.readFile(configPath, 'utf8');
		const parsed = JSON.parse(raw) as { disabledSkills?: string[] };
		return new Set(Array.isArray(parsed.disabledSkills) ? parsed.disabledSkills : []);
	} catch {
		return new Set();
	}
}

export async function setSkillEnabled(workspaceRoot: string, skillId: string, enabled: boolean): Promise<void> {
	const emberDir = path.join(workspaceRoot, '.ember');
	const configPath = path.join(emberDir, 'agents.json');
	let data: Record<string, unknown> = {};
	try {
		const raw = await fs.readFile(configPath, 'utf8');
		data = JSON.parse(raw) as Record<string, unknown>;
	} catch {
		// create fresh
	}
	const disabled = new Set(Array.isArray(data.disabledSkills) ? (data.disabledSkills as string[]) : []);
	if (enabled) {
		disabled.delete(skillId);
	} else {
		disabled.add(skillId);
	}
	data.disabledSkills = [...disabled];
	await fs.mkdir(emberDir, { recursive: true });
	await fs.writeFile(configPath, JSON.stringify(data, null, 2), 'utf8');
}

export async function loadWorkspaceSkills(workspaceRoot: string): Promise<SkillDefinition[]> {
	const skillsDir = path.join(workspaceRoot, '.ember', 'skills');
	const disabled = await loadDisabledSkillIds(workspaceRoot);
	const results: SkillDefinition[] = [];
	try {
		const entries = await fs.readdir(skillsDir, { withFileTypes: true });
		for (const entry of entries) {
			if (!entry.isDirectory()) {
				continue;
			}
			const skillFile = path.join(skillsDir, entry.name, 'SKILL.md');
			try {
				const raw = await fs.readFile(skillFile, 'utf8');
				const parsed = parseSkillMarkdown(raw, skillFile, true);
				parsed.enabled = !disabled.has(parsed.id) && !disabled.has(parsed.name);
				results.push(parsed);
			} catch {
				// skip directories without SKILL.md
			}
		}
	} catch {
		// .ember/skills does not exist yet
	}
	return results.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createSkillFile(
	workspaceRoot: string,
	name: string,
	description: string,
	trigger: TriggerMode,
	body: string,
	globs: string[] = [],
): Promise<string> {
	const slug = name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'custom-skill';
	const skillDir = path.join(workspaceRoot, '.ember', 'skills', slug);
	const skillPath = path.join(skillDir, 'SKILL.md');
	await fs.mkdir(skillDir, { recursive: true });
	const lines = [
		'---',
		`name: ${name.trim()}`,
		`description: ${description.trim()}`,
		`trigger: ${trigger}`,
	];
	if (globs.length > 0) {
		lines.push(`globs: [${globs.join(', ')}]`);
	}
	lines.push('---', '', body.trim(), '');
	await fs.writeFile(skillPath, lines.join('\n'), 'utf8');
	return skillPath;
}

export function selectRelevantSkills(
	skills: SkillDefinition[],
	prompt: string,
	activeFilePath?: string,
): SkillDefinition[] {
	const lowerPrompt = prompt.toLowerCase();
	return skills.filter(skill => {
		if (!skill.enabled) {
			return false;
		}
		if (skill.trigger === 'always_on') {
			return true;
		}
		if (skill.trigger === 'glob' && activeFilePath) {
			return skill.globs.some(g => globMatches(g, activeFilePath));
		}
		if (skill.trigger === 'model_decision') {
			const keywords = `${skill.name} ${skill.description}`
				.toLowerCase()
				.split(/[^a-z0-9]+/)
				.filter(w => w.length >= 4);
			return keywords.some(word => lowerPrompt.includes(word));
		}
		return false;
	});
}
