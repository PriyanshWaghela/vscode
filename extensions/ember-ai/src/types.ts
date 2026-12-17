/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export type ProviderId = 'groq' | 'openrouter' | 'custom';

export type QuotaFeature =
	| 'autocomplete'
	| 'chat'
	| 'refactor'
	| 'agent'
	| 'tests'
	| 'background';

export interface ModelQuotaStats {
	requests: number;
	tokens: number;
	cooldownUntil: number | null;
	failures: number;
}

export interface QuotaLedger {
	date: string;
	totalRequests: number;
	features: Record<QuotaFeature, number>;
	models: Record<string, ModelQuotaStats>;
}

export interface QuotaSnapshot {
	date: string;
	globalBudget: number;
	totalRequests: number;
	remainingDaily: number;
	featureCaps: Record<QuotaFeature, number>;
	features: Record<QuotaFeature, number>;
	models: Record<string, ModelQuotaStats>;
	modelDailyAllowance: number;
}

export interface GroqModel {
	id: string;
	ownedBy: string;
	active: boolean;
	contextWindow?: number;
}

export interface ChatMessageInput {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

export interface GroqChatRequest {
	model: string;
	provider?: ProviderId;
	messages: ChatMessageInput[];
	feature?: QuotaFeature;
	temperature?: number;
	maxTokens?: number;
}

export interface GroqChatResponse {
	content: string;
	model: string;
	provider: ProviderId;
	tokensUsed: number;
	latencyMs: number;
	quota: QuotaSnapshot;
}

export type AutocompleteState = 'idle' | 'thinking' | 'cached' | 'blocked';
