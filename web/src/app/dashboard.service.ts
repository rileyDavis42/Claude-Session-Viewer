import { Injectable, computed, signal } from '@angular/core';
import type { DiffBase, MessageCosts, MessagePage, RepoDiff, SessionDetail, SessionSummary } from './api-types';
import { parseDiff } from './parse-diff';

const REFRESH_DEBOUNCE_MS = 800;

@Injectable({ providedIn: 'root' })
export class DashboardService {
	readonly sessions = signal<SessionSummary[]>([]);
	readonly selectedId = signal<string | null>(null);
	readonly detail = signal<SessionDetail | null>(null);
	readonly diffBase = signal<DiffBase>('session');
	readonly repos = signal<RepoDiff[]>([]);
	readonly error = signal<string | null>(null);
	readonly live = signal(false);

	readonly parsedRepos = computed(() => this.repos().map((repo) => ({ ...repo, files: parseDiff(repo.diff) })));

	// Message panes each follow their own agent, so they pull their own pages when told to.
	readonly #refreshListeners = new Set<() => void>();
	#source: EventSource | null = null;
	#refreshTimer: ReturnType<typeof setTimeout> | null = null;

	async init(): Promise<void> {
		await this.loadSessions();
		const first = this.sessions()[0];
		if (first) await this.select(first.id);
	}

	async loadSessions(): Promise<void> {
		const sessions = await this.#get<SessionSummary[]>('/api/sessions');
		if (sessions) this.sessions.set(sessions);
	}

	async select(id: string): Promise<void> {
		this.selectedId.set(id);
		this.repos.set([]);
		this.detail.set(null);
		this.#connect(id);
		await this.refresh();
	}

	async setDiffBase(base: DiffBase): Promise<void> {
		this.diffBase.set(base);
		await this.#loadDiff();
	}

	onRefresh(listener: () => void): () => void {
		this.#refreshListeners.add(listener);
		return () => this.#refreshListeners.delete(listener);
	}

	async refresh(): Promise<void> {
		for (const listener of this.#refreshListeners) listener();
		await Promise.all([this.#loadDetail(), this.#loadDiff()]);
	}

	fetchMessages(sessionId: string, agentId: string, since: number): Promise<MessagePage | null> {
		return this.#get<MessagePage>(`/api/sessions/${sessionId}/messages?agent=${encodeURIComponent(agentId)}&since=${since}`);
	}

	fetchCosts(sessionId: string, agentId: string): Promise<MessageCosts | null> {
		return this.#get<MessageCosts>(`/api/sessions/${sessionId}/costs?agent=${encodeURIComponent(agentId)}`);
	}

	#connect(id: string): void {
		this.#source?.close();
		const source = new EventSource(`/api/events?session=${encodeURIComponent(id)}`);
		source.onopen = () => this.live.set(true);
		source.onerror = () => this.live.set(false);
		source.addEventListener('changed', () => {
			if (this.#refreshTimer) return;
			this.#refreshTimer = setTimeout(() => {
				this.#refreshTimer = null;
				void this.refresh();
			}, REFRESH_DEBOUNCE_MS);
		});
		this.#source = source;
	}

	async #loadDetail(): Promise<void> {
		const id = this.selectedId();
		if (!id) return;
		const detail = await this.#get<SessionDetail>(`/api/sessions/${id}`);
		if (detail && this.selectedId() === id) this.detail.set(detail);
	}

	async #loadDiff(): Promise<void> {
		const id = this.selectedId();
		const base = this.diffBase();
		if (!id) return;
		const result = await this.#get<{ repos: RepoDiff[] }>(`/api/sessions/${id}/diff?base=${base}`);
		if (!result || this.selectedId() !== id || this.diffBase() !== base) return;
		// Re-parsing and re-binding a large diff every second freezes the page, so unchanged text is skipped.
		const unchanged =
			result.repos.length === this.repos().length &&
			result.repos.every((repo, index) => repo.root === this.repos()[index].root && repo.label === this.repos()[index].label && repo.diff === this.repos()[index].diff);
		if (!unchanged) this.repos.set(result.repos);
	}

	async #get<T>(url: string): Promise<T | null> {
		try {
			const response = await fetch(url);
			if (!response.ok) throw new Error(`${url} returned ${response.status}`);
			const body: T = await response.json();
			this.error.set(null);
			return body;
		} catch (error) {
			this.error.set(error instanceof Error ? error.message : String(error));
			return null;
		}
	}
}
