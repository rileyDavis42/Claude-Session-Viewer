# Claude Dashboard

Watches a Claude Code session from a browser: the message log (main agent and each subagent), a
full code diff of everything changed, MCP calls, token totals and the session's dollar cost.

Nothing leaves this machine. The server binds to 127.0.0.1 and rejects non-local origins.

## Run

```bash
cd web && npm install && npm run build   # once, and after UI changes
cd .. && npm start                       # http://localhost:4777
```

UI development with live reload: `npm start` in one pane, `npm run dev` in another (http://localhost:4200).

## Layout

Every pane (Messages, Changes, Cost, Tokens, Agents, MCP calls, Tools, Documents, Canvas) is a dockable panel
([dockview](https://dockview.dev)): drag a tab to split, stack as tabs, or float it; drag the
borders to resize. The layout is saved in the browser and restored on reload. "Add pane" reopens a
closed one, and "Reset layout" goes back to the default. Messages can be open several times, one
per agent; click an agent in the Agents pane to open its log.

### Documents and Canvas

**Documents** renders the markdown files the session's agents wrote (found from their Write and
Edit calls, subagents included), newest first. It needs nothing from the agent, and it only reads
files on that list.

**Canvas** shows visuals an agent made for the session: any self-contained `.html` or `.svg` file in
`~/.claude/session-viewer/<session-id>/` (or the folder in `CLAUDE_DASHBOARD_CANVAS`). The pane
reloads when the file is rewritten. Pages run in a sandbox with scripts allowed and nothing else:
no network, no access to the dashboard's API, no form submission. So a visual must inline its
styles, scripts and images, and can't load a chart library from a CDN. A `.md` file in the same
folder shows up under Documents.

## Themes

The base stylesheet (`web/src/styles.css`) only lays things out; every font, color, size and gap
reads a `--cd-*` CSS variable. A theme sets those variables. Themes live in `themes/` (or the folder
in `CLAUDE_DASHBOARD_THEMES`), are picked in the top bar, and reload live when the file is saved.

- **`.json`**: `variables` (any `--cd-*` or dockview `--dv-*` custom property), `colorScheme`
  (`light` | `dark`), `dock` (dockview's `gap`, `dndTabIndicator`, `tabGroupIndicator`,
  `tabAnimation`, `dndOverlayBorder`), and an optional `stylesheet` naming a `.css` file in the
  same folder to layer on top. `themes/default.json` lists every token and is the template to copy.
- **`.css`**: any CSS. Set tokens under
  `:root, .cd-dock .dockview-theme-dark, .cd-dock.dockview-theme-dark` so they reach the docked
  panes too (see `themes/paper.css`). Elements carry `cd-*` classes and `data-*` state attributes
  (`data-role`, `data-kind`, `data-mcp`, `data-error`, `data-line`, `data-status`) to hook into.

## How it gets its data

| Data                | Source                                                                             |
| ------------------- | ---------------------------------------------------------------------------------- |
| Messages, subagents | Session transcripts under `~/.claude/projects`, re-read every second while open     |
| MCP calls, tokens   | The same transcripts (tool calls and per-message usage, main agent plus subagents)  |
| Diff                | `git diff` in every repo or worktree the session's hooks reported                   |
| Cost, context %     | The status line payload (`cost.total_cost_usd`), forwarded by `server/statusline.mjs` |
| Per-message cost    | Transcript token usage × model prices (see below)                                   |
| Documents           | Markdown paths from the transcripts' Write and Edit calls, read from disk           |
| Canvas              | Files in `~/.claude/session-viewer/<session-id>/`, watched for changes              |

### Per-message cost

The Messages pane's **Cost** checkbox shows a dollar figure under each model response and a
`+$` estimate on each tool result (what adding that result to the context cost on the next
response, capped at the result's own size). The Cost pane also shows the transcript total beside
the status line's figure; it runs a few percent low because some of Claude Code's own API calls
never reach the transcript.

Prices come from [LiteLLM's price table](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json),
fetched at startup when the cache (`server/.pricing-cache.json`) is over 12 hours old, every 12
hours after that, and right away (at most hourly) when a model with no price shows up. To pin or
fix a price, create `pricing.json` at the repo root; it overrides the table per model and reloads
on save:

```json
{ "models": { "claude-opus-5-5": { "input_cost_per_token": 0.000004, "output_cost_per_token": 0.00002 } } }
```

`CLAUDE_DASHBOARD_PRICING_URL` points the fetch at a different table of the same shape.

A session shows up without hooks, but then "Since session start" has no baseline and falls back
to the merge-base with master, and worktrees the session moves into are not picked up.

## Claude Code settings (`~/.claude/settings.json`)

Hooks: add to the existing `hooks` object. A dead dashboard does not block the session; the
request fails fast and Claude Code carries on.

```json
"SessionStart":     [{ "hooks": [{ "type": "http", "url": "http://127.0.0.1:4777/hook", "timeout": 2 }] }],
"UserPromptSubmit": [{ "hooks": [{ "type": "http", "url": "http://127.0.0.1:4777/hook", "timeout": 2 }] }],
"PostToolUse":      [{ "hooks": [{ "type": "http", "url": "http://127.0.0.1:4777/hook", "timeout": 2 }] }],
"SubagentStart":    [{ "hooks": [{ "type": "http", "url": "http://127.0.0.1:4777/hook", "timeout": 2 }] }],
"SubagentStop":     [{ "hooks": [{ "type": "http", "url": "http://127.0.0.1:4777/hook", "timeout": 2 }] }],
"Stop":             [{ "hooks": [{ "type": "http", "url": "http://127.0.0.1:4777/hook", "timeout": 2 }] }]
```

Keep the existing `SessionStart` session-id hook; add the new entry beside it.

### Sending messages

The input under the main agent's Messages pane types into the terminal the session runs in, with
`wezterm cli send-text`. It works only for sessions started in WezTerm, and only for the main agent
(subagents can't take outside input). Start the server from a WezTerm pane: it then uses the `wezterm`
CLI beside the running build (from `WEZTERM_EXECUTABLE`), which matters when more than one WezTerm
version is installed. `CLAUDE_DASHBOARD_WEZTERM` overrides the path.

`HTTP` hooks can't read environment variables, so the pane id comes from a command hook. Add it
beside the entries above, with the path to this repo's copy:

```json
"SessionStart": [{ "hooks": [{ "type": "command", "command": "node \"C:/Users/RDavis2/Documents/Helper Applications/Claude-Session-Viewer/server/pane-hook.mjs\"", "timeout": 2 }] }],
"SessionEnd":   [{ "hooks": [{ "type": "command", "command": "node \"C:/Users/RDavis2/Documents/Helper Applications/Claude-Session-Viewer/server/pane-hook.mjs\"", "timeout": 2 }] }]
```

Only sessions that start after the hook is added are registered. Before typing, the server checks that
the pane still exists and is in the directory the session started in; `SessionEnd` clears the pane so
a shell that reuses its id isn't typed into. A message submitted while Claude is mid-turn is queued by
Claude Code, as if typed there.

Status line: copy `server/statusline.mjs` somewhere outside this repo (it has no imports), such as
your dotfiles, and point the status line at it. It prints `Cost: $x.xx` and forwards the payload
to the dashboard; a dashboard that isn't running doesn't break it.

```json
"statusLine": {
  "type": "command",
  "command": "node \"C:/Users/RDavis2/dotfiles/claude/statusline.mjs\""
}
```

The copy here is the reference; after changing it, copy it over again.
