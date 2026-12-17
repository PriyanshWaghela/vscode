/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { QuotaPool } from './quota';
import { redactText } from './security/redaction';
import { ChatMessageInput, GroqChatRequest, GroqChatResponse, GroqModel, ProviderId, QuotaFeature } from './types';

const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_429_COOLDOWN_MS = 60 * 1000;
const MAX_RETRY_ATTEMPTS = 3;

const SECRET_KEYS: Record<ProviderId, string> = {
	groq: 'ember-ai.groqApiKey',
	openrouter: 'ember-ai.openrouterApiKey',
	custom: 'ember-ai.customApiKey',
};

const NON_CHAT_PREFIXES = ['whisper-', 'playai-tts', 'distil-whisper'];

const CHAT_MODEL_PRIORITY = [
	'llama-3.3-70b-versatile',
	'llama-3.1-8b-instant',
	'openai/gpt-oss-120b',
	'openai/gpt-oss-20b',
	'qwen/qwen3-32b',
	'meta-llama/llama-4-scout-17b-16e-instruct',
];

const AUTOCOMPLETE_MODEL_PRIORITY = [
	'llama-3.1-8b-instant',
	'openai/gpt-oss-20b',
	'llama-3.3-70b-versatile',
	'qwen/qwen3-32b',
];

interface RawGroqModel {
	id: string;
	owned_by?: string;
	active?: boolean;
	context_window?: number;
}

interface RawModelsResponse {
	data?: RawGroqModel[];
}

interface RawChatResponse {
	model?: string;
	choices?: Array<{
		message?: {
			content?: string | null;
		};
	}>;
	usage?: {
		total_tokens?: number;
	};
	error?: {
		message?: string;
	};
}

function parseRetryAfterMs(headerVal: string | null): number {
	if (!headerVal) {
		return DEFAULT_429_COOLDOWN_MS;
	}
	const numeric = Number(headerVal.trim());
	if (Number.isFinite(numeric) && numeric > 0) {
		return Math.ceil(numeric * 1000);
	}
	const dateMs = Date.parse(headerVal);
	if (Number.isFinite(dateMs)) {
		const diff = dateMs - Date.now();
		if (diff > 0) {
			return diff;
		}
	}
	return DEFAULT_429_COOLDOWN_MS;
}

function estimateTokens(messages: ChatMessageInput[], completion: string): number {
	const promptChars = messages.reduce((sum, m) => sum + m.content.length, 0);
	return Math.max(1, Math.ceil((promptChars + completion.length) / 4));
}

function isChatCapableModel(model: RawGroqModel): boolean {
	if (model.active === false) {
		return false;
	}
	const lower = model.id.toLowerCase();
	if (NON_CHAT_PREFIXES.some(prefix => lower.startsWith(prefix))) {
		return false;
	}
	if (lower.includes('guard')) {
		return false;
	}
	return true;
}

function toAbortSignal(token?: vscode.CancellationToken): { signal?: AbortSignal; dispose: () => void } {
	if (!token) {
		return { dispose: () => { } };
	}
	const controller = new AbortController();
	if (token.isCancellationRequested) {
		controller.abort();
		return { signal: controller.signal, dispose: () => { } };
	}
	const sub = token.onCancellationRequested(() => controller.abort());
	return {
		signal: controller.signal,
		dispose: () => sub.dispose(),
	};
}

export class GroqGateway {
	private readonly cachedModels = new Map<ProviderId, { models: GroqModel[]; fetchedAt: number }>();

	constructor(
		private readonly secrets: vscode.SecretStorage,
		private readonly quotaPool: QuotaPool,
	) { }

	getActiveProvider(): ProviderId {
		const configured = vscode.workspace.getConfiguration('ember-ai').get<string>('provider', 'groq');
		if (configured === 'openrouter' || configured === 'custom') {
			return configured;
		}
		return 'groq';
	}

