// Local-only dashboard server: receives Claude Code hook and status line payloads, reads session
// transcripts, runs git diff, and serves the built Angular app.
import { createServer } from 'node:http';
import { watch } from 'node:fs';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffRepo, headSha, isLinkedWorktree, repoRoot } from './git.mjs';
import { pricingInfo, startPricing } from './pricing.mjs';
import { listSubagents, messageCosts, readTranscript, sessionSignature, sumCost, sumUsage } from './transcripts.mjs';

const PORT = Number(process.env.CLAUDE_DASHBOARD_PORT) || 4777;
const HOST = '127.0.0.1';
const HERE = dirname(fileURLToPath(import.meta.url));
const STATIC_ROOT = join(HERE, '..', 'web', 'dist', 'web', 'browser');
const STATE_FILE = join(HERE, '.state.json');
const PROJECTS_DIR = join(homedir(), '.claude', 'projects');
const THEMES_DIR = process.env.CLAUDE_DASHBOARD_THEMES || join(HERE, '..', 'themes');
const THEME_FILE = /^[\w.-]+\.(json|css)$/;
const DISCOVERED_SESSIONS = 15;
const POLL_MS = 1000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.ico': 'image/x-icon',
	'.map': 'application/json',
};

/** sessionId -> { id, transcriptPath, cwd, baselines: { [repoRoot]: sha }, status, updatedAt } */
const sessions = new Map();
const rootByCwd = new Map();
const streams = new Set();
let saveTimer = null;

async function loadState() {
	try {
		const saved = JSON.parse(await readFile(STATE_FILE, 'utf8'));
		for (const session of saved.sessions ?? []) sessions.set(session.id, session);
	} catch {
		// First run, or an unreadable state file: start empty.
	}
}

function scheduleSave() {
	if (saveTimer) return;
	saveTimer = setTimeout(() => {
		saveTimer = null;
		writeFile(STATE_FILE, JSON.stringify({ sessions: [...sessions.values()] })).catch(() => {});
	}, 500);
}

function ensureSession(id) {
	let session = sessions.get(id);
	if (!session) {
		session = { id, transcriptPath: null, cwd: null, baselines: {}, status: null, updatedAt: Date.now() };
		sessions.set(id, session);
	}
	return session;
}

async function rootFor(cwd) {
	if (!rootByCwd.has(cwd)) rootByCwd.set(cwd, await repoRoot(cwd));
	return rootByCwd.get(cwd);
}

// The first time a session is seen in a repo (or worktree), HEAD is remembered as its diff baseline.
async function recordBaseline(session, cwd) {
	const root = await rootFor(cwd);
	if (!root || session.baselines[root]) return;
	const sha = await headSha(root);
	if (sha && !session.baselines[root]) {
		session.baselines[root] = sha;
		scheduleSave();
	}
}

async function listThemes() {
	const names = await readdir(THEMES_DIR).catch(() => []);
	return names.filter((name) => THEME_FILE.test(name)).sort();
}

async function serveTheme(res, name) {
	const body = THEME_FILE.test(name) ? await readFile(join(THEMES_DIR, name), 'utf8').catch(() => null) : null;
	if (body === null) {
		sendJson(res, 404, { error: 'unknown theme' });
		return;
	}
	res.writeHead(200, { 'Content-Type': name.endsWith('.css') ? MIME['.css'] : MIME['.json'], 'Cache-Control': 'no-store' });
	res.end(body);
}

// Editors save in several writes, so a burst of change events becomes one reload.
function watchThemes() {
	let timer = null;
	try {
		watch(THEMES_DIR, () => {
			clearTimeout(timer);
			timer = setTimeout(() => {
				for (const stream of streams) stream.res.write(`event: theme\ndata: ${Date.now()}\n\n`);
			}, 150);
		});
	} catch {
		console.warn(`Theme folder not found, live theme reload is off: ${THEMES_DIR}`);
	}
}

function notify(sessionId) {
	for (const stream of streams) {
		if (stream.sessionId === sessionId) stream.res.write(`event: changed\ndata: ${Date.now()}\n\n`);
	}
}

async function onHook(payload) {
	if (typeof payload?.session_id !== 'string') return;
	const session = ensureSession(payload.session_id);
	if (typeof payload.transcript_path === 'string') session.transcriptPath = payload.transcript_path;
	if (typeof payload.cwd === 'string') {
		session.cwd ??= payload.cwd;
		await recordBaseline(session, payload.cwd);
	}
	session.updatedAt = Date.now();
	scheduleSave();
	notify(session.id);
}

function onStatus(payload) {
	if (typeof payload?.session_id !== 'string') return;
	const session = ensureSession(payload.session_id);
	if (typeof payload.transcript_path === 'string') session.transcriptPath = payload.transcript_path;
	session.status = {
		costUsd: payload.cost?.total_cost_usd ?? null,
		durationMs: payload.cost?.total_duration_ms ?? null,
		linesAdded: payload.cost?.total_lines_added ?? null,
		linesRemoved: payload.cost?.total_lines_removed ?? null,
		contextPercent: payload.context_window?.used_percentage ?? null,
		model: payload.model?.display_name ?? payload.model?.id ?? null,
		at: Date.now(),
	};
	session.updatedAt = Date.now();
	scheduleSave();
	notify(session.id);
}

