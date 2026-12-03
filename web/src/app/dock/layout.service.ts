import { Injectable } from '@angular/core';
import type { DockviewApi } from 'dockview-core';
import { PANELS_BY_KIND } from './panel-registry';

// Bump when panel kinds change shape, so an incompatible saved layout is dropped instead of half-restored.
const STORAGE_KEY = 'claude-dashboard.layout.v1';
const SAVE_DEBOUNCE_MS = 300;

@Injectable({ providedIn: 'root' })
export class LayoutService {
	#api: DockviewApi | null = null;
	#subscription: { dispose(): void } | null = null;
	#saveTimer: ReturnType<typeof setTimeout> | null = null;

	attach(api: DockviewApi, width: number): void {
		this.#api = api;
		if (!this.#restore(api)) this.#defaultLayout(api, width);
		this.#subscription = api.onDidLayoutChange(() => this.#scheduleSave());
	}

	detach(): void {
		this.#subscription?.dispose();
		this.#subscription = null;
		this.#api = null;
	}

	/** Opens a pane, or focuses it when only one of its kind may exist. */
	open(kind: string, params: Record<string, unknown> = {}): void {
		const api = this.#api;
		const definition = PANELS_BY_KIND.get(kind);
		if (!api || !definition) return;

		const existing = api.panels.find((panel) => {
			if (panel.api.component !== kind) return false;
			if (!definition.multiple) return true;
			return Object.keys(params).length > 0 && Object.entries(params).every(([key, value]) => panel.api.getParameters()[key] === value);
		});
		if (existing) {
			existing.api.setActive();
			return;
		}

		const id = definition.multiple ? `${kind}-${Date.now().toString(36)}` : kind;
		const active = api.activePanel;
		api.addPanel({
			id,
			component: kind,
			title: definition.title(params),
			params,
			...(active ? { position: { referencePanel: active.id, direction: 'within' } } : {}),
		});
	}

	reset(): void {
		const api = this.#api;
		if (!api) return;
		localStorage.removeItem(STORAGE_KEY);
		api.clear();
		this.#defaultLayout(api, api.width);
	}

	#restore(api: DockviewApi): boolean {
		const saved = localStorage.getItem(STORAGE_KEY);
		if (!saved) return false;
		try {
			api.fromJSON(JSON.parse(saved));
			return api.panels.length > 0;
		} catch {
			api.clear();
			return false;
		}
	}

	#defaultLayout(api: DockviewApi, width: number): void {
		api.addPanel({ id: 'messages-main', component: 'messages', title: 'Messages · main', params: { agentId: 'main', agentLabel: 'main' }, initialWidth: Math.round(width * 0.3) });
		api.addPanel({ id: 'diff', component: 'diff', title: 'Changes', position: { referencePanel: 'messages-main', direction: 'right' } });
		api.addPanel({ id: 'cost', component: 'cost', title: 'Cost', position: { referencePanel: 'diff', direction: 'right' }, initialWidth: Math.round(width * 0.2) });
		api.addPanel({ id: 'tokens', component: 'tokens', title: 'Tokens', position: { referencePanel: 'cost', direction: 'below' } });
		api.addPanel({ id: 'mcp', component: 'mcp', title: 'MCP calls', position: { referencePanel: 'tokens', direction: 'below' } });
		api.addPanel({ id: 'agents', component: 'agents', title: 'Agents', position: { referencePanel: 'mcp', direction: 'within' }, inactive: true });
		api.addPanel({ id: 'tools', component: 'tools', title: 'Tools', position: { referencePanel: 'mcp', direction: 'within' }, inactive: true });
	}

	#scheduleSave(): void {
		if (this.#saveTimer) clearTimeout(this.#saveTimer);
		this.#saveTimer = setTimeout(() => {
			this.#saveTimer = null;
			if (this.#api) localStorage.setItem(STORAGE_KEY, JSON.stringify(this.#api.toJSON()));
		}, SAVE_DEBOUNCE_MS);
	}
}
