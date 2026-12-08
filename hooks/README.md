# 32Swarm CLI & AI Agent Hooks

Repo-local CLI and lifecycle hooks for driving 32Swarm ESP32-C3 OLED Swarm Faces from terminal workflows, Claude Code, Antigravity, and OpenAI Codex.

## 1. Quick Test with `swarm-face`

```bash
# Check connected boards
./hooks/swarm-face status

# Set an agent mood (auto-binds to a free slot, or target --slot / --session)
./hooks/swarm-face set Claude coding "Writing tests" --slot 2

# Wrap any command (sets coding -> done on exit 0, error on non-zero; preserves exact exit code)
./hooks/swarm-face run Build -- npm test

# Flash a board's screen to locate it on your desk
./hooks/swarm-face identify 2

# Broadcast to all boards / toggle live demo
./hooks/swarm-face broadcast done Swarm "All green!"
./hooks/swarm-face demo start
./hooks/swarm-face demo stop

# Instant hook kill switch (zero-latency no-op when disabled)
./hooks/swarm-face hooks off
./hooks/swarm-face hooks status
./hooks/swarm-face hooks on
```

Set `SWARM_FACES_URL` to override the default companion URL (`http://127.0.0.1:4242`).

## 2. Claude Code Native Hooks (`CC:`)

`hooks/claude-hook.sh` reads Claude Code hook JSON from `stdin` and posts it to `POST /api/hooks/claude`. Board labels and Activity Feed pills are prefixed with `CC:` (e.g. `CC:<repo>`, `CC:PreToolUse`). It is strictly **fail-open** (`0.5s` connect timeout, always exits `0`), so Claude Code never blocks if the companion daemon is stopped.

Multiple concurrent sessions automatically claim Slots `#1–#4` via their `session_id` and release their board back to `idle` on `SessionEnd`. Any real hook event also auto-stops Demo mode.

To enable globally, merge the `"hooks"` block from [`hooks/claude-settings.example.json`](./claude-settings.example.json) into `~/.claude/settings.json` (replacing `/path/to/32Swarm` with your clone path).

## 3. Antigravity Native Hooks (`AGY:`) & Manual Wrapper

- **Native Antigravity lifecycle hooks (`hooks/agy-hook.sh`):** Wired in `~/.gemini/config/hooks.json` under `"swarm-faces"` for `SessionStart`, `PreInvocation`, `PostToolUse`, and `Stop` (never `PreToolUse`). Labels and feed entries use the `AGY:` prefix (e.g. `AGY:<repo>`, `AGY:PostToolUse`). Always outputs `{}` and exits `0`, and obeys the exact same `./hooks/swarm-face hooks off|on` kill switch.
- **Manual / custom shell wrapper (`hooks/antigravity-hook.sh`):**

```bash
./hooks/antigravity-hook.sh thinking Antigravity "Planning" "session-1"
./hooks/antigravity-hook.sh coding Antigravity "Editing server.ts" "session-1"
./hooks/antigravity-hook.sh done Antigravity "All green" "session-1"
```

## 4. OpenAI Codex CLI & Codex Desktop Native Hooks (`CDX:`)

`hooks/codex-hook.sh` reads Codex hook JSON from `stdin` and posts it to `POST /api/hooks/codex`. It uses explicit `/usr/bin/curl` (safe under Codex Desktop's minimal macOS `launchd` `PATH`), prints **zero** stdout, always exits `0`, and obeys the shared `./hooks/swarm-face hooks off|on` kill switch.

Board labels and Activity Feed pills are prefixed with `CDX:` (e.g. `CDX:<repo>`, `CDX:PreToolUse`).

1. Merge the `"hooks"` entries from [`hooks/codex-hooks.example.json`](./codex-hooks.example.json) into `~/.codex/hooks.json` (replacing `/path/to/32Swarm` with your clone path).
2. **One-time trust approval:** In Codex CLI run `/hooks`, or in Codex Desktop open **Settings → Hooks** to approve the new hook entries.
