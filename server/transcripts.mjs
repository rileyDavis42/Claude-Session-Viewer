// Incremental reader for Claude Code transcript JSONL files. The entry format is internal to
// Claude Code and may change, so every field is read defensively.
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const MAX_TEXT = 20000;
const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'];
const NEWLINE = 0x0a;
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
		case 'tool_result':
			return { kind: 'tool_result', id: part.tool_use_id, isError: part.is_error === true, text: clip(resultText(part.content)) };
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
		title: null,
		firstPrompt: null,
	};
}

function ingest(state, entry) {
	if (typeof entry.cwd === 'string') {
		state.cwd = entry.cwd;
		state.dirs.add(entry.cwd);
	}
	if (typeof entry.customTitle === 'string') state.title = entry.customTitle;
	if (entry.type !== 'user' && entry.type !== 'assistant') return;
	const message = entry.message;
	if (!message) return;

	// Agents often edit a worktree by absolute path without changing cwd, so edited paths locate the repo too.
	if (Array.isArray(message.content)) {
		for (const part of message.content) {
			const filePath = part?.type === 'tool_use' && EDIT_TOOLS.includes(part.name) ? part.input?.file_path : null;
			if (typeof filePath === 'string') state.dirs.add(dirname(filePath));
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

	if (entry.type === 'user' && state.firstPrompt === null && entry.isMeta !== true) {
		const text = blocks.find((block) => block.kind === 'text')?.text;
		if (text) state.firstPrompt = text.replace(/\s+/g, ' ').slice(0, 90);
	}

	state.messages.push({
		uuid: entry.uuid ?? `${state.messages.length}`,
		role: entry.type,
		timestamp: entry.timestamp ?? null,
		model: message.model ?? null,
		blocks,
	});
}

/** Reads whatever was appended since the last call and returns the cumulative parsed state. */
export async function readTranscript(path) {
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
