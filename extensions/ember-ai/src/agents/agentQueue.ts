/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export class AgentQueue {
	private activeCount = 0;
	private readonly waiting: Array<() => void> = [];

	constructor(private maxConcurrency: number) { }

	setMaxConcurrency(limit: number): void {
		this.maxConcurrency = Math.max(1, Math.min(4, Math.floor(limit)));
		this.drain();
	}

	getActiveCount(): number {
		return this.activeCount;
	}

	async run<T>(fn: () => Promise<T>): Promise<T> {
		if (this.activeCount < this.maxConcurrency) {
			this.activeCount += 1;
		} else {
			await new Promise<void>(resolve => this.waiting.push(resolve));
		}
		try {
			return await fn();
		} finally {
			this.activeCount = Math.max(0, this.activeCount - 1);
			this.drain();
		}
	}

	private drain(): void {
		while (this.activeCount < this.maxConcurrency && this.waiting.length > 0) {
			const next = this.waiting.shift();
			if (next) {
				this.activeCount += 1;
				next();
			}
		}
	}
}
