import {
  type PluginSurfaceProps,
  useRpc,
  useSettings,
  useSubscription,
} from "@getpaseo/plugin/client";
import {
  Icon,
  Markdown,
  Modal,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Image, Pressable, Text, View } from "react-native";
import {
  createServerRpc,
  DEFAULT_CONFIG_PATH,
  deleteServerRpc,
  getListingAssetsRpc,
  getSessionStateRpc,
  getSyncStatusRpc,
  mcpslySettings,
  runSyncRpc,
  setServersRpc,
  stateChangesSub,
  type SyncPlatformId,
} from "../shared/contracts";
import { setMcpslyIconUri } from "./draft-pill";
import { setCachedTheme } from "./theme-store";
import { ToggleSwitch } from "./toggle-switch";

type TransportChoice = "http" | "sse" | "stdio";

const TRANSPORT_OPTIONS: ReadonlyArray<{ value: TransportChoice; label: string }> = [
  { value: "http", label: "HTTP" },
  { value: "sse", label: "SSE" },
  { value: "stdio", label: "STDIO" },
];

function parseHeaderLines(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) {
      throw new Error(`Invalid header "${trimmed}". Use "Header-Name: value" (one per line).`);
    }
    const key = trimmed.slice(0, colonIdx).trim();
    const val = trimmed.slice(colonIdx + 1).trim();
    if (!key) {
      throw new Error(`Invalid header "${trimmed}". Header name cannot be empty.`);
    }
    out[key] = val;
  }
  return out;
}

function parseEnvLines(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) {
      throw new Error(`Invalid env entry "${trimmed}". Use "KEY=value" (one per line).`);
    }
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1);
    if (!key) {
      throw new Error(`Invalid env entry "${trimmed}". Variable name cannot be empty.`);
    }
    out[key] = val;
  }
  return out;
}

function parseArgsInput(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.includes("\n")) {
    return trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
  }
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) args.push(current);
  return args;
}

const PROVIDER_BADGES = [
  { label: "Antigravity", detail: "Paseo ACP + agy CLI sync" },
  { label: "Pi", detail: "Paseo session + pi CLI sync" },
  { label: "OpenCode", detail: "Paseo v2 + opencode CLI sync" },
  { label: "Codex", detail: "Paseo session + codex CLI sync" },
  { label: "Claude Code", detail: "Paseo session + claude CLI sync" },
  { label: "Paseo Bots", detail: "Bidirectional import & hook delivery" },
] as const;

