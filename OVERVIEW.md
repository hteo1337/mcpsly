MCPsly gives every Paseo agent, subagent, Bot, and standalone terminal CLI one shared MCP server catalog — letting you add brand-new HTTP, SSE, or STDIO servers, toggle them per session, sync bidirectionally across platforms, and permanently delete MCPs everywhere with confirmation right from Paseo's top-left sidebar or Settings.

Maintain your MCP servers once in `~/.agents/mcps/mcp.json` (or add a server from any CLI or Paseo Bot) and keep Antigravity, Gemini (`antigravitly`), Pi, OpenCode, Codex, Claude Code, Copilot, ACP providers, and Paseo Bots synchronized automatically.

## Per-session switches and general defaults

Click or tap the **MCPsly** pill above the composer on Desktop, Web, iOS, or Android to enable or disable any MCP server for the current Paseo session only — both in brand-new draft conversations (before sending the first message, right beside **Import session** and on the New Workspace screen) and in active sessions.

- Changes in the **MCPsly** pill apply only to the current session (never overwriting your general defaults or standalone CLI configs).
- In a new draft conversation, your switches apply once when your first message creates that session.
- In an active session, changes apply immediately when idle (batch-debounced so flipping several switches triggers one clean reload). If a turn is running, MCPsly waits and applies automatically as soon as the turn finishes, or immediately if you tap **Apply now**.
- Future sessions, Paseo Bots, and standalone terminal CLIs inherit the general defaults configured from the top-left **MCPsly** sidebar item (available across Desktop, Web, iOS, and Android; toggleable under **Settings → Sidebar**), **Settings → Plugins → MCPsly**, or the **Settings** button inside the **MCPsly** pill.
- On Desktop and Web the pill opens an anchored popover; on iOS and Android it opens a native bottom sheet. Live changes sync across connected devices automatically.
- Use `/mcpsly [on|off|toggle <name> | all on|off | reload]` or the **MCPsly: Manage shared MCP servers** Command Center action for keyboard control.

## Bidirectional CLI & Bot sync (with OpenCode support)

When **Bidirectional sync across terminal CLIs & Bots** is enabled in **Settings → Plugins → MCPsly** (on by default, with per-platform switches and a **Sync now** button):

- **Standalone CLI parity:** MCPsly mirrors your General Settings enabled servers to every detected terminal CLI config:
  - **Pi CLI** (`~/.pi/agent/mcp.json`) — native HTTP, `!` command headers, OAuth, provider tokens, and stdio.
  - **OpenCode** (`~/.config/opencode/opencode.json` under `mcp.servers`) — native remote/local servers plus automatic auth bridging for OAuth/`!` headers.
  - **Antigravity CLI** (`~/.gemini/config/mcp_config.json`) — native HTTP/stdio plus automatic auth bridging.
  - **Gemini (Antigravitly)** (`$PASEO_HOME/plugin-data/antigravitly/mcp.json`) — native HTTP/stdio plus automatic auth bridging and per-session isolation via `MCPSLY_GEMINI_MCP_CONFIG`.
  - **Codex CLI** (`~/.codex/config.toml`) — clean `# mcpsly:start ... # mcpsly:end` block preserving every other TOML section verbatim.
  - **Claude Code CLI** (`~/.claude.json` root `mcpServers`) — preserves all other keys in `~/.claude.json`.
- **Add once, sync everywhere:** Use **+ Add MCP** in MCPsly Settings to add a brand-new HTTP, SSE, or STDIO server right inside Paseo and propagate it to every enabled platform immediately. File watchers also detect any new MCP server added via `pi`, `opencode mcp add --global`, `agy mcp add`, `codex mcp add`, `claude mcp add`, or a Paseo Bot's private MCP settings (`personal-assistants`), merge it into `~/.agents/mcps/mcp.json`, and propagate it everywhere automatically.
- **Remove from everywhere:** Click or tap the trash icon beside any server's switch in MCPsly Settings to confirm permanent removal from `~/.agents/mcps/mcp.json`, every synced CLI config (Pi, OpenCode, Antigravity, Codex, Claude Code), and Paseo Bot private MCP configs without watcher re-import.
- **Paseo per-session isolation & native Code Mode:** Paseo sessions for OpenCode and Pi receive per-session native config directories under `$PASEO_HOME/plugin-data/mcpsly/sessions/<agentId>/` (`OPENCODE_CONFIG_DIR/opencode.json` with `codemode: true` by default and `PI_CODING_AGENT_DIR/mcp.json` preserving `exposure`, `toolExposure`, `description`, and live OAuth/provider auth) so OpenCode never bypasses Code Mode through Paseo's eager tool bridge and Pi retains all native exposure and auth settings. Codex and Claude Code use per-session stripped shadows (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`) with native deferred MCP delivery, and Antigravity uses its `--gemini-dir` shadow with lazy ACP MCP delivery. Session directories are cleaned up automatically when an agent is archived, and global CLI configs never duplicate or re-enable servers toggled off in a Paseo session.

