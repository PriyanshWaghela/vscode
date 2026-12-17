/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { GroqGateway } from '../groq';
import { SecurityAuditInput } from '../security/securityChecks';
import { AgentQueue } from './agentQueue';
import { AgentRuntime } from './agentRuntime';
import {
	AgentCaps,
	AgentRun,
	AgentRunMode,
	PendingApproval,
	PermissionPreset,
	SkillDefinition,
	TriggerMode,
} from './agentTypes';
import { ArtifactStore } from './artifactStore';
import { BrowserVerifier } from './browserVerifier';
import { CheckpointManager } from './checkpointManager';
import { HooksRunner } from './hooks';
import { McpClient } from './mcpClient';
import { PermissionPolicyConfig } from './permissions';
import { createRuleFile, loadWorkspaceRules, selectRelevantRules } from './ruleLoader';
import { AgentScheduler } from './scheduler';
import { createSkillFile, loadWorkspaceSkills, selectRelevantSkills, setSkillEnabled } from './skillLoader';
import { ToolRegistry } from './toolRegistry';
import { expandWorkflowVariables, loadWorkspaceWorkflows } from './workflowLoader';

interface RunControl {
	cts: vscode.CancellationTokenSource;
	paused: boolean;
	pauseResolvers: Array<() => void>;
	approvalResolver?: (approved: boolean) => void;
}

export class AgentManager implements vscode.Disposable {
	readonly artifacts = new ArtifactStore();
	readonly checkpoints = new CheckpointManager();
	readonly toolRegistry = new ToolRegistry(this.artifacts, this.checkpoints);
	readonly queue: AgentQueue;
	readonly runtime: AgentRuntime;
	readonly hooks = new HooksRunner(this.artifacts);
	readonly mcp = new McpClient();
	readonly browserVerifier = new BrowserVerifier(this.mcp, this.artifacts);
	readonly scheduler = new AgentScheduler();

	private readonly runs = new Map<string, AgentRun>();
	private readonly controls = new Map<string, RunControl>();
	private readonly changeEmitter = new vscode.EventEmitter<void>();
	readonly onDidChange = this.changeEmitter.event;

	constructor(private readonly gateway: GroqGateway) {
		const caps = this.getCaps();
		this.queue = new AgentQueue(caps.maxParallelAgents);
		this.runtime = new AgentRuntime({
			gateway: this.gateway,
			artifacts: this.artifacts,
			toolRegistry: this.toolRegistry,
			queue: this.queue,
		});
	}

	dispose(): void {
		for (const ctrl of this.controls.values()) {
			ctrl.cts.cancel();
			ctrl.cts.dispose();
			ctrl.approvalResolver?.(false);
		}
		this.scheduler.dispose();
		this.changeEmitter.dispose();
	}

	getWorkspaceRoot(): string | null {
		const folders = vscode.workspace.workspaceFolders;
		return folders && folders.length > 0 ? folders[0].uri.fsPath : null;
	}

	getCaps(): AgentCaps {
		const cfg = vscode.workspace.getConfiguration('ember-ai.agents');
		return {
			maxRequestsPerRun: Math.max(1, cfg.get<number>('maxRequestsPerRun', 10)),
			maxStepsPerRun: Math.max(1, cfg.get<number>('maxStepsPerRun', 20)),
			maxTokensPerRun: Math.max(500, cfg.get<number>('maxTokensPerRun', 20000)),
			maxMinutesPerRun: Math.max(1, cfg.get<number>('maxMinutesPerRun', 5)),
			maxParallelAgents: Math.max(1, Math.min(4, cfg.get<number>('maxParallelAgents', 2))),
		};
	}

