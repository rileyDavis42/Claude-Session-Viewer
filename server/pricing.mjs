// Per-token model prices, kept current from LiteLLM's community-maintained table so a new model or
// a price change needs no code edit. A local pricing.json overrides any entry.
import { watchFile } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE_URL = process.env.CLAUDE_DASHBOARD_PRICING_URL || 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const CACHE_FILE = join(HERE, '.pricing-cache.json');
const OVERRIDE_FILE = join(HERE, '..', 'pricing.json');
const REFRESH_MS = 12 * 60 * 60 * 1000;
const UNKNOWN_MODEL_RETRY_MS = 60 * 60 * 1000;
const LONG_CONTEXT_TOKENS = 200_000;
const FIELDS = [
	'input_cost_per_token',
	'output_cost_per_token',
	'cache_creation_input_token_cost',
	'cache_creation_input_token_cost_above_1hr',
	'cache_read_input_token_cost',
	'input_cost_per_token_above_200k_tokens',
	'output_cost_per_token_above_200k_tokens',
	'cache_creation_input_token_cost_above_200k_tokens',
	'cache_read_input_token_cost_above_200k_tokens',
];

let fetched = { updatedAt: null, models: {} };
let overrides = {};
let lastFetchAttempt = 0;
let onChange = () => {};

function keepClaude(table) {
	const models = {};
	for (const [name, entry] of Object.entries(table ?? {})) {
		if (!name.startsWith('claude-') || typeof entry?.input_cost_per_token !== 'number') continue;
		models[name] = Object.fromEntries(FIELDS.filter((field) => typeof entry[field] === 'number').map((field) => [field, entry[field]]));
	}
	return models;
}

async function refresh() {
	lastFetchAttempt = Date.now();
	try {
		const response = await fetch(SOURCE_URL, { signal: AbortSignal.timeout(20_000) });
		if (!response.ok) throw new Error(`price table returned ${response.status}`);
		const models = keepClaude(await response.json());
		if (Object.keys(models).length === 0) throw new Error('price table had no Claude models');
		fetched = { updatedAt: new Date().toISOString(), models };
		await writeFile(CACHE_FILE, JSON.stringify(fetched));
		onChange();
	} catch (error) {
		console.warn(`Pricing refresh failed, keeping ${fetched.updatedAt ?? 'no'} prices: ${error.message}`);
	}
}

async function loadOverrides() {
	try {
		overrides = JSON.parse(await readFile(OVERRIDE_FILE, 'utf8'))?.models ?? {};
	} catch {
		overrides = {};
	}
	onChange();
}

/** Loads cached prices, then keeps them fresh in the background; listener fires when prices change. */
export async function startPricing(listener) {
	try {
		fetched = JSON.parse(await readFile(CACHE_FILE, 'utf8'));
	} catch {
		// No cache yet; the first refresh fills it.
	}
	await loadOverrides();
	onChange = listener;
	watchFile(OVERRIDE_FILE, { interval: 2000 }, () => void loadOverrides());
	const age = fetched.updatedAt ? Date.now() - Date.parse(fetched.updatedAt) : Infinity;
	if (age > REFRESH_MS) void refresh();
	setInterval(() => void refresh(), REFRESH_MS).unref();
}

export function pricingInfo() {
	return { source: SOURCE_URL, updatedAt: fetched.updatedAt, overrides: Object.keys(overrides) };
}

function ratesFor(model) {
	if (typeof model !== 'string') return null;
	const base = model.replace(/\[.*\]$/, '');
	const candidates = [base, base.replace(/-\d{8}$/, '')];
	for (const name of candidates) {
		const rates = overrides[name] ?? fetched.models[name];
		if (rates) return { ...fetched.models[name], ...overrides[name] };
	}
	// A model newer than the cached table: look again, at most hourly, and price it once it appears.
	if (Date.now() - lastFetchAttempt > UNKNOWN_MODEL_RETRY_MS) void refresh();
	return null;
}

function tokensOf(usage) {
	return {
		input: Number(usage?.input_tokens) || 0,
		output: Number(usage?.output_tokens) || 0,
		cacheWrite: Number(usage?.cache_creation_input_tokens) || 0,
		cacheRead: Number(usage?.cache_read_input_tokens) || 0,
	};
}

/** Dollar cost of one API response, or null when the model has no known price. */
export function costOf(model, usage) {
	const rates = ratesFor(model);
	if (!rates) return null;
	const tokens = tokensOf(usage);
	const long = tokens.input + tokens.cacheWrite + tokens.cacheRead > LONG_CONTEXT_TOKENS;
	const rate = (field) => (long ? rates[`${field}_above_200k_tokens`] : undefined) ?? rates[field] ?? 0;
	// Claude Code writes 1-hour cache entries, billed at 2x input rather than the 5-minute 1.25x.
	const oneHour = Math.min(tokens.cacheWrite, Number(usage?.cache_creation?.ephemeral_1h_input_tokens) || 0);
	const fiveMinuteRate = rate('cache_creation_input_token_cost') || rate('input_cost_per_token') * 1.25;
	const oneHourRate = rates.cache_creation_input_token_cost_above_1hr ?? rate('input_cost_per_token') * 2;
	const parts = {
		input: tokens.input * rate('input_cost_per_token'),
		output: tokens.output * rate('output_cost_per_token'),
		cacheWrite: (tokens.cacheWrite - oneHour) * fiveMinuteRate + oneHour * oneHourRate,
		cacheRead: tokens.cacheRead * rate('cache_read_input_token_cost'),
	};
	return { usd: parts.input + parts.output + parts.cacheWrite + parts.cacheRead, parts, tokens };
}