## Credential resolution & standalone auth bridge

MCPsly resolves credentials per HTTP or SSE server at session open, reload, and standalone CLI call time:

- Header values starting with `!` run through `/bin/sh -c` (for example `!echo Bearer $(gh auth token)`), and `${ENV_VAR}` placeholders expand from the environment.
- Remote OAuth servers look up stored tokens in `~/.pi/agent/mcp-auth.json` (keyed per server name and URL so personal and work accounts stay separate), refresh expiring tokens automatically, and persist refreshed tokens back to disk with `0600` permissions.
- Servers specifying `auth.provider` read their access token from `~/.pi/agent/auth.json`.
- For standalone CLIs that do not natively execute `!` command headers or refresh Pi OAuth tokens (OpenCode, Antigravity, Codex, Claude Code), MCPsly materializes a zero-dependency Node stdio-to-Streamable-HTTP bridge at `$PASEO_HOME/plugin-data/mcpsly/bin/mcp-bridge.mjs` and references it automatically.

## Setup

Requires Paseo 0.20.3 or later on both daemon and app, and works on macOS, Linux, Windows, Web, iOS, and Android.

1. Place your server definitions under `mcpServers` in `~/.agents/mcps/mcp.json` (or let MCPsly import existing servers automatically from your installed CLIs or Paseo Bots), or set a custom file path from the **MCPsly** sidebar screen or **Settings → Plugins → MCPsly** (or via `MCPSLY_CONFIG`).
2. Configure default servers and per-platform CLI sync toggles from the **MCPsly** sidebar screen or **Settings → Plugins → MCPsly**.
3. Override any server per Paseo session from the **MCPsly** composer pill — standalone terminal CLIs continue using your General Settings defaults.

## Data, permissions, and limits

MCPsly runs locally on the daemon host with zero external runtime dependencies. It reads and writes your configured `mcp.json`, watches and updates enabled CLI config files (`~/.pi/agent/mcp.json`, `~/.gemini/config/mcp_config.json`, `~/.codex/config.toml`, `~/.config/opencode/opencode.json`, `~/.claude.json`) with `0600` permissions, reads `$PASEO_HOME/plugin-data/personal-assistants/assistants.json` to import new enabled Bot MCP servers, reads and updates OAuth tokens in `$PI_CODING_AGENT_DIR` (`~/.pi/agent/mcp-auth.json` and `auth.json`), executes `!` shell header expressions declared in your `mcp.json`, and stores state, helper scripts, and per-session/shadow directories locally under `$PASEO_HOME/plugin-data/mcpsly/`.

MCPsly sends outbound HTTP requests only to OAuth token endpoints defined in your stored OAuth discovery metadata (or `https://oauth2.googleapis.com/token` for Google MCP servers) when refreshing expiring tokens, plus the MCP server URLs configured in your `mcp.json` when using the standalone stdio-to-HTTP bridge.

Providers that report `capabilities.mcpServers: false` and history-only session opens are left unchanged. If another plugin already supplies a launch `wrap`, MCPsly leaves that `wrap` intact. On Pi, MCP server names must contain only letters, digits, `_`, and `-`.

On draft conversations (before the first message is sent), the New Workspace screen, and local plugin tiles in **Settings → Plugins**, MCPsly wraps the shared `react/jsx-runtime` defensively to display the matching **MCPsly** pill and logo. If a future Paseo release changes those internals, the pill continues working on all active sessions alongside `/mcpsly` and Settings.
