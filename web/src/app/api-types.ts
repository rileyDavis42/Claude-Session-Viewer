export interface SessionSummary {
	id: string;
	title: string;
	cwd: string | null;
	updatedAt: number;
	hooked: boolean;
}

export interface Tokens {
	input: number;
	output: number;
	cacheWrite: number;
	cacheRead: number;
}

export interface AgentSummary {
	id: string;
	type: string;
	description: string;
	messages: number;
	tokens: Tokens;
}

export interface McpCall {
	agent: string;
	agentType: string;
	server: string;
	tool: string;
	input: string;
	timestamp: string | null;
	isError: boolean;
}

export interface SessionStatus {
	costUsd: number | null;
	durationMs: number | null;
	linesAdded: number | null;
	linesRemoved: number | null;
	contextPercent: number | null;
	model: string | null;
	at: number;
}

export interface SessionDetail {
	id: string;
	title: string;
	cwd: string | null;
	hooked: boolean;
	status: SessionStatus | null;
	tokens: Tokens;
	agents: AgentSummary[];
	tools: { name: string; count: number }[];
	mcpCalls: McpCall[];
}

export interface Block {
	kind: 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'other';
	text: string;
	id?: string;
	name?: string;
	isError?: boolean;
}

export interface Message {
	uuid: string;
	role: 'user' | 'assistant';
	timestamp: string | null;
	model: string | null;
	blocks: Block[];
}

export interface MessagePage {
	total: number;
	messages: Message[];
}

export interface RepoDiff {
	root: string;
	label: string;
	diff: string;
	untrackedOmitted: number;
}

export type DiffBase = 'session' | 'branch' | 'uncommitted';