// Sessions that never sent a hook are still listed, straight from the transcripts on disk.
async function discoverSessions() {
	const found = [];
	const projects = await readdir(PROJECTS_DIR).catch(() => []);
	for (const project of projects) {
		const dir = join(PROJECTS_DIR, project);
		const names = await readdir(dir).catch(() => []);
		for (const name of names) {
			if (!name.endsWith('.jsonl')) continue;
			const path = join(dir, name);
			const info = await stat(path).catch(() => null);
			if (info?.isFile()) found.push({ id: name.slice(0, -'.jsonl'.length), path, mtime: info.mtimeMs });
		}
	}
	found.sort((a, b) => b.mtime - a.mtime);
	for (const item of found.slice(0, DISCOVERED_SESSIONS)) {
		const session = ensureSession(item.id);
		session.transcriptPath ??= item.path;
		session.updatedAt = Math.max(session.updatedAt ?? 0, item.mtime);
		if (!sessions.get(item.id)?.discoveredAt) session.discoveredAt = item.mtime;
	}
}

async function listSessions() {
	await discoverSessions();
	const rows = [];
	for (const session of sessions.values()) {
		if (!session.transcriptPath) continue;
		const info = await stat(session.transcriptPath).catch(() => null);
		if (!info) continue;
		const state = await readTranscript(session.transcriptPath);
		rows.push({
			id: session.id,
			title: state.title ?? state.aiTitle ?? state.firstPrompt ?? session.id,
			cwd: session.cwd ?? state.cwd,
			updatedAt: Math.max(info.mtimeMs, session.status?.at ?? 0),
			hooked: Object.keys(session.baselines).length > 0,
		});
	}
	rows.sort((a, b) => b.updatedAt - a.updatedAt);
	return rows.slice(0, DISCOVERED_SESSIONS);
}

async function agentsOf(session) {
	const agents = [{ id: 'main', path: session.transcriptPath, type: 'main', description: 'Main agent' }];
	return agents.concat(await listSubagents(session.transcriptPath));
}

function splitMcpName(name) {
	const parts = name.split('__');
	return { server: parts[1] ?? '', tool: parts.slice(2).join('__') };
}

async function sessionDetail(session) {
	const totals = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
	const toolCounts = new Map();
	const mcpCalls = [];
	const agents = [];
	const estimate = { usd: 0, unpriced: 0 };
	let main = null;

	for (const agent of await agentsOf(session)) {
		const state = await readTranscript(agent.path);
		if (agent.id === 'main') main = state;
		const tokens = sumUsage(state);
		for (const key of Object.keys(totals)) totals[key] += tokens[key];
		const cost = sumCost(state);
		estimate.usd += cost.usd;
		estimate.unpriced += cost.unpriced;
		for (const call of state.toolCalls) {
			toolCounts.set(call.name, (toolCounts.get(call.name) ?? 0) + 1);
			if (call.name.startsWith('mcp__')) {
				mcpCalls.push({ agent: agent.id, agentType: agent.type, ...splitMcpName(call.name), input: call.input, timestamp: call.timestamp, isError: call.isError });
			}
		}
		agents.push({ id: agent.id, type: agent.type, description: agent.description, messages: state.messages.length, tokens });
	}

	mcpCalls.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
	return {
		id: session.id,
		title: main?.title ?? main?.aiTitle ?? main?.firstPrompt ?? session.id,
		cwd: session.cwd ?? main?.cwd ?? null,
		hooked: Object.keys(session.baselines).length > 0,
		status: session.status,
		tokens: totals,
		estimatedCost: { ...estimate, pricing: pricingInfo() },
		agents,
		tools: [...toolCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
		mcpCalls,
	};
}

async function sessionMessages(session, agentId, since) {
	const agent = (await agentsOf(session)).find((candidate) => candidate.id === agentId);
	if (!agent) return { total: 0, messages: [] };
	const state = await readTranscript(agent.path);
	return { total: state.messages.length, messages: state.messages.slice(since) };
}

async function sessionCosts(session, agentId) {
	const agent = (await agentsOf(session)).find((candidate) => candidate.id === agentId);
	if (!agent) return { responses: {}, results: {} };
	return messageCosts(await readTranscript(agent.path));
}

// Every repo the session worked in, found from hook cwds, transcript cwds and edited file paths.
async function sessionRoots(session) {
	const dirs = new Set();
	if (session.cwd) dirs.add(session.cwd);
	for (const agent of await agentsOf(session)) {
		const state = await readTranscript(agent.path);
		for (const dir of state.dirs) dirs.add(dir);
	}
	const roots = new Set(Object.keys(session.baselines));
	for (const dir of dirs) {
		const root = await rootFor(dir);
		if (root) roots.add(root);
	}
	const worktrees = [];
	for (const root of roots) {
		if (await isLinkedWorktree(root)) worktrees.push(root);
	}
	// A session that works in a worktree is launched from the primary checkout, whose own changes are unrelated.
	return worktrees.length > 0 ? worktrees : [...roots];
}

async function sessionDiff(session, mode) {
	const roots = await sessionRoots(session);
	const repos = [];
	for (const root of roots) repos.push(await diffRepo(root, mode, session.baselines[root]));
	return { repos };
}

function sendJson(res, status, body) {
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(body));
}

