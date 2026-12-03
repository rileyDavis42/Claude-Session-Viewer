import { Injectable, signal } from '@angular/core';
import type { DockviewApi, DockviewTheme } from 'dockview-core';
import { themeDark } from '../dock/dockview';
import { readThemeFile } from './read-theme-file';

const STORAGE_KEY = 'claude-dashboard.theme';
const DEFAULT_THEME = 'default.json';
// The same selectors styles.css maps dockview's variables under, so theme values win by order alone.
const THEME_SCOPE = ':root, .cd-dock .dockview-theme-dark, .cd-dock.dockview-theme-dark';

@Injectable({ providedIn: 'root' })
export class ThemeService {
	readonly themes = signal<string[]>([]);
	readonly current = signal(localStorage.getItem(STORAGE_KEY) ?? DEFAULT_THEME);
	readonly error = signal<string | null>(null);
	readonly dockTheme = signal<DockviewTheme>({ ...themeDark, name: 'dashboard' });

	#dock: DockviewApi | null = null;
	#source: EventSource | null = null;

	async init(): Promise<void> {
		await this.loadList();
		await this.#apply(this.current());
		this.#source?.close();
		this.#source = new EventSource('/api/events');
		this.#source.addEventListener('theme', () => {
			void this.loadList();
			void this.#apply(this.current());
		});
	}

	async loadList(): Promise<void> {
		try {
			const response = await fetch('/api/themes');
			const names: unknown = await response.json();
			this.themes.set(Array.isArray(names) ? names.filter((name) => typeof name === 'string') : []);
		} catch {
			this.themes.set([]);
		}
	}

	async select(file: string): Promise<void> {
		this.current.set(file);
		localStorage.setItem(STORAGE_KEY, file);
		await this.#apply(file);
	}

	bindDock(api: DockviewApi | null): void {
		this.#dock = api;
		api?.updateOptions({ theme: this.dockTheme() });
	}

	async #apply(file: string): Promise<void> {
		const text = await this.#fetchText(file);
		if (text === null) return;
		const dockTheme: DockviewTheme = { ...themeDark, name: 'dashboard' };

		if (file.endsWith('.css')) {
			this.#setStyle('cd-theme-variables', '');
			this.#setStyle('cd-theme-stylesheet', text);
		} else {
			let parsed: unknown;
			try {
				parsed = JSON.parse(text);
			} catch (error) {
				this.error.set(`${file}: ${error instanceof Error ? error.message : String(error)}`);
				return;
			}
			const theme = readThemeFile(parsed);
			const declarations = theme.variables.map(([name, value]) => `${name}: ${value};`);
			if (theme.colorScheme) declarations.push(`--cd-color-scheme: ${theme.colorScheme};`);
			this.#setStyle('cd-theme-variables', `${THEME_SCOPE} {\n${declarations.join('\n')}\n}`);
			const sheet = theme.stylesheet ? await this.#fetchText(theme.stylesheet) : '';
			this.#setStyle('cd-theme-stylesheet', sheet ?? '');
			Object.assign(dockTheme, theme.dock);
			if (theme.colorScheme) dockTheme.colorScheme = theme.colorScheme;
		}

		this.error.set(null);
		this.dockTheme.set(dockTheme);
		this.#dock?.updateOptions({ theme: dockTheme });
	}

	async #fetchText(file: string): Promise<string | null> {
		try {
			const response = await fetch(`/api/themes/${encodeURIComponent(file)}`);
			if (!response.ok) throw new Error(`theme "${file}" not found`);
			return await response.text();
		} catch (error) {
			this.error.set(error instanceof Error ? error.message : String(error));
			return null;
		}
	}

	// Appended last in <head> so a theme overrides both the base stylesheet and dockview's injected one.
	#setStyle(id: string, css: string): void {
		let element = document.getElementById(id);
		if (!(element instanceof HTMLStyleElement)) {
			element = document.createElement('style');
			element.id = id;
		}
		element.textContent = css;
		document.head.appendChild(element);
	}
}
