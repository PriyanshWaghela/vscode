/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface CommandPolicyConfig {
	allowedCommands: string[];
	blockedCommands: string[];
}

export interface CommandEvaluation {
	allowed: boolean;
	dangerous: boolean;
	allowlisted: boolean;
	requiresApproval: boolean;
	reason: string;
}

const DANGEROUS_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
	{ label: 'recursive root/home delete', regex: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+(?:\/|~|\*|\.\.)(?:\s|$)/i },
	{ label: 'windows recursive system delete', regex: /\b(?:rmdir|rd|del|erase)\b[^\r\n]*(?:\/s|\/q)[^\r\n]*(?:[a-z]:\\(?:\s|$|windows|users)|\\\*)/i },
	{ label: 'PowerShell recursive force remove on root/drive', regex: /\bRemove-Item\b[^\r\n]*-Recurse[^\r\n]*(?:[a-z]:\\(?:\s|$)|~|\/)/i },
	{ label: 'disk formatting/partitioning', regex: /\b(?:format\s+[a-z]:|mkfs(?:\.[a-z0-9]+)?|diskpart|fdisk|dd\s+if=)/i },
	{ label: 'system power/boot control', regex: /\b(?:shutdown|reboot|halt|bcdedit)\b/i },
	{ label: 'registry delete', regex: /\breg\s+delete\b/i },
	{ label: 'encoded PowerShell execution', regex: /\b(?:powershell|pwsh)\b[^\r\n]*-(?:enc|encodedcommand)\b/i },
	{ label: 'remote script pipe execution', regex: /\b(?:curl|wget|irm|iwr|Invoke-WebRequest|Invoke-RestMethod)\b[^\r\n]*(?:\||;\s*)\s*(?:sh|bash|zsh|pwsh|powershell|iex|Invoke-Expression)\b/i },
	{ label: 'fork bomb', regex: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/ },
	{ label: 'cipher wipe', regex: /\bcipher\s+\/w:/i },
];

function matchesRule(command: string, rule: string): boolean {
	const trimmedCmd = command.trim().toLowerCase();
	const trimmedRule = rule.trim().toLowerCase();
	if (!trimmedRule) {
		return false;
	}
	return trimmedCmd === trimmedRule || trimmedCmd.startsWith(`${trimmedRule} `) || trimmedCmd.includes(trimmedRule);
}

export function isDangerousCommand(command: string): { dangerous: boolean; label?: string } {
	for (const pattern of DANGEROUS_PATTERNS) {
		if (pattern.regex.test(command)) {
			return { dangerous: true, label: pattern.label };
		}
	}
	return { dangerous: false };
}

export function evaluateCommand(command: string, config: CommandPolicyConfig): CommandEvaluation {
	const trimmed = command.trim();
	if (!trimmed) {
		return {
			allowed: false,
			dangerous: false,
			allowlisted: false,
			requiresApproval: true,
			reason: 'Empty command is not allowed.',
		};
	}

	const danger = isDangerousCommand(trimmed);
	if (danger.dangerous) {
		return {
			allowed: false,
			dangerous: true,
			allowlisted: false,
			requiresApproval: true,
			reason: `Blocked dangerous command (${danger.label}).`,
		};
	}

	for (const blocked of config.blockedCommands) {
		if (matchesRule(trimmed, blocked)) {
			return {
				allowed: false,
				dangerous: false,
				allowlisted: false,
				requiresApproval: true,
				reason: `Command matches blockedCommands rule "${blocked}".`,
			};
		}
	}

	// Chained or piped shell constructs always require manual approval even if prefix is allowlisted
	const hasShellChaining = /[;&|`]|>\s*|<\s*|\$\(/.test(trimmed);
	const allowlisted = !hasShellChaining && config.allowedCommands.some(rule => matchesRule(trimmed, rule));

	return {
		allowed: true,
		dangerous: false,
		allowlisted,
		requiresApproval: !allowlisted,
		reason: allowlisted ? 'Command matches explicit allowlist.' : 'Command requires explicit user approval.',
	};
}
