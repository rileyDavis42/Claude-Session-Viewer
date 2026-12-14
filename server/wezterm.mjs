// Thin wrapper over `wezterm cli`, used to type a message into the pane a Claude Code session runs in.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';

// Inside a WezTerm pane, WEZTERM_EXECUTABLE is the running build's wezterm-gui, and its sibling wezterm is the CLI
// that speaks the same mux protocol. A wezterm on PATH can be another version, which fails to decode replies.
function weztermPath() {
	if (process.env.CLAUDE_DASHBOARD_WEZTERM) return process.env.CLAUDE_DASHBOARD_WEZTERM;
	const gui = process.env.WEZTERM_EXECUTABLE;
	return gui ? join(dirname(gui), process.platform === 'win32' ? 'wezterm.exe' : 'wezterm') : 'wezterm';
}

const WEZTERM = weztermPath();
const TIMEOUT_MS = 5000;

// No shell and no argv text: the message travels on stdin, so nothing in it can be parsed as a command.
function run(args, input) {
	return new Promise((resolve, reject) => {
		const child = spawn(WEZTERM, ['cli', ...args], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
		let stdout = '';
		let stderr = '';
		const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
		child.stdout.on('data', (chunk) => (stdout += chunk));
		child.stderr.on('data', (chunk) => (stderr += chunk));
		child.on('error', (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.on('close', (code) => {
			clearTimeout(timer);
			if (code === 0) resolve(stdout);
			else reject(new Error(stderr.trim() || `wezterm exited with ${code}`));
		});
		child.stdin.on('error', () => {});
		child.stdin.end(input ?? '');
	});
}

export async function listPanes() {
	return JSON.parse(await run(['list', '--format', 'json']));
}

/**
 * Types `text` into a pane and presses Enter. The text goes in as a bracketed paste, so its newlines stay
 * newlines in Claude Code's input box; Enter is a separate keystroke so it submits instead of pasting.
 */
export async function sendToPane(paneId, text) {
	const pane = String(paneId);
	await run(['send-text', '--pane-id', pane], text);
	await run(['send-text', '--pane-id', pane, '--no-paste'], '\r');
}
