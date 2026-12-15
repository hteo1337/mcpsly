import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { PluginLaunchWrap, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { ensureRuntimeBinaries, mcpslyDataDir } from "./runtime-bin";
import { stripAllCodexMcpSections } from "./toml";

export interface SessionIsolationPatch {
  env?: Record<string, string>;
  wrap?: PluginLaunchWrap;
}

function writeFileIfChanged(filePath: string, content: string, mode = 0o600): void {
  if (existsSync(filePath)) {
    try {
      const st = lstatSync(filePath);
      if (!st.isSymbolicLink() && readFileSync(filePath, "utf8") === content) {
        return;
      }
      if (st.isSymbolicLink()) unlinkSync(filePath);
    } catch {
      // Overwrite below.
    }
  }
  mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, content, { encoding: "utf8", mode });
  renameSync(tmp, filePath);
}

/**
 * Mirrors every entry of sourceDir into shadowDir via symlinks except excludedNames.
 * Existing non-symlink files inside shadowDir (such as shadow mcp.json) are preserved.
 */
function syncShadowLinks(sourceDir: string, shadowDir: string, excludedNames: ReadonlySet<string>): void {
  mkdirSync(shadowDir, { recursive: true, mode: 0o700 });

  const desiredTargets = new Map<string, string>();
  if (existsSync(sourceDir)) {
    try {
      for (const entry of readdirSync(sourceDir)) {
        if (excludedNames.has(entry)) continue;
        desiredTargets.set(entry, path.join(sourceDir, entry));
      }
    } catch {
      // Unreadable sourceDir; keep shadowDir minimal.
    }
  }

  // Clean up stale symlinks that no longer exist in sourceDir or are now excluded.
  try {
    for (const existing of readdirSync(shadowDir)) {
      const fullPath = path.join(shadowDir, existing);
      let st;
      try {
        st = lstatSync(fullPath);
      } catch {
        continue;
      }
      if (!st.isSymbolicLink()) continue;
      const expected = desiredTargets.get(existing);
      if (!expected) {
        try {
          unlinkSync(fullPath);
        } catch {
          // Ignore cleanup races.
        }
        continue;
      }
      try {
        if (readlinkSync(fullPath) !== expected) {
          unlinkSync(fullPath);
        }
      } catch {
        try {
          unlinkSync(fullPath);
        } catch {
          // Ignore.
        }
      }
    }
  } catch {
    // Ignore readdir failure.
  }

  for (const [name, target] of desiredTargets) {
    const linkPath = path.join(shadowDir, name);
    try {
      lstatSync(linkPath);
      continue;
    } catch {
      // Missing link; create below.
    }
    try {
      symlinkSync(target, linkPath);
    } catch {
      // Best-effort symlink (e.g. concurrent open race).
    }
  }
}

function isSameOrInside(candidate: string, parentDir: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function preparePiShadow(request: PluginSessionOpenRequest): SessionIsolationPatch {
  const shadowRoot = path.join(mcpslyDataDir(), "shadow", "pi");
  const sourceDir =
    request.env?.PI_CODING_AGENT_DIR?.trim() ||
    process.env.PI_CODING_AGENT_DIR?.trim() ||
    path.join(homedir(), ".pi", "agent");
  if (isSameOrInside(sourceDir, shadowRoot)) return {};

  syncShadowLinks(sourceDir, shadowRoot, new Set(["mcp.json"]));
  writeFileIfChanged(path.join(shadowRoot, "mcp.json"), '{"mcpServers":{}}\n', 0o600);
  return {
    env: { PI_CODING_AGENT_DIR: shadowRoot },
  };
}

function prepareCodexShadow(request: PluginSessionOpenRequest): SessionIsolationPatch {
  const shadowRoot = path.join(mcpslyDataDir(), "shadow", "codex");
  const sourceDir =
    request.env?.CODEX_HOME?.trim() ||
    process.env.CODEX_HOME?.trim() ||
    path.join(homedir(), ".codex");
  if (isSameOrInside(sourceDir, shadowRoot)) return {};

  syncShadowLinks(sourceDir, shadowRoot, new Set(["config.toml"]));
  const srcTomlPath = path.join(sourceDir, "config.toml");
  const stripped = existsSync(srcTomlPath)
    ? stripAllCodexMcpSections(readFileSync(srcTomlPath, "utf8"))
    : "";
  writeFileIfChanged(path.join(shadowRoot, "config.toml"), stripped, 0o600);
  return {
    env: { CODEX_HOME: shadowRoot },
  };
}

function prepareOpenCodeShadow(request: PluginSessionOpenRequest): SessionIsolationPatch {
  const shadowRoot = path.join(mcpslyDataDir(), "shadow", "opencode");
  const xdgConfig =
    request.env?.XDG_CONFIG_HOME?.trim() ||
    process.env.XDG_CONFIG_HOME?.trim() ||
    path.join(homedir(), ".config");
  const sourceDir =
    request.env?.OPENCODE_CONFIG_DIR?.trim() ||
    process.env.OPENCODE_CONFIG_DIR?.trim() ||
    path.join(xdgConfig, "opencode");
  if (isSameOrInside(sourceDir, shadowRoot)) return {};

  syncShadowLinks(sourceDir, shadowRoot, new Set(["opencode.json", "opencode.jsonc"]));

  let shadowDoc: Record<string, unknown> = { mcp: { servers: {} } };
  const srcConfig = path.join(sourceDir, "opencode.json");
  if (existsSync(srcConfig)) {
    try {
      const parsed = JSON.parse(readFileSync(srcConfig, "utf8")) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        shadowDoc = { ...parsed, mcp: { servers: {} } };
      }
    } catch {
      // Keep clean empty mcp object.
    }
  }
  writeFileIfChanged(
    path.join(shadowRoot, "opencode.json"),
    `${JSON.stringify(shadowDoc, null, 2)}\n`,
    0o600,
  );

  // OpenCode v2 only launches a dedicated server honoring OPENCODE_CONFIG_DIR when a wrap is present.
  const bins = !request.wrap ? ensureRuntimeBinaries() : null;
  return {
    env: { OPENCODE_CONFIG_DIR: shadowRoot },
    ...(bins ? { wrap: [bins.nodeBin, bins.wrapScript, "--passthrough"] as PluginLaunchWrap } : {}),
  };
}

