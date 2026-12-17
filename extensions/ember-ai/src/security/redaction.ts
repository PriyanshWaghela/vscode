/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

const REDACTION_PATTERNS: ReadonlyArray<{ name: string; regex: RegExp; replacement: string }> = [
	{
		name: 'private-key',
		regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
		replacement: '[REDACTED:PRIVATE_KEY]',
	},
	{
		name: 'groq-key',
		regex: /\bgsk_[A-Za-z0-9]{16,}\b/g,
		replacement: '[REDACTED:GROQ_KEY]',
	},
	{
		name: 'openrouter-key',
		regex: /\bsk-or-v1-[A-Za-z0-9]{16,}\b/g,
		replacement: '[REDACTED:OPENROUTER_KEY]',
	},
	{
		name: 'github-token',
		regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
		replacement: '[REDACTED:GITHUB_TOKEN]',
	},
	{
		name: 'aws-key',
		regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
		replacement: '[REDACTED:AWS_KEY]',
	},
	{
		name: 'generic-sk-key',
		regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g,
		replacement: '[REDACTED:API_KEY]',
	},
	{
		name: 'bearer-token',
		regex: /(Authorization\s*:\s*Bearer\s+)[A-Za-z0-9._~+/-]{12,}=*/gi,
		replacement: '$1[REDACTED:BEARER_TOKEN]',
	},
	{
		name: 'jwt',
		regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
		replacement: '[REDACTED:JWT]',
	},
	{
		name: 'env-secret',
		regex: /^(\s*(?:export\s+)?[A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY)[A-Z0-9_]*\s*=\s*)(['"]?)([^\r\n'"]{6,})\2/gim,
		replacement: '$1[REDACTED:SECRET]',
	},
];

export interface RedactionResult {
	redacted: string;
	count: number;
	findings: string[];
}

export function redactText(input: string): RedactionResult {
	if (!input) {
		return { redacted: input, count: 0, findings: [] };
	}
	let output = input;
	let count = 0;
	const findings = new Set<string>();

	for (const rule of REDACTION_PATTERNS) {
		rule.regex.lastIndex = 0;
		output = output.replace(rule.regex, (...args) => {
			count += 1;
			findings.add(rule.name);
			if (rule.replacement.includes('$1') && typeof args[1] === 'string') {
				return rule.replacement.replace('$1', args[1]);
			}
			return rule.replacement;
		});
	}

	return {
		redacted: output,
		count,
		findings: [...findings],
	};
}
