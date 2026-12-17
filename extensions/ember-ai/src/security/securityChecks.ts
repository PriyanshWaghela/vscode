/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { isDangerousCommand } from './commandPolicy';
import { redactText } from './redaction';

export interface SecurityAuditInput {
	permissionPreset: string;
	autoApplyWrites: boolean;
	maxRequestsPerRun: number;
	maxStepsPerRun: number;
	maxTokensPerRun: number;
	maxMinutesPerRun: number;
	maxParallelAgents: number;
	allowedCommands: string[];
	blockedCommands: string[];
	workspaceTrusted: boolean;
	checkpointEnabled: boolean;
}

export interface SecurityCheckItem {
	id: string;
	label: string;
	passed: boolean;
	severity: 'pass' | 'warn' | 'fail';
	detail: string;
}

export function runSecurityAudit(input: SecurityAuditInput): SecurityCheckItem[] {
	const redactionSample = redactText('gsk_exampleSecretToken1234567890');
	const redactionOk = redactionSample.count === 1 && !redactionSample.redacted.includes('exampleSecretToken');

	const dangerSample = isDangerousCommand('rm -rf /');
	const commandPolicyOk = dangerSample.dangerous;

	const dangerousAllowlisted = input.allowedCommands.filter(cmd => isDangerousCommand(cmd).dangerous);

	const capsValid =
		input.maxRequestsPerRun > 0 &&
		input.maxStepsPerRun > 0 &&
		input.maxTokensPerRun > 0 &&
		input.maxMinutesPerRun > 0 &&
		input.maxParallelAgents >= 1 &&
		input.maxParallelAgents <= 4;

	return [
		{
			id: 'permission-preset',
			label: 'Agent permission preset',
			passed: input.permissionPreset === 'review' || input.permissionPreset === 'auto',
			severity: input.permissionPreset === 'turbo' ? 'warn' : 'pass',
			detail:
				input.permissionPreset === 'turbo'
					? 'Preset is "turbo". Writes/commands still honor dangerous command blocks.'
					: `Preset is "${input.permissionPreset}" (safe default requires approval for writes/commands).`,
		},
		{
			id: 'auto-apply-writes',
			label: 'autoApplyWrites disabled by default',
			passed: !input.autoApplyWrites,
			severity: input.autoApplyWrites ? 'warn' : 'pass',
			detail: input.autoApplyWrites
				? 'autoApplyWrites is enabled; diffs may apply without interactive confirmation in turbo mode.'
				: 'autoApplyWrites is false (diff preview + Accept/Reject required).',
		},
		{
			id: 'max-caps',
			label: 'Agent quota & runtime caps configured',
			passed: capsValid,
			severity: capsValid ? 'pass' : 'fail',
			detail: `req=${input.maxRequestsPerRun}, steps=${input.maxStepsPerRun}, tokens=${input.maxTokensPerRun}, min=${input.maxMinutesPerRun}, parallel=${input.maxParallelAgents}`,
		},
		{
			id: 'checkpoint-before-edits',
			label: 'Checkpoint before edits',
			passed: input.checkpointEnabled,
			severity: input.checkpointEnabled ? 'pass' : 'fail',
			detail: input.checkpointEnabled
				? 'File backups under .ember/checkpoints/<runId>/ are created prior to any edit.'
				: 'Checkpoint system disabled.',
		},
		{
			id: 'command-policy',
			label: 'Command policy active',
			passed: commandPolicyOk,
			severity: commandPolicyOk ? 'pass' : 'fail',
			detail: commandPolicyOk
				? `Command policy blocks dangerous patterns; ${input.blockedCommands.length} custom blocked rule(s).`
				: 'Command policy self-test failed.',
		},
		{
			id: 'redaction',
			label: 'Secret redaction active',
			passed: redactionOk,
			severity: redactionOk ? 'pass' : 'fail',
			detail: redactionOk
				? 'Secrets (API keys, tokens, JWTs, PEM private keys, .env secrets) are redacted before AI calls & artifacts.'
				: 'Redaction self-test failed.',
		},
		{
			id: 'workspace-trust',
			label: 'Workspace trusted',
			passed: input.workspaceTrusted,
			severity: input.workspaceTrusted ? 'pass' : 'fail',
			detail: input.workspaceTrusted
				? 'Current workspace is trusted; agents may run with approval gates.'
				: 'Workspace is untrusted; agent writes, terminal commands, hooks, and MCP calls are blocked.',
		},
		{
			id: 'no-dangerous-auto-commands',
			label: 'No dangerous auto commands',
			passed: dangerousAllowlisted.length === 0,
			severity: dangerousAllowlisted.length === 0 ? 'pass' : 'fail',
			detail:
				dangerousAllowlisted.length === 0
					? 'No dangerous commands found in ember-ai.agents.allowedCommands.'
					: `Dangerous allowlisted command(s) detected: ${dangerousAllowlisted.join(', ')}`,
		},
	];
}

export function formatSecurityReportMarkdown(checks: SecurityCheckItem[]): string {
	const lines = [
		'# Ember IDE Security Check Report',
		'',
		`Generated: ${new Date().toISOString()}`,
		'',
		'| Check | Status | Details |',
		'| --- | --- | --- |',
	];
	for (const item of checks) {
		const status = item.severity === 'pass' ? 'PASS' : item.severity === 'warn' ? 'WARN' : 'FAIL';
		lines.push(`| ${item.label} | ${status} | ${item.detail.replace(/\|/g, '\\|')} |`);
	}
	lines.push('');
	return lines.join('\n');
}
