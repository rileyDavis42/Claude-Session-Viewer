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
	estimatedCost: { usd: number; unpriced: number; pricing: { source: string; updatedAt: string | null; overrides: string[] } };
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
	size?: number;
}

export interface Message {
	uuid: string;
	role: 'user' | 'assistant';
	timestamp: string | null;
	/** True for harness-injected user messages (skill bodies, hook output). */
	injected: boolean;
	model: string | null;
	responseId: string | null;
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

export interface ResponseCost {
	usd: number;
	model: string;
	tokens: Tokens;
}

/** Response costs keyed by message uuid; result estimates keyed by `${uuid}:${blockIndex}`. */
export interface MessageCosts {
	responses: Record<string, ResponseCost>;
	results: Record<string, number>;
}
