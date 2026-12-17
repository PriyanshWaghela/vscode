/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export type SlashCommandKind =
	| 'plan'
	| 'goal'
	| 'grill-me'
	| 'review'
	| 'verify'
	| 'browser'
	| 'schedule'
	| 'learn'
	| 'skill'
	| 'checkpoint'
	| 'rollback';

export interface ParsedSlashCommand {
	command: SlashCommandKind;
	arg: string;
	raw: string;
}

const SUPPORTED_COMMANDS = new Set<SlashCommandKind>([
	'plan',
	'goal',
	'grill-me',
	'review',
	'verify',
	'browser',
	'schedule',
	'learn',
	'skill',
	'checkpoint',
	'rollback',
]);

export function parseSlashCommand(input: string): ParsedSlashCommand | null {
	const trimmed = input.trim();
	if (!trimmed.startsWith('/')) {
		return null;
	}
	const match = trimmed.match(/^\/([a-zA-Z-]+)(?:\s+([\s\S]*))?$/);
	if (!match) {
		return null;
	}
	const cmd = match[1].toLowerCase() as SlashCommandKind;
	if (!SUPPORTED_COMMANDS.has(cmd)) {
		return null;
	}
	return {
		command: cmd,
		arg: (match[2] ?? '').trim(),
		raw: trimmed,
	};
}
