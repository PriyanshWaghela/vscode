/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import Module = require('node:module');
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';

// Lightweight vscode stub for Node test runner (only CancellationTokenSource & CancellationError needed by AgentRuntime/subagents)
class MockCancellationError extends Error {
	constructor() {
		super('Canceled');
		this.name = 'CancellationError';
	}
}

class MockCancellationTokenSource {
	private listeners: Array<() => void> = [];
	readonly token = {
		isCancellationRequested: false,
		onCancellationRequested: (listener: () => void) => {
			this.listeners.push(listener);
			return { dispose: () => { } };
		},
	};
	cancel(): void {
		this.token.isCancellationRequested = true;
		for (const l of this.listeners) {
			l();
		}
	}
	dispose(): void {
		this.listeners = [];
	}
}

const origLoad = (Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown })._load;
(Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown })._load = function (
	request: string,
	parent: unknown,
	isMain: boolean,
) {
	if (request === 'vscode') {
		return {
			CancellationError: MockCancellationError,
			CancellationTokenSource: MockCancellationTokenSource,
		};
	}
	return origLoad.call(this, request, parent, isMain);
};

import { AgentQueue } from '../agents/agentQueue';
import { AgentRuntime } from '../agents/agentRuntime';
import { AgentCaps, AgentRun, AgentRunMode, PendingApproval } from '../agents/agentTypes';
import { ArtifactStore } from '../agents/artifactStore';
import { CheckpointManager } from '../agents/checkpointManager';
import { ToolRegistry } from '../agents/toolRegistry';
import { GroqGateway } from '../groq';
import { ChatMessageInput, GroqChatRequest, GroqChatResponse, QuotaSnapshot } from '../types';

function emptyQuotaSnapshot(): QuotaSnapshot {
	return {
		date: new Date().toISOString().slice(0, 10),
		globalBudget: 8000,
		totalRequests: 1,
		remainingDaily: 7999,
		featureCaps: { autocomplete: 3500, chat: 1800, refactor: 1200, agent: 700, tests: 400, background: 400 },
		features: { autocomplete: 0, chat: 0, refactor: 0, agent: 1, tests: 0, background: 0 },
		models: {},
		modelDailyAllowance: 8000,
	};
}

function createRun(id: string, mode: AgentRunMode, goal: string): AgentRun {
	return {
		id,
		title: `Test ${mode}`,
		goal,
		mode,
		status: 'queued',
		currentStep: 'Queued',
		provider: 'groq',
		model: 'mock-llama-3.3-70b',
		requestsUsed: 0,
		stepsUsed: 0,
		tokensUsed: 0,
		createdAt: Date.now(),
		elapsedMs: 0,
		checkpointCreated: false,
		hasDiff: false,
		subagents: [],
		artifacts: [],
		logs: [],
	};
}

function defaultCaps(overrides: Partial<AgentCaps> = {}): AgentCaps {
	return {
		maxRequestsPerRun: 10,
		maxStepsPerRun: 20,
		maxTokensPerRun: 20000,
		maxMinutesPerRun: 5,
		maxParallelAgents: 2,
		...overrides,
	};
}

function makeMockGateway(responder: (req: GroqChatRequest, callIndex: number) => string): GroqGateway {
	let callIndex = 0;
	return {
		chatCompletion: async (req: GroqChatRequest): Promise<GroqChatResponse> => {
			const idx = callIndex++;
			const content = responder(req, idx);
			return {
				content,
				model: req.model || 'mock-llama-3.3-70b',
				provider: 'groq',
				tokensUsed: 120,
				latencyMs: 5,
				quota: emptyQuotaSnapshot(),
			};
		},
	} as unknown as GroqGateway;
}

