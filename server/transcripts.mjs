// Incremental reader for Claude Code transcript JSONL files. The entry format is internal to
// Claude Code and may change, so every field is read defensively.
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { costOf } from './pricing.mjs';

const MAX_TEXT = 20000;
const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'];
const NEWLINE = 0x0a;
const CHARS_PER_TOKEN = 3.5;
const cache = new Map();

function clip(text) {
	return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… [${text.length - MAX_TEXT} more characters]` : text;
}

function resultText(content) {
	if (typeof content === 'string') return content;
	if (!Array.isArray(content)) return '';
	return content.map((part) => (typeof part?.text === 'string' ? part.text : `[${part?.type ?? 'unknown'}]`)).join('\n');
}

function toBlock(part) {
	switch (part?.type) {
		case 'text':
			return { kind: 'text', text: clip(String(part.text ?? '')) };
		case 'thinking':
			return { kind: 'thinking', text: clip(String(part.thinking ?? '')) };
		case 'tool_use':
			return { kind: 'tool_use', id: part.id, name: String(part.name ?? ''), text: clip(JSON.stringify(part.input ?? {}, null, 2)) };
		case 'tool_result': {
			const text = resultText(part.content);
			return { kind: 'tool_result', id: part.tool_use_id, isError: part.is_error === true, text: clip(text), size: text.length };
		}
		default:
			return { kind: 'other', text: `[${part?.type ?? 'unknown'}]` };
	}
}

function newState() {
	return {
		offset: 0,
		remainder: Buffer.alloc(0),
		messages: [],
		usageByMessageId: new Map(),
		toolCalls: [],
		toolCallsById: new Map(),
		cwd: null,
		dirs: new Set(),
		writtenFiles: new Set(),
		title: null,
		aiTitle: null,
		firstPrompt: null,
		firstPromptIsWeak: false,
	};
}

const TITLE_LENGTH = 90;
const COMMAND_NAME = /<command-name>([\s\S]*?)<\/command-name>/;
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;
const BASH_INPUT = /<bash-input>([\s\S]*?)<\/bash-input>/;
const WRAPPER_BLOCKS = /<(local-command-[\w-]+|system-reminder|bash-[\w-]+|command-[\w-]+)>[\s\S]*?<\/\1>/g;

/**
 * Turns a user prompt into a session title: slash commands and ! commands read as typed, and
 * Claude Code's wrapper blocks are dropped. An argument-less command such as /login is "weak",
 * so a later real prompt replaces it.
 */
function promptTitle(text) {
	const command = text.match(COMMAND_NAME)?.[1]?.trim();
	if (command) {
		const args = text.match(COMMAND_ARGS)?.[1]?.trim() ?? '';
		const name = command.startsWith('/') ? command : `/${command}`;
		return { text: `${name} ${args}`.replace(/\s+/g, ' ').trim().slice(0, TITLE_LENGTH), weak: args === '' };
	}
	const bash = text.match(BASH_INPUT)?.[1]?.trim();
	if (bash) return { text: `! ${bash}`.replace(/\s+/g, ' ').slice(0, TITLE_LENGTH), weak: true };
	const plain = text.replace(WRAPPER_BLOCKS, ' ').replace(/\s+/g, ' ').trim();
	if (plain.startsWith('[Request interrupted')) return null;
	return plain ?{ text: plain.slice(0, TITLE_LENGTH), weak: false } : null;
}

function ingest(state, entry) {
	if (typeof entry.cwd === 'string') {
		state.cwd = entry.cwd;
		state.dirs.add(entry.cwd);
	}
	// A name the user set wins; Claude Code's generated ai-title names the sessions they haven't renamed.
	if (typeof entry.customTitle === 'string') state.title = entry.customTitle;
	if (typeof entry.aiTitle === 'string') state.aiTitle = entry.aiTitle;
	if (entry.type !== 'user' && entry.type !== 'assistant') return;
	const message = entry.message;
	if (!message) return;

	// Agents often edit a worktree by absolute path without changing cwd, so edited paths locate the repo too.
	if (Array.isArray(message.content)) {
		for (const part of message.content) {
			const filePath = part?.type === 'tool_use' && EDIT_TOOLS.includes(part.name) ? part.input?.file_path : null;
			if (typeof filePath === 'string') {
				state.dirs.add(dirname(filePath));
				state.writtenFiles.add(filePath);
			}
		}
	}

	if (entry.type === 'assistant' && message.usage && typeof message.id === 'string') {
		state.usageByMessageId.set(message.id, message.usage);
	}

	const parts = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : Array.isArray(message.content) ? message.content : [];
	const blocks = parts.map(toBlock).filter((block) => block.kind !== 'thinking' || block.text.length > 0);
	if (blocks.length === 0) return;

	for (const block of blocks) {
		if (block.kind === 'tool_use') {
			const call = { id: block.id, name: block.name, input: block.text.slice(0, 600), timestamp: entry.timestamp ?? null, isError: false };
			state.toolCalls.push(call);
			state.toolCallsById.set(block.id, call);
		} else if (block.kind === 'tool_result' && block.isError) {
			const call = state.toolCallsById.get(block.id);
			if (call) call.isError = true;
		}
	}

	if (entry.type === 'user' && (state.firstPrompt === null || state.firstPromptIsWeak) && entry.isMeta !== true) {
		const text = blocks.find((block) => block.kind === 'text')?.text;
		const prompt = text ? promptTitle(text) : null;
		if (prompt && (state.firstPrompt === null || !prompt.weak)) {
			state.firstPrompt = prompt.text;
			state.firstPromptIsWeak = prompt.weak;
		}
	}

	state.messages.push({
		uuid: entry.uuid ?? `${state.messages.length}`,
		role: entry.type,
		timestamp: entry.timestamp ?? null,
		// Skill bodies and hook output are logged as user messages with isMeta; the UI labels them so they don't pass for a typed prompt.
		injected: entry.type === 'user' && entry.isMeta === true,
		model: message.model ?? null,
		responseId: entry.type === 'assistant' && typeof message.id === 'string' ? message.id : null,
		blocks,
	});
}

/** Reads whatever was appended since the last call and returns the cumulative parsed state. */
export function readTranscript(path) {
	// Callers overlap (SSE refresh, several API requests). Two reads starting from the same offset would ingest the same lines twice, so each file's reads run one at a time.
	const run = (inFlight.get(path) ?? Promise.resolve()).then(() => readNew(path));
	const tail = run.catch(() => {});
	inFlight.set(path, tail);
	void tail.then(() => {
		if (inFlight.get(path) === tail) inFlight.delete(path);
	});
	return run;
}

const inFlight = new Map();

async function readNew(path) {
	let state = cache.get(path);
	if (!state) {
		state = newState();
		cache.set(path, state);
	}
	const info = await stat(path).catch(() => null);
	if (!info) return state;
	if (info.size < state.offset) {
		state = newState();
		cache.set(path, state);
	}
	if (info.size === state.offset) return state;

	const handle = await open(path, 'r');
	const chunk = Buffer.alloc(info.size - state.offset);
	try {
		await handle.read(chunk, 0, chunk.length, state.offset);
	} finally {
		await handle.close();
	}
	state.offset = info.size;

	// Cut on a newline byte so a multi-byte character split across reads is never decoded in halves.
	const pending = Buffer.concat([state.remainder, chunk]);
	const lastNewline = pending.lastIndexOf(NEWLINE);
	state.remainder = pending.subarray(lastNewline + 1);
	if (lastNewline < 0) return state;

	for (const line of pending.subarray(0, lastNewline).toString('utf8').split('\n')) {
		if (!line.trim()) continue;
		try {
			ingest(state, JSON.parse(line));
		} catch {
			// A malformed line is skipped rather than failing the whole transcript.
		}
	}
	return state;
}

export function sumUsage(state) {
	const totals = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
	for (const usage of state.usageByMessageId.values()) {
		totals.input += Number(usage.input_tokens) || 0;
		totals.output += Number(usage.output_tokens) || 0;
		totals.cacheWrite += Number(usage.cache_creation_input_tokens) || 0;
		totals.cacheRead += Number(usage.cache_read_input_tokens) || 0;
	}
	return totals;
}

/**
 * Cost of each API response, keyed by the uuid of the response's last transcript line, and an
 * estimate for each tool result: the next response's newly-cached input, split by result size.
 */
export function messageCosts(state) {
	const lastLine = new Map();
	const results = {};
	let pending = [];

	const settle = (response) => {
		const cost = costOf(response.model, state.usageByMessageId.get(response.responseId));
		const totalSize = pending.reduce((sum, result) => sum + result.size, 0);
		const addedTokens = cost ? cost.tokens.input + cost.tokens.cacheWrite : 0;
		if (cost && totalSize > 0 && addedTokens > 0) {
			const perToken = (cost.parts.input + cost.parts.cacheWrite) / addedTokens;
			// After a cache expiry the whole context is re-written, so a result is never billed beyond its own size.
			for (const result of pending) {
				const share = (addedTokens * result.size) / totalSize;
				results[result.key] = Math.min(share, result.size / CHARS_PER_TOKEN) * perToken;
			}
		}
		pending = [];
	};

	for (const message of state.messages) {
		if (message.responseId) {
			if (!lastLine.has(message.responseId)) settle(message);
			lastLine.set(message.responseId, message);
		} else {
			message.blocks.forEach((block, index) => {
				if (block.kind === 'tool_result') pending.push({ key: `${message.uuid}:${index}`, size: block.size ?? block.text.length });
			});
		}
	}

	const responses = {};
	for (const [responseId, message] of lastLine) {
		const cost = costOf(message.model, state.usageByMessageId.get(responseId));
		if (cost && cost.usd > 0) responses[message.uuid] = { usd: cost.usd, model: message.model, tokens: cost.tokens };
	}
	return { responses, results };
}

export function sumCost(state) {
	let usd = 0;
	let unpriced = 0;
	const models = new Map(state.messages.filter((message) => message.responseId).map((message) => [message.responseId, message.model]));
	for (const [responseId, usage] of state.usageByMessageId) {
		const cost = costOf(models.get(responseId), usage);
		if (cost) usd += cost.usd;
		else unpriced++;
	}
	return { usd, unpriced };
}

function subagentDir(transcriptPath) {
	return join(transcriptPath.replace(/\.jsonl$/, ''), 'subagents');
}

/** Lists subagent transcripts stored beside a session transcript. */
export async function listSubagents(transcriptPath) {
	const dir = subagentDir(transcriptPath);
	const names = await readdir(dir).catch(() => []);
	const agents = [];
	for (const name of names) {
		if (!name.startsWith('agent-') || !name.endsWith('.jsonl')) continue;
		const id = basename(name, '.jsonl').slice('agent-'.length);
		let meta = {};
		try {
			meta = JSON.parse(await readFile(join(dir, `agent-${id}.meta.json`), 'utf8'));
		} catch {
			// Metadata is optional.
		}
		agents.push({ id, path: join(dir, name), type: meta.agentType ?? 'subagent', description: meta.description ?? '' });
	}
	return agents;
}

/** A cheap fingerprint of every transcript in a session, used to detect new activity. */
export async function sessionSignature(transcriptPath) {
	const sizes = [];
	const main = await stat(transcriptPath).catch(() => null);
	sizes.push(main ? main.size : -1);
	const dir = subagentDir(transcriptPath);
	const names = await readdir(dir).catch(() => []);
	for (const name of names) {
		if (!name.endsWith('.jsonl')) continue;
		const info = await stat(join(dir, name)).catch(() => null);
		sizes.push(`${name}:${info ? info.size : -1}`);
	}
	return sizes.join('|');
}
