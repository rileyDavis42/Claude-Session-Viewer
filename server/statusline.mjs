// Status line command: prints the session cost and forwards the full payload to the dashboard.
let input = '';
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', async () => {
	let payload = {};
	try {
		payload = JSON.parse(input || '{}');
	} catch {
		// An unreadable payload still gets a status line.
	}
	process.stdout.write(`Cost: $${Number(payload.cost?.total_cost_usd ?? 0).toFixed(2)}`);
	const port = Number(process.env.CLAUDE_DASHBOARD_PORT) || 4777;
	try {
		await fetch(`http://127.0.0.1:${port}/status`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload),
			signal: AbortSignal.timeout(500),
		});
	} catch {
		// The dashboard not running must never break the status line.
	}
});
