import type { DockviewPanelApi } from 'dockview-core';

export interface PanelContext {
	api: DockviewPanelApi;
	params: Record<string, unknown>;
}