	private getBaseUrl(provider: ProviderId): string {
		if (provider === 'openrouter') {
			return OPENROUTER_BASE_URL;
		}
		if (provider === 'custom') {
			const custom = vscode.workspace.getConfiguration('ember-ai').get<string>('customEndpoint', '').trim();
			if (!custom) {
				throw new Error('Custom OpenAI-compatible endpoint is empty. Configure "ember-ai.customEndpoint" in Settings.');
			}
			return custom.replace(/\/+$/, '');
		}
		return GROQ_BASE_URL;
	}

	async hasKey(provider = this.getActiveProvider()): Promise<boolean> {
		const key = await this.secrets.get(SECRET_KEYS[provider]);
		return Boolean(key && key.trim().length > 0);
	}

	async clearKey(provider = this.getActiveProvider()): Promise<void> {
		this.cachedModels.delete(provider);
		await this.secrets.delete(SECRET_KEYS[provider]);
	}

	async validateAndSaveKey(rawKey: string, provider = this.getActiveProvider()): Promise<GroqModel[]> {
		const trimmed = rawKey.trim();
		if (!trimmed) {
			throw new Error('API key cannot be empty.');
		}
		const models = await this.fetchModelsWithKey(trimmed, provider);
		await this.secrets.store(SECRET_KEYS[provider], trimmed);
		this.cachedModels.set(provider, { models, fetchedAt: Date.now() });
		return models;
	}

	private async fetchModelsWithKey(apiKey: string, provider: ProviderId): Promise<GroqModel[]> {
		const baseUrl = this.getBaseUrl(provider);
		const res = await fetch(`${baseUrl}/models`, {
			method: 'GET',
			headers: {
				Authorization: `Bearer ${apiKey}`,
				'Content-Type': 'application/json',
			},
		});

		if (!res.ok) {
			let detail = `HTTP ${res.status}`;
			try {
				const body = (await res.json()) as { error?: { message?: string } };
				if (body?.error?.message) {
					detail = body.error.message;
				}
			} catch {
				// ignore parse failure
			}
			if (res.status === 401 || res.status === 403) {
				throw new Error(`Invalid ${provider} API key: ${detail}`);
			}
			throw new Error(`Failed to fetch ${provider} models: ${detail}`);
		}

		const payload = (await res.json()) as RawModelsResponse;
		const models = (payload.data ?? [])
			.filter(isChatCapableModel)
			.map<GroqModel>(m => ({
				id: m.id,
				ownedBy: m.owned_by ?? provider,
				active: m.active !== false,
				contextWindow: m.context_window,
			}))
			.sort((a, b) => a.id.localeCompare(b.id));

		if (models.length === 0) {
			throw new Error(`${provider} returned no active chat models for this key.`);
		}
		return models;
	}

	async listModels(forceRefresh = false, provider = this.getActiveProvider()): Promise<GroqModel[]> {
		const cached = this.cachedModels.get(provider);
		if (!forceRefresh && cached && cached.models.length > 0 && Date.now() - cached.fetchedAt < MODEL_CACHE_TTL_MS) {
			return cached.models;
		}
		const key = (await this.secrets.get(SECRET_KEYS[provider]))?.trim();
		if (!key) {
			throw new Error(`No ${provider} API key saved. Run "Ember AI: Set Groq API Key" first.`);
		}
		const models = await this.fetchModelsWithKey(key, provider);
		this.cachedModels.set(provider, { models, fetchedAt: Date.now() });
		return models;
	}

	private orderCandidates(availableModels: GroqModel[], requestedModel: string, feature: QuotaFeature): string[] {
		const ids = availableModels.map(m => m.id);
		const priorityList = feature === 'autocomplete' ? AUTOCOMPLETE_MODEL_PRIORITY : CHAT_MODEL_PRIORITY;
		const prioritized: string[] = [];

		if (requestedModel && requestedModel !== 'auto') {
			prioritized.push(requestedModel);
		}
		for (const p of priorityList) {
			if (ids.includes(p) && !prioritized.includes(p)) {
				prioritized.push(p);
			}
		}
		for (const id of ids) {
			if (!prioritized.includes(id)) {
				prioritized.push(id);
			}
		}
		return prioritized;
	}

