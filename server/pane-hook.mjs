// Claude Code command hook (SessionStart and SessionEnd): tells the dashboard which WezTerm pane a session
// runs in, so the Messages pane can type into it. HTTP hooks can't see environment variables, hence a command.
// Always exits 0 and stays quiet: a dead dashboard must never disturb the session.
import { request } from 'node:http';

const PORT = Number(process.env.CLAUDE_DASHBOARD_PORT) || 4777;

let raw = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) raw += chunk;

try {
	const payload = JSON.parse(raw);
	const ended = payload.hook_event_name === 'SessionEnd';
	const paneId = /^\d+$/.test(process.env.WEZTERM_PANE ?? '') ? process.env.WEZTERM_PANE : null;
	const body = JSON.stringify({ session_id: payload.session_id, cwd: payload.cwd, pane_id: ended ? null : paneId });
	await new Promise((resolve) => {
		const req = request(
			{ host: '127.0.0.1', port: PORT, path: '/pane', method: 'POST', timeout: 1500, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
			(res) => {
				res.resume();
				res.on('end', resolve);
			},
		);
		req.on('error', resolve);
		req.on('timeout', () => {
			req.destroy();
			resolve();
		});
		req.end(body);
	});
} catch {
	// Not a session payload, or the dashboard isn't running.
}
