/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { evaluateCommand } from '../security/commandPolicy';
import { PermissionPreset } from './agentTypes';

export interface PermissionPolicyConfig {
	preset: PermissionPreset;
	autoApplyWrites: boolean;
	allowedCommands: string[];
	blockedCommands: string[];
	workspaceTrusted: boolean;
	isSubagent?: boolean;
}

export type PermissionAction =
	| { kind: 'read' }
	| { kind: 'artifact' }
	| { kind: 'write'; filePath: string }
	| { kind: 'command'; command: string }
	| { kind: 'mcp'; server: string; tool: string }
	| { kind: 'browser'; url: string };

export interface PermissionDecision {
	decision: 'allow' | 'ask' | 'deny';
	reason: string;
}

export function evaluatePermission(action: PermissionAction, policy: PermissionPolicyConfig): PermissionDecision {
	if (!policy.workspaceTrusted && action.kind !== 'read') {
		return {
			decision: 'deny',
			reason: 'Workspace is untrusted. Writes, commands, MCP calls, and browser actions are blocked.',
		};
	}

	if (action.kind === 'read' || action.kind === 'artifact') {
		return { decision: 'allow', reason: 'Read/artifact operations are permitted.' };
	}

	if (action.kind === 'write') {
		// Subagents cannot approve their own destructive actions
		if (policy.isSubagent) {
			return { decision: 'ask', reason: 'Subagent file writes always require user diff approval.' };
		}
		if (policy.preset === 'turbo' && policy.autoApplyWrites) {
			return { decision: 'allow', reason: 'Turbo preset with autoApplyWrites enabled.' };
		}
		return { decision: 'ask', reason: 'File write requires diff preview + Accept/Reject approval.' };
	}

	if (action.kind === 'command') {
		const cmdEval = evaluateCommand(action.command, {
			allowedCommands: policy.allowedCommands,
			blockedCommands: policy.blockedCommands,
		});
		if (!cmdEval.allowed) {
			return { decision: 'deny', reason: cmdEval.reason };
		}
		if (policy.isSubagent) {
			return { decision: 'ask', reason: 'Subagent terminal commands require user approval.' };
		}
		if (cmdEval.allowlisted && !cmdEval.requiresApproval) {
			return { decision: 'allow', reason: cmdEval.reason };
		}
		return { decision: 'ask', reason: cmdEval.reason };
	}

	if (action.kind === 'mcp') {
		return { decision: 'ask', reason: `MCP tool call (${action.server}.${action.tool}) requires explicit user approval.` };
	}

	if (action.kind === 'browser') {
		return { decision: 'ask', reason: `Browser verification (${action.url}) requires explicit user approval.` };
	}

	return { decision: 'ask', reason: 'Action requires user approval.' };
}
