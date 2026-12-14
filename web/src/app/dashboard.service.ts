import { Injectable, signal } from '@angular/core';
import type { DiffBase, DocContent, MessageCosts, MessagePage, RepoDiff, SessionDetail, SessionFiles, SessionSummary } from './api-types';

const REFRESH_DEBOUNCE_MS = 800;

@Injectable({ providedIn: 'root' })
export class DashboardService {
	readonly sessions = signal<SessionSummary[]>([]);
	readonly selectedId = signal<string | null>(null);
	readonly detail = signal<SessionDetail | null>(null);
	readonly error = signal<string | null>(null);
	readonly live = signal(false);

	// Message and Changes panes each hold their own agent or diff base, so they pull their own data when told to.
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
		this.detail.set(null);
		this.#connect(id);
		await this.refresh();
	}

	onRefresh(listener: () => void): () => void {
		this.#refreshListeners.add(listener);
		return () => this.#refreshListeners.delete(listener);
	}

	async refresh(): Promise<void> {
		for (const listener of this.#refreshListeners) listener();
		await this.#loadDetail();
	}

	async fetchDiff(sessionId: string, base: DiffBase): Promise<RepoDiff[] | null> {
		const result = await this.#get<{ repos: RepoDiff[] }>(`/api/sessions/${sessionId}/diff?base=${base}`);
		return result?.repos ?? null;
	}

	fetchMessages(sessionId: string, agentId: string, since: number): Promise<MessagePage | null> {
		return this.#get<MessagePage>(`/api/sessions/${sessionId}/messages?agent=${encodeURIComponent(agentId)}&since=${since}`);
	}

	fetchCosts(sessionId: string, agentId: string): Promise<MessageCosts | null> {
		return this.#get<MessageCosts>(`/api/sessions/${sessionId}/costs?agent=${encodeURIComponent(agentId)}`);
	}

	fetchFiles(sessionId: string): Promise<SessionFiles | null> {
		return this.#get<SessionFiles>(`/api/sessions/${sessionId}/files`);
	}

	fetchDoc(sessionId: string, path: string): Promise<DocContent | null> {
		return this.#get<DocContent>(`/api/sessions/${sessionId}/doc?path=${encodeURIComponent(path)}`);
	}

	/** Types a message into the session's terminal. Resolves to an error message, or null when it was sent. */
	async sendMessage(sessionId: string, text: string): Promise<string | null> {
		try {
			const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/send`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ text }),
			});
			if (response.ok) return null;
			const body: { error?: string } = await response.json().catch(() => ({}));
			return body.error ?? `Send failed (${response.status})`;
		} catch (error) {
			return error instanceof Error ? error.message : String(error);
		}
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