function readBody(req) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		req.on('data', (chunk) => {
			size += chunk.length;
			if (size > MAX_BODY_BYTES) {
				reject(new Error('body too large'));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
		req.on('error', reject);
	});
}

// Transcripts and diffs are sensitive, so only pages served from this machine may read them.
function isLocalRequest(req) {
	const allowedHosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`, 'localhost:4200', '127.0.0.1:4200'];
	if (!allowedHosts.includes(req.headers.host ?? '')) return false;
	const origin = req.headers.origin;
	if (!origin) return true;
	try {
		return ['localhost', '127.0.0.1'].includes(new URL(origin).hostname);
	} catch {
		return false;
	}
}

function openStream(req, res, sessionId) {
	res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
	res.write(': connected\n\n');
	const stream = { res, sessionId };
	streams.add(stream);
	let lastSignature = null;
	let polling = false;
	const timer = setInterval(async () => {
		const session = sessions.get(sessionId);
		if (polling || !session?.transcriptPath) return;
		polling = true;
		try {
			const signature = await sessionSignature(session.transcriptPath);
			if (lastSignature !== null && signature !== lastSignature) res.write(`event: changed\ndata: ${Date.now()}\n\n`);
			lastSignature = signature;
		} finally {
			polling = false;
		}
	}, POLL_MS);
	req.on('close', () => {
		clearInterval(timer);
		streams.delete(stream);
	});
}

async function serveStatic(res, pathname) {
	const relative = normalize(decodeURIComponent(pathname)).replace(/^([/\\]|\.\.[/\\]?)+/, '');
	let file = join(STATIC_ROOT, relative || 'index.html');
	if (!file.startsWith(STATIC_ROOT)) file = join(STATIC_ROOT, 'index.html');
	let body = await readFile(file).catch(() => null);
	if (body === null) {
		file = join(STATIC_ROOT, 'index.html');
		body = await readFile(file).catch(() => null);
	}
	if (body === null) {
		res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
		res.end('The dashboard UI is not built yet. Run "npm run build" in the web folder.');
		return;
	}
	res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
	res.end(body);
}

async function handle(req, res) {
	if (!isLocalRequest(req)) {
		sendJson(res, 403, { error: 'forbidden' });
		return;
	}
	const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);
	const segments = url.pathname.split('/').filter(Boolean);

	if (req.method === 'POST' && (url.pathname === '/hook' || url.pathname === '/status')) {
		const payload = JSON.parse(await readBody(req));
		if (url.pathname === '/hook') await onHook(payload);
		else onStatus(payload);
		sendJson(res, 200, {});
		return;
	}
	if (req.method !== 'GET') {
		sendJson(res, 405, { error: 'method not allowed' });
		return;
	}
	if (url.pathname === '/api/events') {
		openStream(req, res, url.searchParams.get('session') ?? '');
		return;
	}
	if (url.pathname === '/api/themes') {
		sendJson(res, 200, await listThemes());
		return;
	}
	if (segments[0] === 'api' && segments[1] === 'themes' && segments[2]) {
		await serveTheme(res, decodeURIComponent(segments[2]));
		return;
	}
	if (url.pathname === '/api/sessions') {
		sendJson(res, 200, await listSessions());
		return;
	}
	if (segments[0] === 'api' && segments[1] === 'sessions' && segments[2]) {
		const session = sessions.get(segments[2]);
		if (!session?.transcriptPath) {
			sendJson(res, 404, { error: 'unknown session' });
			return;
		}
		if (segments[3] === undefined) sendJson(res, 200, await sessionDetail(session));
		else if (segments[3] === 'messages') {
			const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
			sendJson(res, 200, await sessionMessages(session, url.searchParams.get('agent') ?? 'main', since));
		} else if (segments[3] === 'costs') sendJson(res, 200, await sessionCosts(session, url.searchParams.get('agent') ?? 'main'));
		else if (segments[3] === 'diff') sendJson(res, 200, await sessionDiff(session, url.searchParams.get('base') ?? 'session'));
		else sendJson(res, 404, { error: 'not found' });
		return;
	}
	if (segments[0] === 'api') {
		sendJson(res, 404, { error: 'not found' });
		return;
	}
	await serveStatic(res, url.pathname);
}

await loadState();
await startPricing(() => {
	for (const stream of streams) stream.res.write(`event: changed\ndata: ${Date.now()}\n\n`);
});
watchThemes();
createServer((req, res) => {
	handle(req, res).catch((error) => {
		if (!res.headersSent) sendJson(res, 500, { error: String(error?.message ?? error) });
		else res.end();
	});
}).listen(PORT, HOST, () => {
	console.log(`Claude dashboard: http://localhost:${PORT}`);
});
