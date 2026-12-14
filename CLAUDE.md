# Claude Session Viewer

A local dashboard for watching a Claude Code session in the browser: the message log (main agent
and each subagent), a code diff, MCP calls, tokens and cost. See `README.md` for what users see and
how to set up the hooks and status line.

This repo (`Documents/Helper Applications/Claude-Session-Viewer`) is the live copy. The older
`Documents/Helper Applications/claude-dashboard` and riley-devenv `tools/claude-dashboard` copies are
stale; the user syncs them by hand, so don't edit them.

## Layout

- `server/`: Node 22+ with ES modules and **no dependencies**. Keep it that way and use `node:` built-ins only.
  - `server.mjs`: HTTP server on `127.0.0.1:4777` (`CLAUDE_DASHBOARD_PORT`). Handles hook and status-line intake, the `/api/*` routes, SSE refresh and static files from `web/dist`. It rejects non-local origins.
  - `transcripts.mjs`: reads `~/.claude/projects/**.jsonl`: messages, subagents, usage, `messageCosts`/`sumCost`, and session titles (`promptTitle`).
  - `pricing.mjs`: model prices from LiteLLM's table, cached in `server/.pricing-cache.json` and refreshed every 12h (or right away, at most hourly, when an unpriced model shows up). A root `pricing.json` overrides prices per model.
  - `git.mjs`: diffs for the repos and worktrees the hooks reported.
  - `statusline.mjs`: the Claude Code status line command. It prints the cost and forwards the payload to the server. This is the reference copy. The live one is `~/dotfiles/claude/statusline.mjs`, so copy any change over.
- `web/`: Angular 22 app (standalone components, signals, `OnPush`, `@if`/`@for` control flow, `inject()`).
  - `app/dashboard.service.ts`: all API calls and state. `app/api-types.ts`: the server response shapes. Keep both in step with `server.mjs`.
  - `app/panels/*-panel.ts`: one dockview pane each, registered in `app/dock/panel-registry.ts`.
  - `styles.css`: layout only. Every color, font and size reads a `--cd-*` variable.
- `themes/`: `.json` or `.css` themes that set the `--cd-*` / `--dv-*` variables. `default.json` lists every token, so add new tokens there too.

## Run

```bash
cd web && npm install && npm run build   # once, and after any UI change
cd .. && npm start                       # http://localhost:4777
npm run dev                              # live-reload UI on :4200, proxied to :4777
```

The server serves the built `web/dist`. After a UI change, rebuild and reload the browser. After a server change, restart `npm start`. The user's WezTerm `work` workspace (`~/dotfiles/wezterm/wezterm.lua`, `DASHBOARD_DIR`) runs `npm start` here in its last tab.

There are no tests. To verify, build the web app and hit the API (for example `curl localhost:4777/api/sessions`), or check the pane in Chrome.

## What's been built

- Dockable panes: Messages (one per agent), Changes, Cost, Tokens, Agents, MCP calls, Tools, Documents, Canvas. The layout is saved in the browser.
- Live themes from `themes/`, picked in the top bar and reloaded when the file is saved.
- Per-message cost: the Messages pane's **Cost** checkbox and `/api/sessions/:id/costs`. The details:
  - Cost = transcript usage × LiteLLM prices.
  - 1-hour cache writes bill at 2× the input rate. 5-minute writes use the table's `cache_creation` price.
  - A tool result's `+$` is capped at its own size (≈ chars / 3.5 tokens).
  - The total runs a few percent below the status line's figure because some Claude Code calls never reach the transcript. That's expected, not a bug.
- Documents pane: the markdown files a session's agents wrote, found from their Write and Edit calls (`writtenFiles` in `transcripts.mjs`), plus any `.md` in the session's canvas folder. `/api/sessions/:id/doc` serves only paths on that list. `markdown.ts` is a hand-written subset (tables, nested lists, links, quotes, rules, frontmatter as code); extend it there, don't add a markdown library.
- Canvas pane: agent-written `.html`/`.svg` files in `~/.claude/session-viewer/<session-id>/` (`CLAUDE_DASHBOARD_CANVAS`), shown in an iframe. Agents learn the contract from the personal `session-canvas` skill. The sandbox is the security boundary, so keep all three parts:
  - the iframe is `sandbox="allow-scripts"` with no `allow-same-origin`;
  - `/api/sessions/:id/canvas/:name` sends a CSP with `sandbox` and no network sources;
  - `isLocalRequest` rejects the resulting `null` origin. Without these a page built from ticket or web text could read transcripts or reach `/send`, which types into the terminal.
- Session titles: built from the first real prompt. Command tags (`<command-name>` and similar), "Request interrupted" lines and other weak prompts are skipped, so a title never shows raw tags.

## Standards

- **Style:** tabs for indentation, single quotes, ES modules. Comments explain why, not what.
- **Theming:** never hard-code a color or size in a component. Add a `--cd-*` variable to `styles.css` and `themes/default.json`.
- **Server:** dependency-free and local-only. Nothing leaves the machine except the pricing table fetch.
- **Editing:** use the Read/Edit/Write tools for file changes, not python, sed or heredoc scripts.
- **Git:** commit or push only when asked. Commit messages are one line, with no Co-Authored-By trailer. Never open draft PRs.
- **Generated files:** `server/.state.json`, `server/.pricing-cache.json` and `web/dist/` are generated and git-ignored. Don't commit them.