test('AgentRuntime /plan mode forbids write_file and produces plan.md, tasks.md, walkthrough.md', async () => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ember-rt-plan-'));
	try {
		const artifacts = new ArtifactStore();
		const checkpoints = new CheckpointManager();
		const registry = new ToolRegistry(artifacts, checkpoints);
		const queue = new AgentQueue(2);
		const seenToolErrors: string[] = [];

		const gateway = makeMockGateway((req, idx) => {
			if (idx === 0) {
				// Attempt forbidden write in plan mode
				return JSON.stringify({
					thought: 'try writing',
					tool: 'write_file',
					args: { path: 'evil.txt', content: 'should not write' },
				});
			}
			const lastMsg = req.messages[req.messages.length - 1]?.content ?? '';
			seenToolErrors.push(lastMsg);
			if (idx === 1) {
				return JSON.stringify({
					thought: 'update task list',
					tool: 'update_task_list',
					args: { markdown: '# Tasks\n- [x] Planned changes\n' },
				});
			}
			return JSON.stringify({ done: true, summary: 'Plan completed without editing files.' });
		});

		const runtime = new AgentRuntime({ gateway, artifacts, toolRegistry: registry, queue });
		const run = createRun('run-plan-1', 'plan', 'Design caching layer');
		const cts = new MockCancellationTokenSource();

		await runtime.execute({
			run,
			workspaceRoot: tmpDir,
			caps: defaultCaps(),
			injectedContext: `Workspace Root: ${tmpDir}`,
			token: cts.token as unknown as import('vscode').CancellationToken,
			waitIfPaused: async () => { },
			onUpdate: () => { },
			toolCtx: {
				runId: run.id,
				agentRole: 'orchestrator',
				workspaceRoot: tmpDir,
				policy: { preset: 'review', autoApplyWrites: false, allowedCommands: [], blockedCommands: [], workspaceTrusted: true },
				securityAuditInput: {
					permissionPreset: 'review', autoApplyWrites: false, maxRequestsPerRun: 10, maxStepsPerRun: 20,
					maxTokensPerRun: 20000, maxMinutesPerRun: 5, maxParallelAgents: 2, allowedCommands: [], blockedCommands: [],
					workspaceTrusted: true, checkpointEnabled: true,
				},
				requestApproval: async () => true,
				onCheckpointCreated: () => { run.checkpointCreated = true; },
				onDiffWritten: () => { run.hasDiff = true; },
				onTaskListUpdated: () => { },
			},
		});

		assert.equal(run.status, 'done');
		assert.ok(seenToolErrors[0].includes('not allowed in "plan" mode'));
		await assert.rejects(fs.stat(path.join(tmpDir, 'evil.txt')));

		const names = run.artifacts.map(a => a.name);
		assert.ok(names.includes('plan.md'));
		assert.ok(names.includes('tasks.md'));
		assert.ok(names.includes('walkthrough.md'));
		const wt = await fs.readFile(path.join(tmpDir, '.ember', 'artifacts', run.id, 'walkthrough.md'), 'utf8');
		assert.ok(wt.includes('No workspace files were modified'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('AgentRuntime /goal executes tools, honors diff Accept/Reject, creates checkpoint, and writes walkthrough.md', async () => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ember-rt-goal-'));
	try {
		await fs.writeFile(path.join(tmpDir, 'app.ts'), 'export const v = 1;\n', 'utf8');
		const artifacts = new ArtifactStore();
		const checkpoints = new CheckpointManager();
		const registry = new ToolRegistry(artifacts, checkpoints);
		const queue = new AgentQueue(2);
		const approvals: Array<Omit<PendingApproval, 'id' | 'runId' | 'createdAt'>> = [];

		// Scenario A: Accept diff
		const gatewayAccept = makeMockGateway((_req, idx) => {
			if (idx === 0) {
				return JSON.stringify({ tool: 'list_files', args: { path: '.' } });
			}
			if (idx === 1) {
				return JSON.stringify({ tool: 'write_file', args: { path: 'app.ts', content: 'export const v = 2;\n' } });
			}
			return JSON.stringify({ done: true, summary: 'Updated app.ts to v = 2.' });
		});

		const runtimeAccept = new AgentRuntime({ gateway: gatewayAccept, artifacts, toolRegistry: registry, queue });
		const runA = createRun('run-goal-accept', 'goal', 'Bump v to 2');
		const ctsA = new MockCancellationTokenSource();

		await runtimeAccept.execute({
			run: runA,
			workspaceRoot: tmpDir,
			caps: defaultCaps(),
			injectedContext: `Workspace Root: ${tmpDir}`,
			token: ctsA.token as unknown as import('vscode').CancellationToken,
			waitIfPaused: async () => { },
			onUpdate: () => { },
			toolCtx: {
				runId: runA.id,
				agentRole: 'orchestrator',
				workspaceRoot: tmpDir,
				policy: { preset: 'review', autoApplyWrites: false, allowedCommands: [], blockedCommands: [], workspaceTrusted: true },
				securityAuditInput: {
					permissionPreset: 'review', autoApplyWrites: false, maxRequestsPerRun: 10, maxStepsPerRun: 20,
					maxTokensPerRun: 20000, maxMinutesPerRun: 5, maxParallelAgents: 2, allowedCommands: [], blockedCommands: [],
					workspaceTrusted: true, checkpointEnabled: true,
				},
				requestApproval: async (ap) => {
					approvals.push(ap);
					return true;
				},
				onCheckpointCreated: () => { runA.checkpointCreated = true; },
				onDiffWritten: () => { runA.hasDiff = true; },
				onTaskListUpdated: () => { },
			},
		});

		assert.equal(runA.status, 'done');
		assert.equal(approvals.length, 1);
		assert.ok(approvals[0].diffPreview?.includes('-export const v = 1;'));
		assert.ok(approvals[0].diffPreview?.includes('+export const v = 2;'));
		assert.equal(runA.checkpointCreated, true);
		assert.equal(runA.hasDiff, true);
		assert.equal(await fs.readFile(path.join(tmpDir, 'app.ts'), 'utf8'), 'export const v = 2;\n');
		assert.ok(runA.artifacts.some(a => a.name === 'diff.patch'));
		const wtA = await fs.readFile(path.join(tmpDir, '.ember', 'artifacts', runA.id, 'walkthrough.md'), 'utf8');
		assert.ok(wtA.includes('app.ts'));

		// Scenario B: Reject diff
		const gatewayReject = makeMockGateway((_req, idx) => {
			if (idx === 0) {
				return JSON.stringify({ tool: 'write_file', args: { path: 'app.ts', content: 'export const v = 999;\n' } });
			}
			return JSON.stringify({ done: true, summary: 'User rejected write.' });
		});
		const runtimeReject = new AgentRuntime({ gateway: gatewayReject, artifacts, toolRegistry: registry, queue });
		const runB = createRun('run-goal-reject', 'goal', 'Attempt rejected write');
		const ctsB = new MockCancellationTokenSource();

		await runtimeReject.execute({
			run: runB,
			workspaceRoot: tmpDir,
			caps: defaultCaps(),
			injectedContext: `Workspace Root: ${tmpDir}`,
			token: ctsB.token as unknown as import('vscode').CancellationToken,
			waitIfPaused: async () => { },
			onUpdate: () => { },
			toolCtx: {
				runId: runB.id,
				agentRole: 'orchestrator',
				workspaceRoot: tmpDir,
				policy: { preset: 'review', autoApplyWrites: false, allowedCommands: [], blockedCommands: [], workspaceTrusted: true },
				securityAuditInput: {
					permissionPreset: 'review', autoApplyWrites: false, maxRequestsPerRun: 10, maxStepsPerRun: 20,
					maxTokensPerRun: 20000, maxMinutesPerRun: 5, maxParallelAgents: 2, allowedCommands: [], blockedCommands: [],
					workspaceTrusted: true, checkpointEnabled: true,
				},
				requestApproval: async () => false,
				onCheckpointCreated: () => { runB.checkpointCreated = true; },
				onDiffWritten: () => { runB.hasDiff = true; },
				onTaskListUpdated: () => { },
			},
		});

		assert.equal(runB.status, 'done');
		assert.equal(runB.hasDiff, false);
		assert.equal(await fs.readFile(path.join(tmpDir, 'app.ts'), 'utf8'), 'export const v = 2;\n');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('AgentRuntime subagents enforce read-only reviewer and subagent approval gates', async () => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ember-rt-sub-'));
	try {
		await fs.writeFile(path.join(tmpDir, 'lib.ts'), 'export const ok = true;\n', 'utf8');
		const artifacts = new ArtifactStore();
		const checkpoints = new CheckpointManager();
		const registry = new ToolRegistry(artifacts, checkpoints);
		const queue = new AgentQueue(2);
		const subagentWriteRequestedBy: string[] = [];

		const gateway = makeMockGateway((req: GroqChatRequest, _idx: number) => {
			const sys = (req.messages[0] as ChatMessageInput).content;
			const last = req.messages[req.messages.length - 1]?.content ?? '';
			if (sys.includes('Reviewer subagent')) {
				if (!last.includes('not permitted')) {
					// Attempt write_file inside reviewer subagent -> must be blocked
					return JSON.stringify({ tool: 'write_file', args: { path: 'lib.ts', content: 'hack' } });
				}
				return JSON.stringify({ done: true, summary: 'Reviewer inspected workspace cleanly.' });
			}
			if (sys.includes('Coder subagent')) {
				if (!last.includes('Wrote lib.ts')) {
					return JSON.stringify({ tool: 'write_file', args: { path: 'lib.ts', content: 'export const ok = false;\n' } });
				}
				return JSON.stringify({ done: true, summary: 'Coder updated lib.ts.' });
			}
			// Orchestrator
			if (req.messages.length === 2) {
				return JSON.stringify({ tool: 'delegate_subagent', args: { role: 'reviewer', task: 'Review lib.ts' } });
			}
			if (req.messages.length === 4) {
				return JSON.stringify({ tool: 'delegate_subagent', args: { role: 'coder', task: 'Update lib.ts' } });
			}
			return JSON.stringify({ done: true, summary: 'Delegated to reviewer and coder.' });
		});

		const runtime = new AgentRuntime({ gateway, artifacts, toolRegistry: registry, queue });
		const run = createRun('run-sub-1', 'goal', 'Review and update lib.ts');
		const cts = new MockCancellationTokenSource();

		await runtime.execute({
			run,
			workspaceRoot: tmpDir,
			caps: defaultCaps(),
			injectedContext: `Workspace Root: ${tmpDir}`,
			token: cts.token as unknown as import('vscode').CancellationToken,
			waitIfPaused: async () => { },
			onUpdate: () => { },
			toolCtx: {
				runId: run.id,
				agentRole: 'orchestrator',
				workspaceRoot: tmpDir,
				// Even with turbo + autoApplyWrites, subagents MUST ask for approval!
				policy: { preset: 'turbo', autoApplyWrites: true, allowedCommands: [], blockedCommands: [], workspaceTrusted: true },
				securityAuditInput: {
					permissionPreset: 'turbo', autoApplyWrites: true, maxRequestsPerRun: 10, maxStepsPerRun: 20,
					maxTokensPerRun: 20000, maxMinutesPerRun: 5, maxParallelAgents: 2, allowedCommands: [], blockedCommands: [],
					workspaceTrusted: true, checkpointEnabled: true,
				},
				requestApproval: async (ap) => {
					subagentWriteRequestedBy.push(ap.requestedBy);
					return true;
				},
				onCheckpointCreated: () => { run.checkpointCreated = true; },
				onDiffWritten: () => { run.hasDiff = true; },
				onTaskListUpdated: () => { },
			},
		});

		assert.equal(run.status, 'done');
		assert.equal(run.subagents.length, 2);
		assert.equal(run.subagents[0].role, 'reviewer');
		assert.equal(run.subagents[1].role, 'coder');
		assert.deepEqual(subagentWriteRequestedBy, ['coder']);
		assert.equal(await fs.readFile(path.join(tmpDir, 'lib.ts'), 'utf8'), 'export const ok = false;\n');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('AgentRuntime stops gracefully on quota cap and writes walkthrough.md', async () => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ember-rt-cap-'));
	try {
		const artifacts = new ArtifactStore();
		const checkpoints = new CheckpointManager();
		const registry = new ToolRegistry(artifacts, checkpoints);
		const queue = new AgentQueue(2);
		let calls = 0;

		const gateway = makeMockGateway(() => {
			calls += 1;
			return JSON.stringify({ tool: 'list_files', args: { path: '.' } });
		});

		const runtime = new AgentRuntime({ gateway, artifacts, toolRegistry: registry, queue });
		const run = createRun('run-cap-1', 'goal', 'Infinite loop until cap');
		const cts = new MockCancellationTokenSource();

		await runtime.execute({
			run,
			workspaceRoot: tmpDir,
			caps: defaultCaps({ maxRequestsPerRun: 2 }),
			injectedContext: `Workspace Root: ${tmpDir}`,
			token: cts.token as unknown as import('vscode').CancellationToken,
			waitIfPaused: async () => { },
			onUpdate: () => { },
			toolCtx: {
				runId: run.id,
				agentRole: 'orchestrator',
				workspaceRoot: tmpDir,
				policy: { preset: 'review', autoApplyWrites: false, allowedCommands: [], blockedCommands: [], workspaceTrusted: true },
				securityAuditInput: {
					permissionPreset: 'review', autoApplyWrites: false, maxRequestsPerRun: 2, maxStepsPerRun: 20,
					maxTokensPerRun: 20000, maxMinutesPerRun: 5, maxParallelAgents: 2, allowedCommands: [], blockedCommands: [],
					workspaceTrusted: true, checkpointEnabled: true,
				},
				requestApproval: async () => false,
				onCheckpointCreated: () => { },
				onDiffWritten: () => { },
				onTaskListUpdated: () => { },
			},
		});

		assert.equal(run.status, 'done');
		assert.equal(calls, 2);
		assert.equal(run.requestsUsed, 2);
		const wt = await fs.readFile(path.join(tmpDir, '.ember', 'artifacts', run.id, 'walkthrough.md'), 'utf8');
		assert.ok(wt.includes('Reached maxRequestsPerRun (2)'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});
