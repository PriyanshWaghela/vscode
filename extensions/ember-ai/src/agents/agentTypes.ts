/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ProviderId } from '../types';

export type AgentStatus =
	| 'queued'
	| 'running'
	| 'waiting_approval'
	| 'paused'
	| 'done'
	| 'failed'
	| 'cancelled';

export type AgentRunMode = 'plan' | 'goal' | 'review' | 'verify' | 'skill' | 'workflow' | 'browser';

export type SubagentRole = 'planner' | 'coder' | 'reviewer' | 'tester' | 'security' | 'browser';

export type TriggerMode = 'manual' | 'always_on' | 'model_decision' | 'glob';

export type PermissionPreset = 'review' | 'auto' | 'turbo';

export interface SkillDefinition {
	id: string;
	name: string;
	description: string;
	trigger: TriggerMode;
	globs: string[];
	body: string;
	filePath: string;
	enabled: boolean;
}

export interface RuleDefinition {
	id: string;
	name: string;
	trigger: TriggerMode;
	globs: string[];
	body: string;
	filePath: string;
}

export interface WorkflowDefinition {
	id: string;
	name: string;
	description: string;
	steps: string[];
	rawBody: string;
	filePath: string;
}

export interface AgentCaps {
	maxRequestsPerRun: number;
	maxStepsPerRun: number;
	maxTokensPerRun: number;
	maxMinutesPerRun: number;
	maxParallelAgents: number;
}

export interface PendingApproval {
	id: string;
	runId: string;
	kind: 'write_file' | 'apply_patch' | 'run_command' | 'run_tests' | 'mcp_call' | 'browser_check';
	title: string;
	detail: string;
	filePath?: string;
	diffPreview?: string;
	command?: string;
	requestedBy: string;
	createdAt: number;
}

export interface ToolCallRecord {
	timestamp: string;
	agentRole: string;
	tool: string;
	argsSummary: string;
	decision: string;
	success: boolean;
	outputSummary: string;
}

export interface SubagentNode {
	id: string;
	role: SubagentRole;
	status: AgentStatus;
	task: string;
	requestsUsed: number;
	tokensUsed: number;
	startedAt: number;
	finishedAt?: number;
	summary?: string;
}

export interface ArtifactEntry {
	name: string;
	path: string;
}

export interface AgentRun {
	id: string;
	title: string;
	goal: string;
	mode: AgentRunMode;
	status: AgentStatus;
	currentStep: string;
	provider: ProviderId;
	model: string;
	requestsUsed: number;
	stepsUsed: number;
	tokensUsed: number;
	createdAt: number;
	startedAt?: number;
	finishedAt?: number;
	elapsedMs: number;
	error?: string;
	checkpointCreated: boolean;
	hasDiff: boolean;
	pendingApproval?: PendingApproval;
	subagents: SubagentNode[];
	artifacts: ArtifactEntry[];
	logs: string[];
}