	async chatCompletion(req: GroqChatRequest, token?: vscode.CancellationToken): Promise<GroqChatResponse> {
		const provider: ProviderId = req.provider ?? this.getActiveProvider();
		const feature: QuotaFeature = req.feature ?? 'chat';
		const key = (await this.secrets.get(SECRET_KEYS[provider]))?.trim();
		if (!key) {
			throw new Error(`No ${provider} API key configured. Click "Set Groq API Key" to begin.`);
		}

		const budgetCheck = await this.quotaPool.checkBudget(feature);
		if (!budgetCheck.allowed) {
			throw new Error(budgetCheck.reason ?? 'Local daily quota reached.');
		}

		const baseUrl = this.getBaseUrl(provider);
		const models = await this.listModels(false, provider);
		const ordered = this.orderCandidates(models, req.model || 'auto', feature);

		const eligible: string[] = [];
		let lastSkipReason = 'No available models right now.';
		for (const candidate of ordered) {
			const check = await this.quotaPool.canUseModel(candidate, feature);
			if (check.allowed) {
				eligible.push(candidate);
			} else if (check.reason) {
				lastSkipReason = check.reason;
			}
		}

		if (eligible.length === 0) {
			throw new Error(lastSkipReason);
		}

		// Redact secrets from every outgoing message before hitting external API
		const sanitizedMessages: ChatMessageInput[] = req.messages.map(m => ({
			role: m.role,
			content: redactText(m.content).redacted,
		}));

		const attempts = eligible.slice(0, MAX_RETRY_ATTEMPTS);
		const { signal, dispose } = toAbortSignal(token);
		let lastError = `${provider} request failed.`;

		try {
			for (let i = 0; i < attempts.length; i++) {
				if (token?.isCancellationRequested) {
					throw new vscode.CancellationError();
				}

				const modelId = attempts[i];
				const startedAt = Date.now();
				try {
					const res = await fetch(`${baseUrl}/chat/completions`, {
						method: 'POST',
						headers: {
							Authorization: `Bearer ${key}`,
							'Content-Type': 'application/json',
						},
						body: JSON.stringify({
							model: modelId,
							messages: sanitizedMessages,
							stream: false,
							temperature: req.temperature ?? 0.2,
							max_tokens: req.maxTokens ?? 1024,
						}),
						signal,
					});

					if (res.status === 429) {
						const retryMs = parseRetryAfterMs(res.headers.get('retry-after'));
						await this.quotaPool.recordCooldown(modelId, retryMs);
						lastError = `Rate limit (429) on ${modelId}; cooled down for ${Math.ceil(retryMs / 1000)}s.`;
						continue;
					}

					if (!res.ok) {
						let detail = `HTTP ${res.status}`;
						try {
							const errBody = (await res.json()) as RawChatResponse;
							if (errBody?.error?.message) {
								detail = errBody.error.message;
							}
						} catch {
							// ignore
						}
						if (res.status === 401 || res.status === 403) {
							throw new Error(`Invalid ${provider} API key: ${detail}`);
						}
						lastError = `${provider} error on ${modelId}: ${detail}`;
						continue;
					}

					const data = (await res.json()) as RawChatResponse;
					const content = data.choices?.[0]?.message?.content ?? '';
					const actualModel = data.model || modelId;
					const tokens =
						typeof data.usage?.total_tokens === 'number' && data.usage.total_tokens > 0
							? data.usage.total_tokens
							: estimateTokens(sanitizedMessages, content);

					const quota = await this.quotaPool.recordSuccess(actualModel, feature, tokens);
					return {
						content,
						model: actualModel,
						provider,
						tokensUsed: tokens,
						latencyMs: Date.now() - startedAt,
						quota,
					};
				} catch (err) {
					if (err instanceof vscode.CancellationError || token?.isCancellationRequested || (err instanceof Error && err.name === 'AbortError')) {
						throw new vscode.CancellationError();
					}
					const msg = err instanceof Error ? err.message : `Network error calling ${provider}`;
					if (msg.startsWith('Invalid ')) {
						throw err;
					}
					lastError = msg;
				}
			}
			throw new Error(lastError);
		} finally {
			dispose();
		}
	}
}