export function McpslySettingsScreen({ theme, layout }: PluginSurfaceProps) {
  useEffect(() => {
    setCachedTheme(theme);
  }, [theme]);
  const settings = useSettings(mcpslySettings);
  const queryClient = useQueryClient();
  const fetchState = useRpc(getSessionStateRpc);
  const updateServers = useRpc(setServersRpc);
  const fetchAssets = useRpc(getListingAssetsRpc);
  const fetchSyncStatus = useRpc(getSyncStatusRpc);
  const triggerSync = useRpc(runSyncRpc);
  const createServer = useRpc(createServerRpc);
  const deleteServer = useRpc(deleteServerRpc);
  const toast = useToast();

  const [selectedIdx, setSelectedIdx] = useState(0);
  const [draftPath, setDraftPath] = useState(DEFAULT_CONFIG_PATH);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newTransport, setNewTransport] = useState<TransportChoice>("http");
  const [newUrl, setNewUrl] = useState("");
  const [newHeaders, setNewHeaders] = useState("");
  const [newCommand, setNewCommand] = useState("");
  const [newArgs, setNewArgs] = useState("");
  const [newEnv, setNewEnv] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newEnabledByDefault, setNewEnabledByDefault] = useState(true);
  const [createError, setCreateError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const settingsValues = settings.status === "ready" ? settings.values : undefined;
  const settingsRevision = settings.status === "ready" ? settings.revision : undefined;

  useEffect(() => {
    if (settingsValues?.configPath) {
      setDraftPath(settingsValues.configPath);
    }
  }, [settingsValues?.configPath]);

  const stateQuery = useQuery({
    queryKey: ["mcpsly", "global"],
    queryFn: () => fetchState({}),
    staleTime: 0,
  });

  const syncQuery = useQuery({
    queryKey: ["mcpsly", "sync"],
    queryFn: () => fetchSyncStatus({}),
    staleTime: 0,
  });

  const assetsQuery = useQuery({
    queryKey: ["mcpsly", "listing-assets"],
    queryFn: () => fetchAssets({}),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (assetsQuery.data?.iconUri) {
      setMcpslyIconUri(assetsQuery.data.iconUri);
    }
  }, [assetsQuery.data?.iconUri]);

  const subInput = useMemo(() => ({}), []);
  const handleSubEvent = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["mcpsly", "global"] });
    void queryClient.invalidateQueries({ queryKey: ["mcpsly", "sync"] });
  }, [queryClient]);

  useSubscription(stateChangesSub, subInput, handleSubEvent);

  const toggleMutation = useMutation({
    mutationFn: (updates: Record<string, boolean>) => updateServers({ updates }),
    onSuccess: (nextData) => {
      queryClient.setQueryData(["mcpsly", "global"], nextData);
      void queryClient.invalidateQueries({ queryKey: ["mcpsly", "sync"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to update default");
    },
  });

  const syncNowMutation = useMutation({
    mutationFn: () => triggerSync({}),
    onSuccess: (summary) => {
      queryClient.setQueryData(["mcpsly", "sync"], summary);
      void queryClient.invalidateQueries({ queryKey: ["mcpsly", "global"] });
      const activeCount = summary.platforms.filter((p) => p.installed && p.enabled).length;
      const importedNote =
        summary.importedCount > 0 ? ` · imported ${summary.importedCount} new` : "";
      toast.show(`Synced ${activeCount} platform${activeCount === 1 ? "" : "s"}${importedNote}`, {
        variant: "success",
      });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to sync platforms");
    },
  });

  const resetAddForm = useCallback(() => {
    setNewName("");
    setNewTransport("http");
    setNewUrl("");
    setNewHeaders("");
    setNewCommand("");
    setNewArgs("");
    setNewEnv("");
    setNewDescription("");
    setNewEnabledByDefault(true);
    setCreateError(null);
  }, []);

  const createMutation = useMutation({
    mutationFn: async () => {
      const name = newName.trim();
      const description = newDescription.trim() || undefined;
      if (newTransport === "http" || newTransport === "sse") {
        const headers = parseHeaderLines(newHeaders);
        return createServer({
          name,
          transport: newTransport,
          url: newUrl.trim(),
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
          ...(description ? { description } : {}),
          enabledByDefault: newEnabledByDefault,
        });
      }
      const args = parseArgsInput(newArgs);
      const env = parseEnvLines(newEnv);
      return createServer({
        name,
        transport: "stdio",
        command: newCommand.trim(),
        ...(args.length > 0 ? { args } : {}),
        ...(Object.keys(env).length > 0 ? { env } : {}),
        ...(description ? { description } : {}),
        enabledByDefault: newEnabledByDefault,
      });
    },
    onSuccess: (nextData) => {
      const addedName = newName.trim();
      queryClient.setQueryData(["mcpsly", "global"], nextData);
      void queryClient.invalidateQueries({ queryKey: ["mcpsly", "sync"] });
      setAddModalOpen(false);
      resetAddForm();
      toast.show(`Added "${addedName}" and synced across platforms`, { variant: "success" });
    },
    onError: (err) => {
      setCreateError(err instanceof Error ? err.message : "Failed to add MCP server");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (name: string) => deleteServer({ name }),
    onSuccess: (nextData, deletedName) => {
      queryClient.setQueryData(["mcpsly", "global"], nextData);
      void queryClient.invalidateQueries({ queryKey: ["mcpsly", "sync"] });
      setPendingDelete(null);
      setDeleteError(null);
      toast.show(`Removed "${deletedName}" from everywhere`, { variant: "success" });
    },
    onError: (err) => {
      setDeleteError(err instanceof Error ? err.message : "Failed to remove MCP server");
    },
  });

  const saveConfigPath = async () => {
    if (!settingsValues || !settingsRevision) return;
    const trimmed = draftPath.trim() || DEFAULT_CONFIG_PATH;
    const ok = await settings.save({ ...settingsValues, configPath: trimmed }, settingsRevision);
    if (ok) {
      toast.show("Saved MCP config path", { variant: "success" });
      void queryClient.invalidateQueries({ queryKey: ["mcpsly", "global"] });
      void queryClient.invalidateQueries({ queryKey: ["mcpsly", "sync"] });
    }
  };

  const toggleAutoReload = async (next: boolean) => {
    if (!settingsValues || !settingsRevision) return;
    await settings.save({ ...settingsValues, autoReload: next }, settingsRevision);
  };

  const toggleSyncCliConfigs = async (next: boolean) => {
    if (!settingsValues || !settingsRevision) return;
    const ok = await settings.save({ ...settingsValues, syncCliConfigs: next }, settingsRevision);
    if (ok) {
      void queryClient.invalidateQueries({ queryKey: ["mcpsly", "sync"] });
    }
  };

  const togglePlatformSync = async (platformId: SyncPlatformId, next: boolean) => {
    if (!settingsValues || !settingsRevision) return;
    const current = new Set(settingsValues.disabledSyncPlatforms ?? []);
    if (next) current.delete(platformId);
    else current.add(platformId);
    const ok = await settings.save(
      { ...settingsValues, disabledSyncPlatforms: [...current] },
      settingsRevision,
    );
    if (ok) {
      void queryClient.invalidateQueries({ queryKey: ["mcpsly", "sync"] });
    }
  };

  const servers = stateQuery.data?.servers ?? [];
  const enabledCount = servers.filter((s) => s.defaultEnabled).length;
  const allEnabled = servers.length > 0 && enabledCount === servers.length;
  const noneEnabled = servers.length > 0 && enabledCount === 0;

  const setAllDefaults = (next: boolean) => {
    const updates: Record<string, boolean> = {};
    for (const s of servers) updates[s.name] = next;
    toggleMutation.mutate(updates);
  };

  const colors = theme.colors;
  const styles = useMemo(
    () => ({
      container: {
        gap: 18,
      },
      inlineActions: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      actionBtn: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface2,
      },
      actionBtnPrimary: {
        borderColor: colors.accent,
        backgroundColor: colors.accent,
      },
      actionBtnText: {
        color: colors.foreground,
        fontSize: 12,
        fontWeight: "600" as const,
      },
      actionBtnPrimaryText: {
        color: colors.accentForeground,
        fontSize: 12,
        fontWeight: "600" as const,
      },
      actionBtnDanger: {
        borderColor: colors.statusDanger,
        backgroundColor: colors.statusDanger,
      },
      actionBtnDangerText: {
        color: "#ffffff",
        fontSize: 12,
        fontWeight: "600" as const,
      },
      actionBtnRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 5,
      },
      rowControls: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 10,
      },
      trashBtn: {
        width: 28,
        height: 28,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface2,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      fieldGroup: {
        gap: 6,
      },
      fieldLabel: {
        fontSize: 12.5,
        fontWeight: "600" as const,
        color: colors.foreground,
      },
      fieldHint: {
        fontSize: 11.5,
        color: colors.foregroundMuted,
      },
      modalInput: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
        color: colors.foreground,
        fontSize: 13,
        paddingHorizontal: 10,
        paddingVertical: 8,
      },
      modalTextarea: {
        minHeight: 78,
        textAlignVertical: "top" as const,
      },
      modalToggleRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 12,
        paddingVertical: 4,
      },
      modalError: {
        fontSize: 12,
        color: colors.statusDanger,
      },
      modalBodyText: {
        fontSize: 13,
        lineHeight: 19,
        color: colors.foreground,
      },
      modalMutedText: {
        fontSize: 12.5,
        lineHeight: 18,
        color: colors.foregroundMuted,
      },
      modalActions: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "flex-end" as const,
        gap: 8,
        paddingTop: 4,
      },
      modalBtn: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface2,
      },
      mediaCard: {
        borderRadius: 14,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
        overflow: "hidden" as const,
      },
      imageWrap: {
        width: "100%" as const,
        aspectRatio: 16 / 9,
        backgroundColor: colors.surface0,
      },
      image: {
        width: "100%" as const,
        height: "100%" as const,
      },
      mediaFooter: {
        padding: layout.compact ? 12 : 14,
        gap: 10,
        borderTopWidth: 1,
        borderTopColor: colors.border,
      },
      tabsRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
        flexWrap: "wrap" as const,
      },
      pills: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        flexWrap: "wrap" as const,
      },
      pill: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface2,
      },
      pillActive: {
        borderColor: colors.accent,
        backgroundColor: colors.accent,
      },
      pillText: {
        fontSize: 12,
        fontWeight: "600" as const,
        color: colors.foregroundMuted,
      },
      pillTextActive: {
        color: colors.accentForeground,
      },
      navBtns: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      navBtn: {
        width: 28,
        height: 28,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface2,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      caption: {
        fontSize: 12.5,
        lineHeight: 18,
        color: colors.foregroundMuted,
      },
      badgesGrid: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        gap: 8,
      },
      providerChip: {
        flexGrow: 1,
        minWidth: layout.compact ? 140 : 170,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
        gap: 2,
      },
      providerName: {
        fontSize: 13,
        fontWeight: "600" as const,
        color: colors.foreground,
      },
      providerDetail: {
        fontSize: 11.5,
        color: colors.foregroundMuted,
      },
      overviewPad: {
        padding: layout.compact ? 14 : 18,
      },
      emptyPad: {
        padding: 16,
      },
      emptyText: {
        color: colors.foregroundMuted,
        fontSize: 12.5,
      },
    }),
    [colors, layout.compact],
  );

  const media = assetsQuery.data?.media ?? [];
  const safeIndex = media.length > 0 ? selectedIdx % media.length : 0;
  const activeSlide = media[safeIndex];
  const stepSlide = (delta: number) => {
    if (media.length === 0) return;
    setSelectedIdx((prev) => (prev + delta + media.length) % media.length);
  };

  const pathDirty = Boolean(
    settingsValues && draftPath.trim() !== (settingsValues.configPath || DEFAULT_CONFIG_PATH),
  );

  return (
    <View style={styles.container}>
      <SettingsSection title="Configuration">
        <SettingsCard>
          <SettingsInput
            label="Shared MCP config file"
            hint={
              stateQuery.data
                ? stateQuery.data.configExists
                  ? `Loaded ${stateQuery.data.totalCount} server${stateQuery.data.totalCount === 1 ? "" : "s"} from ${stateQuery.data.configPath}`
                  : `Not found at ${stateQuery.data.configPath}`
                : "JSON file in standard mcpServers format"
            }
            initialValue={settingsValues?.configPath ?? DEFAULT_CONFIG_PATH}
            onChangeText={setDraftPath}
            placeholder={DEFAULT_CONFIG_PATH}
            disabled={settings.status !== "ready" || settings.saving}
          >
            {pathDirty ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save MCP config path"
                onPress={() => void saveConfigPath()}
                style={({ pressed }) => [
                  styles.actionBtn,
                  styles.actionBtnPrimary,
                  { opacity: pressed ? 0.8 : 1 },
                ]}
              >
                <Text style={styles.actionBtnPrimaryText}>Save</Text>
              </Pressable>
            ) : null}
          </SettingsInput>

          <SettingsSwitch
            label="Auto-reload idle sessions"
            hint="Automatically reload the active session when you toggle MCPs in the MCPsly pill. Busy turns apply when they finish."
            value={settingsValues?.autoReload ?? true}
            onValueChange={(next) => void toggleAutoReload(next)}
            disabled={settings.status !== "ready" || settings.saving}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Cross-platform CLI & Bot sync"
        trailing={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sync MCP servers across all platforms now"
            disabled={syncNowMutation.isPending || !(settingsValues?.syncCliConfigs ?? true)}
            onPress={() => syncNowMutation.mutate()}
            style={({ pressed }) => [
              styles.actionBtn,
              {
                opacity:
                  syncNowMutation.isPending || !(settingsValues?.syncCliConfigs ?? true)
                    ? 0.45
                    : pressed
                      ? 0.75
                      : 1,
              },
            ]}
          >
            <Text style={styles.actionBtnText}>
              {syncNowMutation.isPending ? "Syncing..." : "Sync now"}
            </Text>
          </Pressable>
        }
      >
        <SettingsCard>
          <SettingsSwitch
            label="Bidirectional sync across terminal CLIs & Bots"
            hint="Keeps standalone Pi, OpenCode, Antigravity, Codex, and Claude Code CLIs in sync with General Settings defaults, and imports any MCP added in any CLI or Paseo Bot while isolating per-session Paseo switches."
            value={settingsValues?.syncCliConfigs ?? true}
            onValueChange={(next) => void toggleSyncCliConfigs(next)}
            disabled={settings.status !== "ready" || settings.saving}
          />
          {(syncQuery.data?.platforms ?? []).map((platform) => {
            const statusText = platform.lastError
              ? `Error: ${platform.lastError}`
              : !platform.installed
                ? `Not detected · ${platform.configPath}`
                : !platform.enabled
                  ? `Paused · ${platform.configPath}`
                  : platform.mode === "import_and_hook"
                    ? `${platform.syncedCount} via Paseo hook · auto-imports new Bot MCPs`
                    : `${platform.syncedCount} synced · ${platform.configPath}`;
            return (
              <SettingsSwitch
                key={platform.id}
                label={platform.label}
                hint={statusText}
                value={platform.enabled}
                onValueChange={(next) => void togglePlatformSync(platform.id, next)}
                disabled={
                  settings.status !== "ready" ||
                  settings.saving ||
                  !(settingsValues?.syncCliConfigs ?? true)
                }
              />
            );
          })}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={`Default MCP servers for new sessions (${enabledCount}/${servers.length})`}
        trailing={
          <View style={styles.inlineActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add a new shared MCP server"
              onPress={() => {
                setCreateError(null);
                setAddModalOpen(true);
              }}
              style={({ pressed }) => [
                styles.actionBtn,
                styles.actionBtnPrimary,
                styles.actionBtnRow,
                { opacity: pressed ? 0.8 : 1 },
              ]}
            >
              <Icon name="Plus" size={13} color={colors.accentForeground} />
              <Text style={styles.actionBtnPrimaryText}>Add MCP</Text>
            </Pressable>
            {servers.length > 0 ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Enable all default MCP servers"
                  disabled={allEnabled}
                  onPress={() => setAllDefaults(true)}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    { opacity: allEnabled ? 0.45 : pressed ? 0.75 : 1 },
                  ]}
                >
                  <Text style={styles.actionBtnText}>All on</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Disable all default MCP servers"
                  disabled={noneEnabled}
                  onPress={() => setAllDefaults(false)}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    { opacity: noneEnabled ? 0.45 : pressed ? 0.75 : 1 },
                  ]}
                >
                  <Text style={styles.actionBtnText}>All off</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        }
      >
        <SettingsCard>
          {stateQuery.isLoading ? (
            <View style={{ padding: 20, alignItems: "center" }}>
              <ActivityIndicator color={colors.accent} />
            </View>
          ) : servers.length === 0 ? (
            <View style={styles.emptyPad}>
              <Text style={styles.emptyText}>
                Tap "Add MCP" above or add servers under "mcpServers" in{" "}
                {stateQuery.data?.configPath ?? DEFAULT_CONFIG_PATH}.
              </Text>
            </View>
          ) : (
            servers.map((server) => {
              const authNote = server.authReady ? "" : " · auth missing";
              const hint = `${server.transport.toUpperCase()} · ${server.description || server.target}${authNote}`;
              return (
                <SettingsRow key={server.name} label={server.name} hint={hint}>
                  <View style={styles.rowControls}>
                    <ToggleSwitch
                      value={server.defaultEnabled}
                      onValueChange={(next) => toggleMutation.mutate({ [server.name]: next })}
                      accessibilityLabel={`Toggle default for ${server.name}`}
                      theme={theme}
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Delete ${server.name} from everywhere`}
                      onPress={() => {
                        setDeleteError(null);
                        setPendingDelete(server.name);
                      }}
                      hitSlop={6}
                      style={({ pressed }) => [
                        styles.trashBtn,
                        { opacity: pressed ? 0.7 : 1 },
                      ]}
                    >
                      <Icon name="Trash2" size={14} color={colors.foregroundMuted} />
                    </Pressable>
                  </View>
                </SettingsRow>
              );
            })
          )}
        </SettingsCard>
      </SettingsSection>

      {activeSlide ? (
        <SettingsSection title="Preview">
          <View style={styles.mediaCard}>
            <View style={styles.imageWrap}>
              <Image
                source={{ uri: activeSlide.uri }}
                resizeMode="contain"
                style={styles.image}
                accessibilityLabel={activeSlide.title}
              />
            </View>
            <View style={styles.mediaFooter}>
              <View style={styles.tabsRow}>
                <View style={styles.pills}>
                  {media.map((slide, idx) => {
                    const active = idx === safeIndex;
                    return (
                      <Pressable
                        key={slide.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Show ${slide.title}`}
                        onPress={() => setSelectedIdx(idx)}
                        style={({ pressed }) => [
                          styles.pill,
                          active ? styles.pillActive : null,
                          { opacity: pressed ? 0.8 : 1 },
                        ]}
                      >
                        <Text
                          style={[
                            styles.pillText,
                            active ? styles.pillTextActive : null,
                          ]}
                        >
                          {slide.title}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                {media.length > 1 ? (
                  <View style={styles.navBtns}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Previous preview image"
                      onPress={() => stepSlide(-1)}
                      style={({ pressed }) => [styles.navBtn, { opacity: pressed ? 0.7 : 1 }]}
                    >
                      <Icon name="ChevronLeft" size={14} color={colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Next preview image"
                      onPress={() => stepSlide(1)}
                      style={({ pressed }) => [styles.navBtn, { opacity: pressed ? 0.7 : 1 }]}
                    >
                      <Icon name="ChevronRight" size={14} color={colors.foreground} />
                    </Pressable>
                  </View>
                ) : null}
              </View>
              <Text style={styles.caption}>{activeSlide.caption}</Text>
            </View>
          </View>
        </SettingsSection>
      ) : null}

      <SettingsSection title="Works everywhere">
        <View style={styles.badgesGrid}>
          {PROVIDER_BADGES.map((item) => (
            <View key={item.label} style={styles.providerChip}>
              <Text style={styles.providerName}>{item.label}</Text>
              <Text style={styles.providerDetail}>{item.detail}</Text>
            </View>
          ))}
        </View>
      </SettingsSection>

      {assetsQuery.data?.overview ? (
        <SettingsSection title="Overview">
          <SettingsCard>
            <View style={styles.overviewPad}>
              <Markdown>{assetsQuery.data.overview}</Markdown>
            </View>
          </SettingsCard>
        </SettingsSection>
      ) : null}

      <Modal
        open={addModalOpen}
        onOpenChange={(open) => {
          if (!createMutation.isPending) {
            setAddModalOpen(open);
            if (!open) setCreateError(null);
          }
        }}
        title="Add new shared MCP server"
        icon={<Icon name="Plug" size={16} color={colors.accent} />}
      >
        <Modal.Content>
          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Transport</Text>
            <View style={styles.pills}>
              {TRANSPORT_OPTIONS.map((opt) => {
                const active = newTransport === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    accessibilityRole="button"
                    accessibilityLabel={`Select ${opt.label} transport`}
                    onPress={() => {
                      setNewTransport(opt.value);
                      if (createError) setCreateError(null);
                    }}
                    style={({ pressed }) => [
                      styles.pill,
                      active ? styles.pillActive : null,
                      { opacity: pressed ? 0.8 : 1 },
                    ]}
                  >
                    <Text style={[styles.pillText, active ? styles.pillTextActive : null]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Server name</Text>
            <TextInput
              value={newName}
              onChangeText={(text) => {
                setNewName(text);
                if (createError) setCreateError(null);
              }}
              placeholder="e.g. linear or postgres"
              placeholderTextColor={colors.foregroundMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.modalInput}
            />
            <Text style={styles.fieldHint}>
              Letters, digits, "_" or "-". Saved to{" "}
              {stateQuery.data?.configPath ?? DEFAULT_CONFIG_PATH} and synced everywhere.
            </Text>
          </View>

          {newTransport === "http" || newTransport === "sse" ? (
            <>
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Server URL</Text>
                <TextInput
                  value={newUrl}
                  onChangeText={(text) => {
                    setNewUrl(text);
                    if (createError) setCreateError(null);
                  }}
                  placeholder="https://api.example.com/mcp"
                  placeholderTextColor={colors.foregroundMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.modalInput}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Headers (optional)</Text>
                <TextInput
                  value={newHeaders}
                  onChangeText={(text) => {
                    setNewHeaders(text);
                    if (createError) setCreateError(null);
                  }}
                  placeholder={"Authorization: Bearer ${API_TOKEN}\nX-Org: acme"}
                  placeholderTextColor={colors.foregroundMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  multiline
                  numberOfLines={3}
                  style={[styles.modalInput, styles.modalTextarea]}
                />
                <Text style={styles.fieldHint}>
                  One "Header-Name: value" per line. Supports ${"{ENV_VAR}"} and !command headers.
                </Text>
              </View>
            </>
          ) : (
            <>
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Command</Text>
                <TextInput
                  value={newCommand}
                  onChangeText={(text) => {
                    setNewCommand(text);
                    if (createError) setCreateError(null);
                  }}
                  placeholder="e.g. npx or /usr/local/bin/node"
                  placeholderTextColor={colors.foregroundMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.modalInput}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Arguments (optional)</Text>
                <TextInput
                  value={newArgs}
                  onChangeText={(text) => {
                    setNewArgs(text);
                    if (createError) setCreateError(null);
                  }}
                  placeholder="-y @modelcontextprotocol/server-filesystem /path"
                  placeholderTextColor={colors.foregroundMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  multiline
                  numberOfLines={2}
                  style={styles.modalInput}
                />
                <Text style={styles.fieldHint}>
                  Space-separated (quotes supported) or one argument per line.
                </Text>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Environment variables (optional)</Text>
                <TextInput
                  value={newEnv}
                  onChangeText={(text) => {
                    setNewEnv(text);
                    if (createError) setCreateError(null);
                  }}
                  placeholder={"DATABASE_URL=postgres://...\nLOG_LEVEL=info"}
                  placeholderTextColor={colors.foregroundMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  multiline
                  numberOfLines={3}
                  style={[styles.modalInput, styles.modalTextarea]}
                />
                <Text style={styles.fieldHint}>One "KEY=value" per line.</Text>
              </View>
            </>
          )}

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Description (optional)</Text>
            <TextInput
              value={newDescription}
              onChangeText={setNewDescription}
              placeholder="Short note shown in Settings and the MCPsly pill"
              placeholderTextColor={colors.foregroundMuted}
              style={styles.modalInput}
            />
          </View>

          <View style={styles.modalToggleRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.fieldLabel}>Enable by default</Text>
              <Text style={styles.fieldHint}>
                Immediately sync across all enabled CLIs, Bots, and new Paseo sessions.
              </Text>
            </View>
            <ToggleSwitch
              value={newEnabledByDefault}
              onValueChange={setNewEnabledByDefault}
              accessibilityLabel="Enable new MCP server by default"
              theme={theme}
            />
          </View>

          {createError ? <Text style={styles.modalError}>{createError}</Text> : null}

          <View style={styles.modalActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel adding MCP server"
              disabled={createMutation.isPending}
              onPress={() => {
                setAddModalOpen(false);
                setCreateError(null);
              }}
              style={({ pressed }) => [styles.modalBtn, { opacity: pressed ? 0.75 : 1 }]}
            >
              <Text style={styles.actionBtnText}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add and sync MCP server"
              disabled={
                createMutation.isPending ||
                !newName.trim() ||
                (newTransport === "stdio" ? !newCommand.trim() : !newUrl.trim())
              }
              onPress={() => {
                setCreateError(null);
                createMutation.mutate();
              }}
              style={({ pressed }) => [
                styles.modalBtn,
                styles.actionBtnPrimary,
                {
                  opacity:
                    createMutation.isPending ||
                    !newName.trim() ||
                    (newTransport === "stdio" ? !newCommand.trim() : !newUrl.trim())
                      ? 0.45
                      : pressed
                        ? 0.8
                        : 1,
                },
              ]}
            >
              <Text style={styles.actionBtnPrimaryText}>
                {createMutation.isPending ? "Adding…" : "Add & sync"}
              </Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>

      <Modal
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!deleteMutation.isPending && !open) {
            setPendingDelete(null);
            setDeleteError(null);
          }
        }}
        title="Delete MCP server everywhere"
        icon={<Icon name="Trash2" size={16} color={colors.statusDanger} />}
      >
        <Modal.Content>
          <Text style={styles.modalBodyText}>
            Permanently remove "{pendingDelete}" from everywhere?
          </Text>
          <Text style={styles.modalMutedText}>
            This removes it from {stateQuery.data?.configPath ?? DEFAULT_CONFIG_PATH} and deletes
            its entry from Pi, Antigravity, Codex, OpenCode, Claude Code, and Paseo Bots. This
            cannot be undone.
          </Text>

          {deleteError ? <Text style={styles.modalError}>{deleteError}</Text> : null}

          <View style={styles.modalActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel deleting MCP server"
              disabled={deleteMutation.isPending}
              onPress={() => {
                setPendingDelete(null);
                setDeleteError(null);
              }}
              style={({ pressed }) => [styles.modalBtn, { opacity: pressed ? 0.75 : 1 }]}
            >
              <Text style={styles.actionBtnText}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Confirm removing ${pendingDelete ?? "MCP server"} from everywhere`}
              disabled={deleteMutation.isPending || !pendingDelete}
              onPress={() => {
                if (!pendingDelete) return;
                setDeleteError(null);
                deleteMutation.mutate(pendingDelete);
              }}
              style={({ pressed }) => [
                styles.modalBtn,
                styles.actionBtnDanger,
                { opacity: deleteMutation.isPending ? 0.55 : pressed ? 0.8 : 1 },
              ]}
            >
              <Text style={styles.actionBtnDangerText}>
                {deleteMutation.isPending ? "Removing…" : "Delete everywhere"}
              </Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
