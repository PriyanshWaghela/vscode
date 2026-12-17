/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ember IDE Contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { GroqGateway } from './groq';
import { QuotaPool } from './quota';
import { AutocompleteState } from './types';

const MIN_INTERVAL_MS = 2000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_PREFIX_CHARS = 1800;
const MAX_SUFFIX_CHARS = 900;

const SKIP_LANGUAGES = new Set(['plaintext', 'markdown', 'log', 'scminput']);

interface CacheEntry {
	text: string;
	expiresAt: number;
}

export function stripMarkdownFences(raw: string): string {
	let cleaned = raw.trim();
	const fenced = cleaned.match(/^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n?```$/);
	if (fenced) {
		cleaned = fenced[1];
	} else {
		cleaned = cleaned.replace(/^```[a-zA-Z0-9_-]*\r?\n?/, '').replace(/\r?\n?```$/, '');
	}
	return cleaned;
}

function sha256(input: string): string {
	return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function waitWithCancellation(ms: number, token: vscode.CancellationToken): Promise<boolean> {
	if (token.isCancellationRequested) {
		return Promise.resolve(false);
	}
	return new Promise(resolve => {
		const timer = setTimeout(() => {
			sub.dispose();
			resolve(!token.isCancellationRequested);
		}, ms);
		const sub = token.onCancellationRequested(() => {
			clearTimeout(timer);
			sub.dispose();
			resolve(false);
		});
	});
}

export class EmberInlineCompletionProvider implements vscode.InlineCompletionItemProvider {
	private readonly cache = new Map<string, CacheEntry>();
	private readonly lastRequestByFile = new Map<string, number>();
	private activeRequestCts: vscode.CancellationTokenSource | undefined;

	constructor(
		private readonly groqGateway: GroqGateway,
		private readonly quotaPool: QuotaPool,
		private readonly onStateChange: (state: AutocompleteState) => Promise<void>,
	) { }

	private getCached(key: string): string | null {
		const entry = this.cache.get(key);
		if (!entry) {
			return null;
		}
		if (Date.now() > entry.expiresAt) {
			this.cache.delete(key);
			return null;
		}
		return entry.text;
	}

	private setCached(key: string, text: string): void {
		if (this.cache.size > 200) {
			const oldest = this.cache.keys().next().value;
			if (oldest) {
				this.cache.delete(oldest);
			}
		}
		this.cache.set(key, { text, expiresAt: Date.now() + CACHE_TTL_MS });
	}

	async provideInlineCompletionItems(
		document: vscode.TextDocument,
		position: vscode.Position,
		_context: vscode.InlineCompletionContext,
		token: vscode.CancellationToken,
	): Promise<vscode.InlineCompletionItem[]> {
		const config = vscode.workspace.getConfiguration('ember-ai');
		if (!config.get<boolean>('autocomplete.enabled', true)) {
			return [];
		}

		if (document.uri.scheme !== 'file' && document.uri.scheme !== 'untitled') {
			return [];
		}
		if (SKIP_LANGUAGES.has(document.languageId)) {
			return [];
		}

		if (!(await this.groqGateway.hasKey())) {
			await this.onStateChange('idle');
			return [];
		}

		const budgetCheck = await this.quotaPool.checkBudget('autocomplete');
		if (!budgetCheck.allowed) {
			await this.onStateChange('blocked');
			return [];
		}

		const prefix = document
			.getText(new vscode.Range(new vscode.Position(0, 0), position))
			.slice(-MAX_PREFIX_CHARS);
		if (prefix.trim().length < 3) {
			return [];
		}

		const lastLine = Math.max(0, document.lineCount - 1);
		const endPos = document.lineAt(lastLine).range.end;
		const suffix = document
			.getText(new vscode.Range(position, endPos))
			.slice(0, MAX_SUFFIX_CHARS);

		const selectedModel = config.get<string>('model', 'auto');
		const cacheKey = sha256(`${prefix}\0${suffix}\0${selectedModel}`);

		const cached = this.getCached(cacheKey);
		if (cached !== null) {
			await this.onStateChange(cached ? 'cached' : 'idle');
			if (!cached) {
				return [];
			}
			return [new vscode.InlineCompletionItem(cached, new vscode.Range(position, position))];
		}

		const debounceMs = Math.max(100, Math.min(3000, config.get<number>('autocomplete.debounceMs', 450)));
		const proceed = await waitWithCancellation(debounceMs, token);
		if (!proceed) {
			return [];
		}

		const fileKey = document.uri.toString();
		const lastReq = this.lastRequestByFile.get(fileKey) ?? 0;
		if (Date.now() - lastReq < MIN_INTERVAL_MS) {
			return [];
		}

		const budgetAfterDebounce = await this.quotaPool.checkBudget('autocomplete');
		if (!budgetAfterDebounce.allowed) {
			await this.onStateChange('blocked');
			return [];
		}

		// Cancel any stale in-flight autocomplete request
		this.activeRequestCts?.cancel();
		const requestCts = new vscode.CancellationTokenSource();
		this.activeRequestCts = requestCts;
		const cancelSub = token.onCancellationRequested(() => requestCts.cancel());

		this.lastRequestByFile.set(fileKey, Date.now());
		await this.onStateChange('thinking');

		try {
			const res = await this.groqGateway.chatCompletion(
				{
					model: selectedModel,
					feature: 'autocomplete',
					maxTokens: 128,
					temperature: 0.1,
					messages: [
						{
							role: 'system',
							content: 'You are a code inline autocomplete engine. Return ONLY the raw code to insert directly at <CURSOR>. Do NOT wrap in markdown fences, do NOT explain, and do NOT repeat code already present before or after <CURSOR>.',
						},
						{
							role: 'user',
							content: `Language: ${document.languageId}\nFile: ${document.fileName}\n\n<PREFIX>\n${prefix}\n</PREFIX>\n<CURSOR>\n<SUFFIX>\n${suffix}\n</SUFFIX>\n\nOutput only the exact code to insert at <CURSOR>:`,
						},
					],
				},
				requestCts.token
			);

			if (token.isCancellationRequested || requestCts.token.isCancellationRequested) {
				await this.onStateChange('idle');
				return [];
			}

			const completion = stripMarkdownFences(res.content);
			this.setCached(cacheKey, completion);
			await this.onStateChange('idle');

			if (!completion) {
				return [];
			}
			return [new vscode.InlineCompletionItem(completion, new vscode.Range(position, position))];
		} catch {
			const checkAfter = await this.quotaPool.checkBudget('autocomplete');
			await this.onStateChange(checkAfter.allowed ? 'idle' : 'blocked');
			return [];
		} finally {
			cancelSub.dispose();
			if (this.activeRequestCts === requestCts) {
				this.activeRequestCts = undefined;
			}
			requestCts.dispose();
		}
	}

	dispose(): void {
		this.activeRequestCts?.cancel();
		this.activeRequestCts?.dispose();
	}
}
