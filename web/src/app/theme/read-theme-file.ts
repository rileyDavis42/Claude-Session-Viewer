import type { DockviewTheme } from 'dockview-core';

export interface ThemeFile {
	name: string | null;
	colorScheme: 'light' | 'dark' | null;
	variables: [string, string][];
	dock: Partial<Pick<DockviewTheme, 'gap' | 'dndTabIndicator' | 'tabGroupIndicator' | 'tabAnimation' | 'dndOverlayBorder'>>;
	stylesheet: string | null;
}

const VARIABLE_NAME = /^--[\w-]+$/;
// A value that could close the rule it is written into is dropped.
const UNSAFE_VALUE = /[{}<>]/;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneOf<const T extends string>(value: unknown, options: readonly T[]): T | undefined {
	return options.find((option) => option === value);
}

/** Reads a theme JSON file, keeping only the fields it understands. */
export function readThemeFile(value: unknown): ThemeFile {
	const source = isRecord(value) ? value : {};
	const variables: [string, string][] = [];
	if (isRecord(source['variables'])) {
		for (const [name, raw] of Object.entries(source['variables'])) {
			const text = typeof raw === 'number' ? String(raw) : raw;
			if (VARIABLE_NAME.test(name) && typeof text === 'string' && !UNSAFE_VALUE.test(text)) variables.push([name, text]);
		}
	}

	const dockSource = isRecord(source['dock']) ? source['dock'] : {};
	const dock: ThemeFile['dock'] = {};
	if (typeof dockSource['gap'] === 'number') dock.gap = dockSource['gap'];
	const dndTabIndicator = oneOf(dockSource['dndTabIndicator'], ['line', 'fill']);
	if (dndTabIndicator) dock.dndTabIndicator = dndTabIndicator;
	const tabGroupIndicator = oneOf(dockSource['tabGroupIndicator'], ['wrap', 'none']);
	if (tabGroupIndicator) dock.tabGroupIndicator = tabGroupIndicator;
	const tabAnimation = oneOf(dockSource['tabAnimation'], ['smooth', 'default']);
	if (tabAnimation) dock.tabAnimation = tabAnimation;
	if (typeof dockSource['dndOverlayBorder'] === 'string') dock.dndOverlayBorder = dockSource['dndOverlayBorder'];

	return {
		name: typeof source['name'] === 'string' ? source['name'] : null,
		colorScheme: oneOf(source['colorScheme'], ['light', 'dark']) ?? null,
		variables,
		dock,
		stylesheet: typeof source['stylesheet'] === 'string' ? source['stylesheet'] : null,
	};
}