function prepareClaudeShadow(request: PluginSessionOpenRequest): SessionIsolationPatch {
  const shadowRoot = path.join(mcpslyDataDir(), "shadow", "claude");
  const customDir =
    request.env?.CLAUDE_CONFIG_DIR?.trim() || process.env.CLAUDE_CONFIG_DIR?.trim();
  const sourceDir = customDir || path.join(homedir(), ".claude");
  if (isSameOrInside(sourceDir, shadowRoot)) return {};

  syncShadowLinks(sourceDir, shadowRoot, new Set([".claude.json"]));

  const srcJson = customDir
    ? path.join(customDir, ".claude.json")
    : path.join(homedir(), ".claude.json");
  let shadowDoc: Record<string, unknown> = { mcpServers: {} };
  if (existsSync(srcJson)) {
    try {
      const parsed = JSON.parse(readFileSync(srcJson, "utf8")) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        shadowDoc = { ...parsed, mcpServers: {} };
      }
    } catch {
      // Keep clean empty mcpServers object.
    }
  }
  writeFileIfChanged(
    path.join(shadowRoot, ".claude.json"),
    `${JSON.stringify(shadowDoc, null, 2)}\n`,
    0o600,
  );
  return {
    env: { CLAUDE_CONFIG_DIR: shadowRoot },
  };
}

function prepareAntigravityShadow(request: PluginSessionOpenRequest): SessionIsolationPatch {
  // Never conflict with another plugin's launch wrap.
  if (request.wrap) return {};
  const bins = ensureRuntimeBinaries();
  if (!bins) return {};

  const sourceGemini = path.join(homedir(), ".gemini");
  const shadowGemini = path.join(mcpslyDataDir(), "shadow", "gemini");
  const shadowConfig = path.join(shadowGemini, "config");

  // Ensure shadow/gemini/config is a real directory, never a symlink to ~/.gemini/config.
  if (existsSync(shadowConfig)) {
    try {
      if (lstatSync(shadowConfig).isSymbolicLink()) {
        unlinkSync(shadowConfig);
      }
    } catch {
      // Ignore.
    }
  }

  syncShadowLinks(sourceGemini, shadowGemini, new Set(["config"]));
  syncShadowLinks(path.join(sourceGemini, "config"), shadowConfig, new Set(["mcp_config.json"]));
  writeFileIfChanged(path.join(shadowConfig, "mcp_config.json"), '{"mcpServers":{}}\n', 0o600);

  return {
    wrap: [bins.nodeBin, bins.wrapScript, "--gemini-dir", shadowGemini] as PluginLaunchWrap,
  };
}

/**
 * Isolates a Paseo agent session from global CLI MCP config files so MCPsly's per-session
 * switches stay authoritative without affecting standalone terminal CLI sessions.
 */
export function prepareSessionIsolation(
  request: PluginSessionOpenRequest,
  enabledPlatforms: ReadonlySet<string>,
): SessionIsolationPatch {
  try {
    switch (request.provider) {
      case "pi":
        return enabledPlatforms.has("pi") ? preparePiShadow(request) : {};
      case "codex":
        return enabledPlatforms.has("codex") ? prepareCodexShadow(request) : {};
      case "opencode":
        return enabledPlatforms.has("opencode") ? prepareOpenCodeShadow(request) : {};
      case "claude":
        return enabledPlatforms.has("claude") ? prepareClaudeShadow(request) : {};
      case "antigravity":
        return enabledPlatforms.has("antigravity") ? prepareAntigravityShadow(request) : {};
      default:
        return {};
    }
  } catch (error) {
    console.warn(`[mcpsly] Shadow isolation skipped for ${request.provider}:`, error);
    return {};
  }
}

export function cleanupUnusedShadowDir(provider: string): void {
  const dir = path.join(mcpslyDataDir(), "shadow", provider);
  if (existsSync(dir)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup.
    }
  }
}
