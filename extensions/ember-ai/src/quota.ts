/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ModelQuotaStats, QuotaFeature, QuotaLedger, QuotaSnapshot } from './types';

export const DEFAULT_GLOBAL_DAILY_BUDGET = 8000;
export const DEFAULT_MODEL_DAILY_ALLOWANCE = 8000;

export const FEATURE_CAPS: Record<QuotaFeature, number> = {
	autocomplete: 3500,
	chat: 1800,
	refactor: 1200,
	agent: 700,
	tests: 400,
	background: 400,
};

function getTodayKey(): string {
	return new Date().toISOString().slice(0, 10);
}

function createEmptyLedger(date: string): QuotaLedger {
	return {
		date,
		totalRequests: 0,
		features: {
			autocomplete: 0,
			chat: 0,
			refactor: 0,
			agent: 0,
			tests: 0,
			background: 0,
		},
		models: {},
	};
}

function normalizeLedger(raw: Partial<QuotaLedger>): QuotaLedger {
	const today = getTodayKey();
	if (raw.date !== today) {
		return createEmptyLedger(today);
	}
	const base = createEmptyLedger(today);
	return {
		date: today,
		totalRequests: typeof raw.totalRequests === 'number' ? raw.totalRequests : 0,
		features: {
			...base.features,
			...(raw.features ?? {}),
		},
		models: raw.models ?? {},
	};
}

export class QuotaPool {
	private ledger: QuotaLedger | null = null;
	private loadPromise: Promise<QuotaLedger> | null = null;
	private saveChain: Promise<void> = Promise.resolve();
	private readonly ledgerFilePath: string;

	constructor(private readonly globalStorageUri: vscode.Uri) {
		this.ledgerFilePath = path.join(this.globalStorageUri.fsPath, 'quota-ledger.json');
	}

	getGlobalBudget(): number {
		const configured = vscode.workspace.getConfiguration('ember-ai').get<number>('dailyBudget', DEFAULT_GLOBAL_DAILY_BUDGET);
		return typeof configured === 'number' && configured >= 1 ? Math.floor(configured) : DEFAULT_GLOBAL_DAILY_BUDGET;
	}

	private async ensureLoaded(): Promise<QuotaLedger> {
		const today = getTodayKey();
		if (this.ledger && this.ledger.date === today) {
			return this.ledger;
		}
		if (!this.loadPromise) {
			this.loadPromise = (async () => {
				try {
					const rawText = await fs.readFile(this.ledgerFilePath, 'utf8');
					const parsed = JSON.parse(rawText) as Partial<QuotaLedger>;
					this.ledger = normalizeLedger(parsed);
				} catch {
					this.ledger = createEmptyLedger(today);
				} finally {
					this.loadPromise = null;
				}
				return this.ledger;
			})();
		}
		return this.loadPromise;
	}

	private save(): Promise<void> {
		if (!this.ledger) {
			return Promise.resolve();
		}
		const payload = JSON.stringify(this.ledger, null, 2);
		this.saveChain = this.saveChain
			.then(async () => {
				await fs.mkdir(this.globalStorageUri.fsPath, { recursive: true });
				await fs.writeFile(this.ledgerFilePath, payload, 'utf8');
			})
			.catch(() => { });
		return this.saveChain;
	}

	private getOrCreateModelStats(ledger: QuotaLedger, modelId: string): ModelQuotaStats {
		if (!ledger.models[modelId]) {
			ledger.models[modelId] = {
				requests: 0,
				tokens: 0,
				cooldownUntil: null,
				failures: 0,
			};
		}
		return ledger.models[modelId];
	}

	async getSnapshot(): Promise<QuotaSnapshot> {
		const ledger = await this.ensureLoaded();
		const globalBudget = this.getGlobalBudget();
		const now = Date.now();
		const models: Record<string, ModelQuotaStats> = {};
		for (const [id, stats] of Object.entries(ledger.models)) {
			models[id] = {
				...stats,
				cooldownUntil: stats.cooldownUntil && stats.cooldownUntil > now ? stats.cooldownUntil : null,
			};
		}
		return {
			date: ledger.date,
			globalBudget,
			totalRequests: ledger.totalRequests,
			remainingDaily: Math.max(0, globalBudget - ledger.totalRequests),
			featureCaps: { ...FEATURE_CAPS },
			features: { ...ledger.features },
			models,
			modelDailyAllowance: DEFAULT_MODEL_DAILY_ALLOWANCE,
		};
	}

	async checkBudget(feature: QuotaFeature): Promise<{ allowed: boolean; reason?: string }> {
		const ledger = await this.ensureLoaded();
		const globalBudget = this.getGlobalBudget();
		if (ledger.totalRequests >= globalBudget) {
			return {
				allowed: false,
				reason: `Local daily Groq quota reached (${ledger.totalRequests}/${globalBudget}). Editor remains fully usable.`,
			};
		}
		const featureCount = ledger.features[feature] ?? 0;
		const featureCap = FEATURE_CAPS[feature];
		if (featureCount >= featureCap) {
			return {
				allowed: false,
				reason: `Local daily ${feature} quota reached (${featureCount}/${featureCap}). Editor remains fully usable.`,
			};
		}
		return { allowed: true };
	}

	async canUseModel(modelId: string, feature: QuotaFeature): Promise<{ allowed: boolean; reason?: string }> {
		const budgetCheck = await this.checkBudget(feature);
		if (!budgetCheck.allowed) {
			return budgetCheck;
		}
		const ledger = await this.ensureLoaded();
		const stats = ledger.models[modelId];
		const now = Date.now();
		if (stats?.cooldownUntil && stats.cooldownUntil > now) {
			const waitSec = Math.ceil((stats.cooldownUntil - now) / 1000);
			return {
				allowed: false,
				reason: `Model ${modelId} is cooling down for ${waitSec}s.`,
			};
		}
		if (stats && stats.requests >= DEFAULT_MODEL_DAILY_ALLOWANCE) {
			return {
				allowed: false,
				reason: `Model ${modelId} daily allowance reached (${stats.requests}/${DEFAULT_MODEL_DAILY_ALLOWANCE}).`,
			};
		}
		return { allowed: true };
	}

	async recordCooldown(modelId: string, durationMs: number): Promise<void> {
		const ledger = await this.ensureLoaded();
		const stats = this.getOrCreateModelStats(ledger, modelId);
		stats.failures += 1;
		stats.cooldownUntil = Date.now() + Math.max(1000, durationMs);
		await this.save();
	}

	async recordSuccess(modelId: string, feature: QuotaFeature, tokens: number): Promise<QuotaSnapshot> {
		const ledger = await this.ensureLoaded();
		ledger.totalRequests += 1;
		ledger.features[feature] = (ledger.features[feature] ?? 0) + 1;
		const stats = this.getOrCreateModelStats(ledger, modelId);
		stats.requests += 1;
		stats.tokens += Math.max(0, Math.round(tokens));
		stats.cooldownUntil = null;
		await this.save();
		return this.getSnapshot();
	}

	async resetLocal(): Promise<QuotaSnapshot> {
		this.ledger = createEmptyLedger(getTodayKey());
		await this.save();
		return this.getSnapshot();
	}
}
