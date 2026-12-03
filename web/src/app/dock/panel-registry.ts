import type { InputSignal, Type } from '@angular/core';
import { AgentsPanel } from '../panels/agents-panel';
import { CostPanel } from '../panels/cost-panel';
import { DiffPanel } from '../panels/diff-panel';
import { McpPanel } from '../panels/mcp-panel';
import { MessagesPanel } from '../panels/messages-panel';
import { TokensPanel } from '../panels/tokens-panel';
import { ToolsPanel } from '../panels/tools-panel';
import type { PanelContext } from './panel-context';

export interface DockPanel {
	readonly context: InputSignal<PanelContext>;
}

export interface PanelDefinition {
	kind: string;
	label: string;
	component: Type<DockPanel>;
	/** Several instances may be open at once, each with its own params. */
	multiple: boolean;
	title(params: Record<string, unknown>): string;
}

const fixed = (label: string) => () => label;

export const PANELS: readonly PanelDefinition[] = [
	{
		kind: 'messages',
		label: 'Messages',
		component: MessagesPanel,
		multiple: true,
		title: (params) => `Messages · ${typeof params['agentLabel'] === 'string' ? params['agentLabel'] : 'main'}`,
	},
	{ kind: 'diff', label: 'Changes', component: DiffPanel, multiple: false, title: fixed('Changes') },
	{ kind: 'cost', label: 'Cost', component: CostPanel, multiple: false, title: fixed('Cost') },
	{ kind: 'tokens', label: 'Tokens', component: TokensPanel, multiple: false, title: fixed('Tokens') },
	{ kind: 'agents', label: 'Agents', component: AgentsPanel, multiple: false, title: fixed('Agents') },
	{ kind: 'mcp', label: 'MCP calls', component: McpPanel, multiple: false, title: fixed('MCP calls') },
	{ kind: 'tools', label: 'Tools', component: ToolsPanel, multiple: false, title: fixed('Tools') },
];

export const PANELS_BY_KIND = new Map(PANELS.map((panel) => [panel.kind, panel]));