	getPolicyConfig(): PermissionPolicyConfig {
		const cfg = vscode.workspace.getConfiguration('ember-ai.agents');
		const rawPreset = cfg.get<string>('permissionPreset', 'review');
		const preset: PermissionPreset =
			rawPreset === 'auto' || rawPreset === 'turbo' ? rawPreset : 'review';
		return {
			preset,
			autoApplyWrites: cfg.get<boolean>('autoApplyWrites', false),
			allowedCommands: cfg.get<string[]>('allowedCommands', []),
			blockedCommands: cfg.get<string[]>('blockedCommands', []),
			workspaceTrusted: vscode.workspace.isTrusted,
		};
	}

	getSecurityAuditInput(): SecurityAuditInput {
		const caps = this.getCaps();
		const policy = this.getPolicyConfig();
		return {
			permissionPreset: policy.preset,
			autoApplyWrites: policy.autoApplyWrites,
			maxRequestsPerRun: caps.maxRequestsPerRun,
			maxStepsPerRun: caps.maxStepsPerRun,
			maxTokensPerRun: caps.maxTokensPerRun,
			maxMinutesPerRun: caps.maxMinutesPerRun,
			maxParallelAgents: caps.maxParallelAgents,
			allowedCommands: policy.allowedCommands,
			blockedCommands: policy.blockedCommands,
			workspaceTrusted: policy.workspaceTrusted,
			checkpointEnabled: true,
		};
	}

	listRuns(): AgentRun[] {
		return [...this.runs.values()].sort((a, b) => b.createdAt - a.createdAt);
	}

	getRun(runId: string): AgentRun | undefined {
		return this.runs.get(runId);
	}

	private notify(): void {
		this.changeEmitter.fire();
	}

	async getSkills(): Promise<SkillDefinition[]> {
		const root = this.getWorkspaceRoot();
		return root ? loadWorkspaceSkills(root) : [];
	}

	async toggleSkill(skillId: string, enabled: boolean): Promise<void> {
		const root = this.getWorkspaceRoot();
		if (!root) {
			return;
		}
		await setSkillEnabled(root, skillId, enabled);
		this.notify();
	}

	async createSkill(name: string, description: string, trigger: TriggerMode, body: string): Promise<string> {
		const root = this.getWorkspaceRoot();
		if (!root) {
			throw new Error('Open a workspace folder before creating a skill.');
		}
		const p = await createSkillFile(root, name, description, trigger, body);
		this.notify();
		return p;
	}

	async createRule(name: string, trigger: TriggerMode, body: string): Promise<string> {
		const root = this.getWorkspaceRoot();
		if (!root) {
			throw new Error('Open a workspace folder before creating a rule.');
		}
		const p = await createRuleFile(root, name, trigger, body);
		this.notify();
		return p;
	}

	async getWorkflows() {
		const root = this.getWorkspaceRoot();
		return root ? loadWorkspaceWorkflows(root) : [];
	}

