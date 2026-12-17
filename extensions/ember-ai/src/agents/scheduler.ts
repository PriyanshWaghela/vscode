/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

export interface ScheduledTask {
	id: string;
	task: string;
	intervalMs: number;
	timer: ReturnType<typeof setInterval>;
	lastRunAt?: number;
}

export class AgentScheduler implements vscode.Disposable {
	private readonly tasks = new Map<string, ScheduledTask>();

	isEnabled(): boolean {
		return vscode.workspace.getConfiguration('ember-ai').get<boolean>('scheduler.enabled', false);
	}

	listTasks(): Array<{ id: string; task: string; intervalMs: number; lastRunAt?: number }> {
		return [...this.tasks.values()].map(t => ({
			id: t.id,
			task: t.task,
			intervalMs: t.intervalMs,
			lastRunAt: t.lastRunAt,
		}));
	}

	schedule(task: string, intervalMinutes: number, onTrigger: (task: string) => void): ScheduledTask {
		if (!this.isEnabled()) {
			throw new Error('Scheduler is disabled by default. Enable "ember-ai.scheduler.enabled" in Settings to run scheduled agent tasks while IDE is open.');
		}
		const intervalMs = Math.max(60_000, Math.round(intervalMinutes * 60_000));
		const id = `sched-${Date.now()}`;
		const entry: ScheduledTask = {
			id,
			task,
			intervalMs,
			timer: setInterval(() => {
				if (!this.isEnabled()) {
					return;
				}
				entry.lastRunAt = Date.now();
				onTrigger(task);
			}, intervalMs),
		};
		this.tasks.set(id, entry);
		return entry;
	}

	cancel(id: string): boolean {
		const found = this.tasks.get(id);
		if (!found) {
			return false;
		}
		clearInterval(found.timer);
		this.tasks.delete(id);
		return true;
	}

	dispose(): void {
		for (const t of this.tasks.values()) {
			clearInterval(t.timer);
		}
		this.tasks.clear();
	}
}