	async createAndStartRun(options: {
		title: string;
		goal: string;
		mode: AgentRunMode;
		explicitSkillName?: string;
		explicitWorkflowName?: string;
	}): Promise<AgentRun> {
		const workspaceRoot = this.getWorkspaceRoot();
		if (!workspaceRoot) {
			throw new Error('Open a workspace folder before starting an agent run.');
		}

		const caps = this.getCaps();
		this.queue.setMaxConcurrency(caps.maxParallelAgents);
		const provider = this.gateway.getActiveProvider();
		const model = vscode.workspace.getConfiguration('ember-ai').get<string>('model', 'auto');
		const runId = `run-${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 6)}`;

		const run: AgentRun = {
			id: runId,
			title: options.title,
			goal: options.goal,
			mode: options.mode,
			status: 'queued',
			currentStep: 'Queued',
			provider,
			model,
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

		const ctrl: RunControl = {
			cts: new vscode.CancellationTokenSource(),
			paused: false,
			pauseResolvers: [],
		};

		this.runs.set(runId, run);
		this.controls.set(runId, ctrl);
		this.notify();

		const activeEditor = vscode.window.activeTextEditor;
		const activeFilePath = activeEditor?.document.uri.fsPath;
		const selectionText = activeEditor && !activeEditor.selection.isEmpty
			? activeEditor.document.getText(activeEditor.selection)
			: '';

		let resolvedGoal = options.goal;
		if (options.explicitWorkflowName) {
			const wfName = options.explicitWorkflowName;
			const workflows = await loadWorkspaceWorkflows(workspaceRoot);
			const wf = workflows.find(w => w.id === wfName.toLowerCase() || w.name.toLowerCase() === wfName.toLowerCase());
			if (!wf) {
				throw new Error(`Workflow "${wfName}" not found in .ember/workflows/.`);
			}
			const expanded = expandWorkflowVariables(wf.rawBody, {
				workspace: workspaceRoot,
				file: activeFilePath ?? '',
				selection: selectionText,
			});
			resolvedGoal = `Workflow "${wf.name}" steps:\n${expanded}`;
			run.goal = resolvedGoal;
		}

		// Collect relevant rules and skills
		const allRules = await loadWorkspaceRules(workspaceRoot);
		const activeRules = selectRelevantRules(allRules, resolvedGoal, activeFilePath);
		const allSkills = await loadWorkspaceSkills(workspaceRoot);
		const activeSkills = selectRelevantSkills(allSkills, resolvedGoal, activeFilePath);
		if (options.explicitSkillName) {
			const target = allSkills.find(
				s => s.id === options.explicitSkillName?.toLowerCase() || s.name.toLowerCase() === options.explicitSkillName?.toLowerCase()
			);
			if (!target) {
				throw new Error(`Skill "${options.explicitSkillName}" not found in .ember/skills/.`);
			}
			if (!activeSkills.some(s => s.id === target.id)) {
				activeSkills.push(target);
			}
		}

		const contextParts: string[] = [
			`Workspace Root: ${workspaceRoot}`,
			activeFilePath ? `Active File: ${activeFilePath}` : 'Active File: none',
		];
		if (activeRules.length > 0) {
			contextParts.push('Active Rules:\n' + activeRules.map(r => `## Rule: ${r.name}\n${r.body}`).join('\n\n'));
		}
		if (activeSkills.length > 0) {
			contextParts.push('Active Skills:\n' + activeSkills.map(s => `## Skill: ${s.name}\n${s.body}`).join('\n\n'));
		}
		const injectedContext = contextParts.join('\n\n');

		const waitIfPaused = async () => {
			if (!ctrl.paused || ctrl.cts.token.isCancellationRequested) {
				return;
			}
			run.status = 'paused';
			this.notify();
			await new Promise<void>(resolve => ctrl.pauseResolvers.push(resolve));
			if (!ctrl.cts.token.isCancellationRequested) {
				run.status = 'running';
				this.notify();
			}
		};

		const requestApproval = async (approvalData: Omit<PendingApproval, 'id' | 'runId' | 'createdAt'>): Promise<boolean> => {
			if (ctrl.cts.token.isCancellationRequested) {
				return false;
			}
			const pending: PendingApproval = {
				...approvalData,
				id: `appr-${Date.now()}`,
				runId,
				createdAt: Date.now(),
			};
			run.pendingApproval = pending;
			run.status = 'waiting_approval';
			run.currentStep = `Waiting approval: ${pending.title}`;
			this.notify();

			// Also show a non-blocking notification shortcut in VS Code
			void vscode.window.showInformationMessage(
				`Ember Agent "${run.title}" requests approval: ${pending.title}`,
				'Accept',
				'Reject'
			).then(choice => {
				if (choice === 'Accept') {
					this.resolveApproval(runId, true);
				} else if (choice === 'Reject') {
					this.resolveApproval(runId, false);
				}
			});

			return new Promise<boolean>(resolve => {
				ctrl.approvalResolver = (approved: boolean) => {
					ctrl.approvalResolver = undefined;
					run.pendingApproval = undefined;
					if (!ctrl.cts.token.isCancellationRequested) {
						run.status = 'running';
					}
					this.notify();
					resolve(approved);
				};
			});
		};

		// Launch run inside concurrency-limited queue
		void this.queue.run(async () => {
			const policy = this.getPolicyConfig();
			const beforeLogs = await this.hooks.runHook(
				'beforeRun',
				workspaceRoot,
				runId,
				policy.allowedCommands,
				policy.blockedCommands,
				policy.workspaceTrusted,
			);
			run.logs.push(...beforeLogs);

			await this.runtime.execute({
				run,
				workspaceRoot,
				caps,
				injectedContext,
				token: ctrl.cts.token,
				waitIfPaused,
				onUpdate: () => this.notify(),
				toolCtx: {
					runId,
					agentRole: 'orchestrator',
					workspaceRoot,
					policy,
					securityAuditInput: this.getSecurityAuditInput(),
					requestApproval,
					onCheckpointCreated: () => {
						run.checkpointCreated = true;
						this.notify();
					},
					onDiffWritten: () => {
						run.hasDiff = true;
						this.notify();
					},
					onTaskListUpdated: () => this.notify(),
					onMcpCall: (server, tool, args) => this.mcp.callTool(workspaceRoot, server, tool, args),
					onBrowserCheck: (url, targetRunId) => this.browserVerifier.verifyUrl(workspaceRoot, targetRunId, url),
				},
			});

			const afterLogs = await this.hooks.runHook(
				'afterRun',
				workspaceRoot,
				runId,
				policy.allowedCommands,
				policy.blockedCommands,
				policy.workspaceTrusted,
			);
			run.logs.push(...afterLogs);
			run.artifacts = await this.artifacts.listArtifacts(workspaceRoot, runId);
			this.notify();
		});

		return run;
	}

	resolveApproval(runId: string, approved: boolean): void {
		const ctrl = this.controls.get(runId);
		if (ctrl?.approvalResolver) {
			ctrl.approvalResolver(approved);
		}
	}

	pauseRun(runId: string): void {
		const ctrl = this.controls.get(runId);
		const run = this.runs.get(runId);
		if (ctrl && run && run.status === 'running') {
			ctrl.paused = true;
			run.status = 'paused';
			this.notify();
		}
	}

	resumeRun(runId: string): void {
		const ctrl = this.controls.get(runId);
		if (ctrl && ctrl.paused) {
			ctrl.paused = false;
			const resolvers = ctrl.pauseResolvers.splice(0);
			for (const r of resolvers) {
				r();
			}
			this.notify();
		}
	}

	stopRun(runId: string): void {
		const ctrl = this.controls.get(runId);
		const run = this.runs.get(runId);
		if (!ctrl || !run) {
			return;
		}
		ctrl.cts.cancel();
		ctrl.approvalResolver?.(false);
		if (ctrl.paused) {
			ctrl.paused = false;
			for (const r of ctrl.pauseResolvers.splice(0)) {
				r();
			}
		}
		if (run.status === 'queued' || run.status === 'paused' || run.status === 'waiting_approval') {
			run.status = 'cancelled';
			run.finishedAt = Date.now();
			this.notify();
		}
	}

	async retryRun(runId: string): Promise<AgentRun | undefined> {
		const prev = this.runs.get(runId);
		if (!prev) {
			return undefined;
		}
		return this.createAndStartRun({
			title: `${prev.title} (Retry)`,
			goal: prev.goal,
			mode: prev.mode,
		});
	}

	async rollbackRun(runId: string): Promise<{ restoredFiles: string[]; removedFiles: string[] }> {
		const root = this.getWorkspaceRoot();
		if (!root) {
			throw new Error('No workspace folder open.');
		}
		const res = await this.checkpoints.rollbackRun(root, runId);
		const run = this.runs.get(runId);
		if (run) {
			run.logs.push(`Rolled back checkpoint: restored ${res.restoredFiles.length}, removed ${res.removedFiles.length}.`);
		}
		this.notify();
		return res;
	}
}
