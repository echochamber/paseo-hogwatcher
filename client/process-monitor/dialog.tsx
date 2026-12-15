import {
  type PluginClientContext,
  type PluginSidebarItemProps,
  type PluginSurfaceProps,
  type PluginWorkspaceRowBadgeItemProps,
  useRpc,
  useSettings,
} from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  ScrollView,
  SidebarRow,
  useToast,
  WorkspaceRowBadge,
} from "@getpaseo/plugin/client/ui";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  compareByMetric,
  formatCpu,
  formatMemory,
  splitPatternLines,
} from "../../shared/format";
import {
  DEFAULT_HOGWATCHER_SETTINGS,
  type ProcessItem,
  type ProcessRef,
  hogwatcherSettings,
  processInvestigateRpc,
  processKillRpc,
} from "../../shared/process-monitor";
import {
  type ProcessScope,
  type ProjectWorkspaceGroup,
  buildScopeOptions,
  filterSnapshotByScope,
  groupWorkspacesByProject,
  isSameScope,
} from "../../shared/process-monitor/scope";
import {
  InfoTooltip,
  MetricColumns,
  QuietButton,
  StatBlock,
  type ThemeColors,
  pluralize,
} from "./components";
import {
  type InvestigateConfirmTarget,
  InvestigateConfirmModal,
  type ProcessDetailTarget,
  ProcessDetailsModal,
  StopIdleConfirmModal,
  WhitelistProcessModal,
} from "./modals";
import {
  ProjectGroupCard,
  SessionCard,
  type SortMode,
  type StopRequest,
} from "./process-rows";
import { requestOpenWhitelistEditor } from "./settings";
import {
  useFooterSnapshotSummary,
  useForceRefreshProcessSnapshot,
  useInvestigatorOptions,
  useProcessSnapshot,
  useWorkspaceBadgeSummary,
} from "./use-snapshot";

export interface OpenModalOptions {
  scope?: ProcessScope;
  expandLingeringWorkspaceId?: string;
  expandWorkspaceId?: string;
}

const openers: Array<(options?: OpenModalOptions) => void> = [];

export function requestProcessMonitorModal(options?: OpenModalOptions): boolean {
  const open = openers.at(-1);
  if (!open) return false;
  open(options);
  return true;
}

function SessionProcessesBody({
  client,
  colors,
  compact,
  initialOptions,
  onCloseParent,
}: {
  client: PluginClientContext;
  colors: ThemeColors;
  compact: boolean;
  initialOptions?: OpenModalOptions;
  onCloseParent?: () => void;
}) {
  const [sortMode, setSortMode] = useState<SortMode>("memory");
  const [scope, setScope] = useState<ProcessScope>(() => initialOptions?.scope ?? { kind: "all" });
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false);
  const [expandedLingering, setExpandedLingering] = useState<Record<string, boolean>>({});
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<Record<string, boolean>>(() =>
    initialOptions?.expandWorkspaceId ? { [initialOptions.expandWorkspaceId]: true } : {},
  );
  const [expandedTabs, setExpandedTabs] = useState<Record<string, boolean>>({});
  const [expandedUnits, setExpandedUnits] = useState<Record<string, boolean>>({});
  const [stoppingPids, setStoppingPids] = useState<Set<number>>(new Set());
  const [investigatingKey, setInvestigatingKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [detailTarget, setDetailTarget] = useState<ProcessDetailTarget | null>(null);
  const [whitelistTarget, setWhitelistTarget] = useState<ProcessDetailTarget | null>(null);
  const [savingWhitelist, setSavingWhitelist] = useState(false);
  const [savedWhitelistPattern, setSavedWhitelistPattern] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<InvestigateConfirmTarget | null>(null);
  const [stopMenuOpen, setStopMenuOpen] = useState(false);
  const [confirmStopIdleOpen, setConfirmStopIdleOpen] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<string>("");
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const userSelectedProviderRef = useRef(false);

  const { data, isLoading, error } = useProcessSnapshot(true);
  const settings = useSettings(hogwatcherSettings);
  const optionsQuery = useInvestigatorOptions(confirmTarget !== null);
  const forceRefresh = useForceRefreshProcessSnapshot();
  const stopProcesses = useRpc(processKillRpc);
  const investigateProcesses = useRpc(processInvestigateRpc);
  const toast = useToast();

  const investigatorOptions = useMemo(
    () =>
      optionsQuery.data ?? {
        defaultProvider: "",
        options: [],
      },
    [optionsQuery.data],
  );

  useEffect(() => {
    if (confirmTarget && optionsQuery.data && !userSelectedProviderRef.current) {
      setSelectedProvider(optionsQuery.data.defaultProvider);
    }
  }, [confirmTarget, optionsQuery.data]);

  useEffect(() => {
    setScope(initialOptions?.scope ?? { kind: "all" });
    setScopeMenuOpen(false);
    setStopMenuOpen(false);
    if (initialOptions?.expandWorkspaceId) {
      setExpandedWorkspaces((prev) => ({ ...prev, [initialOptions.expandWorkspaceId!]: true }));
    }
  }, [initialOptions]);

  useEffect(() => {
    if (!initialOptions?.expandLingeringWorkspaceId || !data) return;
    const matching = data.lingeringSessions.filter(
      (s) => s.workspaceId === initialOptions.expandLingeringWorkspaceId,
    );
    if (matching.length === 0) return;
    setExpandedLingering((prev) => {
      const next = { ...prev };
      for (const s of matching) next[s.id] = true;
      return next;
    });
  }, [initialOptions?.expandLingeringWorkspaceId, data]);

  const scoped = useMemo(() => (data ? filterSnapshotByScope(data, scope) : null), [data, scope]);
  const scopeOptions = useMemo(() => (data ? buildScopeOptions(data) : []), [data]);

  const sortedLingering = useMemo(() => {
    if (!scoped) return [];
    const cmp = compareByMetric(sortMode);
    return [...scoped.lingeringSessions]
      .map((session) => ({ ...session, processes: [...session.processes].sort(cmp) }))
      .sort(cmp);
  }, [scoped, sortMode]);

  const sortedUnknown = useMemo(() => {
    if (!scoped) return [];
    const cmp = compareByMetric(sortMode);
    return [...scoped.unknownSessions]
      .map((session) => ({ ...session, processes: [...session.processes].sort(cmp) }))
      .sort(cmp);
  }, [scoped, sortMode]);

  const projectGroups = useMemo<ProjectWorkspaceGroup[]>(() => {
    if (!scoped) return [];
    const cmp = compareByMetric(sortMode);
    const sortedWorkspaces = scoped.activeWorkspaces.map((ws) => ({
      ...ws,
      tabs: [...ws.tabs]
        .map((tab) => ({ ...tab, processes: [...tab.processes].sort(cmp) }))
        .sort(cmp),
    }));
    return groupWorkspacesByProject(sortedWorkspaces, sortMode);
  }, [scoped, sortMode]);

  const bulkResidualRefs = useMemo<ProcessRef[]>(() => {
    const refs: ProcessRef[] = [];
    for (const session of sortedLingering) {
      for (const proc of session.processes) {
        if (proc.bulkStoppable) refs.push({ pid: proc.pid, startedAtMs: proc.startedAtMs });
      }
    }
    return refs;
  }, [sortedLingering]);

  const bulkResidualCount = bulkResidualRefs.length;

  const bulkIdleProcesses = useMemo(() => {
    if (!scoped) return [];
    const list: ProcessItem[] = [];
    for (const ws of scoped.activeWorkspaces) {
      for (const tab of ws.tabs) {
        for (const proc of tab.processes) {
          if (proc.stale && proc.bulkStoppable) list.push(proc);
        }
      }
    }
    return list;
  }, [scoped]);

  const gracefulStop = data?.capabilities.gracefulStop !== false;
  const stopVerb = gracefulStop ? "Stop" : "End";

  async function handleRefresh() {
    setScopeMenuOpen(false);
    setStopMenuOpen(false);
    setRefreshing(true);
    try {
      await forceRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not refresh processes.");
    } finally {
      setRefreshing(false);
    }
  }

  const handleStop = useCallback(
    async (params: StopRequest) => {
      const trackedPids = (params.targets ?? []).map((t) => t.pid);
      if (trackedPids.length > 0) {
        setStoppingPids((prev) => new Set([...prev, ...trackedPids]));
      }
      try {
        const result = await stopProcesses({
          scope: params.scope,
          ...(params.targets ? { targets: params.targets } : {}),
        });
        if (result.stopped.length > 0) {
          toast.show(
            `${gracefulStop ? "Stopped" : "Ended"} ${pluralize(result.stopped.length, "process", "processes")} (${params.label})`,
            { variant: "success" },
          );
        }
        if (result.stillRunning.length > 0) {
          toast.show(
            `Signaled ${pluralize(result.stillRunning.length, "process", "processes")}, still running`,
            { variant: "warning" },
          );
        }
        if (result.failed.length > 0) {
          toast.error(
            `Could not stop ${pluralize(result.failed.length, "process", "processes")}: ${result.failed[0]?.error ?? "unknown error"}`,
          );
        }
        await forceRefresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not stop process.");
      } finally {
        if (trackedPids.length > 0) {
          setStoppingPids((prev) => {
            const next = new Set(prev);
            for (const pid of trackedPids) next.delete(pid);
            return next;
          });
        }
      }
    },
    [stopProcesses, gracefulStop, toast, forceRefresh],
  );

  const handleOpenAgent = useCallback(
    async (agentId: string) => {
      const target = client.composers({ agentId })[0];
      if (!target) {
        toast.error("Agent tab is not available on this host.");
        return;
      }
      try {
        onCloseParent?.();
        await target.focus();
      } catch {
        toast.error("Could not focus agent tab.");
      }
    },
    [client, onCloseParent, toast],
  );

  const openInvestigateConfirm = useCallback(
    (target: InvestigateConfirmTarget) => {
      userSelectedProviderRef.current = false;
      setConfirmTarget(target);
      setModelPickerOpen(false);
      setSelectedProvider(optionsQuery.data?.defaultProvider ?? "");
      void optionsQuery.refetch();
    },
    [optionsQuery],
  );

  async function handleConfirmInvestigate() {
    if (!confirmTarget || confirmTarget.targets.length === 0) return;
    const target = confirmTarget;
    const chosenProvider = selectedProvider.trim();
    setInvestigatingKey(target.key);
    try {
      const result = await investigateProcesses({
        targets: target.targets,
        workspaceId: target.workspaceId ?? null,
        sessionTitle: target.sessionTitle,
        ...(chosenProvider ? { provider: chosenProvider } : {}),
      });
      toast.show("Started investigator agent", { variant: "success" });
      setConfirmTarget(null);
      setDetailTarget(null);
      onCloseParent?.();
      const composer = client.composers({ agentId: result.agentId })[0];
      if (composer) {
        await composer.focus().catch(() => {});
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start investigator agent.");
    } finally {
      setInvestigatingKey(null);
    }
  }

  function openWhitelistSettings() {
    setWhitelistTarget(null);
    setSavedWhitelistPattern(null);
    setDetailTarget(null);
    onCloseParent?.();
    requestOpenWhitelistEditor();
    client.openSettings("hogwatcher");
  }

  async function handleAddWhitelistRule(pattern: string) {
    const trimmed = pattern.trim();
    if (!trimmed) return;
    if (settings.status !== "ready") {
      toast.error("Settings are still loading. Try again in a moment.");
      return;
    }
    setSavingWhitelist(true);
    try {
      const existingLines = splitPatternLines(settings.values.allowStalePatterns);
      const alreadyPresent = existingLines.some(
        (line) => line.toLowerCase() === trimmed.toLowerCase(),
      );
      const nextPatterns = alreadyPresent
        ? existingLines.join("\n")
        : [...existingLines, trimmed].join("\n");
      const ok = await settings.save(
        {
          ...settings.values,
          allowStalePatterns: nextPatterns,
        },
        settings.revision,
      );
      if (ok) {
        setSavedWhitelistPattern(trimmed);
        void forceRefresh().catch(() => {});
      } else {
        toast.error("Could not save whitelist rule.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save whitelist rule.");
    } finally {
      setSavingWhitelist(false);
    }
  }

  const handleToggleLingering = useCallback(
    (sessionId: string, currentExpanded: boolean) => {
      setExpandedLingering((prev) => ({ ...prev, [sessionId]: !currentExpanded }));
    },
    [],
  );

  const handleToggleWorkspace = useCallback((workspaceId: string, currentExpanded: boolean) => {
    setExpandedWorkspaces((prev) => ({ ...prev, [workspaceId]: !currentExpanded }));
  }, []);

  const handleToggleTab = useCallback((tabId: string, currentExpanded: boolean) => {
    setExpandedTabs((prev) => ({ ...prev, [tabId]: !currentExpanded }));
  }, []);

  const handleToggleUnit = useCallback((unitKey: string) => {
    setExpandedUnits((prev) => ({ ...prev, [unitKey]: !(prev[unitKey] ?? false) }));
  }, []);

  const handleSelectProjectScope = useCallback((projectName: string) => {
    setScope({ kind: "project", projectName });
    setScopeMenuOpen(false);
    setStopMenuOpen(false);
  }, []);

  const totalActiveWorkspaces = scoped?.activeWorkspaces.length ?? 0;
  const isScoped = scope.kind !== "all";
  const scopeLabel = scoped?.label ?? {
    icon: "Filter" as const,
    primary: "All",
    secondary: null,
  };

  return (
    <View style={{ flex: 1, minHeight: 0, position: "relative", backgroundColor: colors.surface0 }}>
      {scopeMenuOpen ? (
        <Pressable
          accessible={false}
          onPress={() => setScopeMenuOpen(false)}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 25,
          }}
        />
      ) : null}

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingHorizontal: 16,
          paddingVertical: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          backgroundColor: colors.surface1,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 14 : 20 }}>
          <StatBlock label="Memory" value={scoped ? formatMemory(scoped.totalRssKb) : "-"} colors={colors} />
          <StatBlock label="CPU" value={scoped ? formatCpu(scoped.totalCpuPercent) : "-"} colors={colors} />
          <StatBlock
            label="Processes"
            value={scoped ? String(scoped.totalProcessCount) : "-"}
            colors={colors}
          />
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {sortedLingering.length === 0 && bulkIdleProcesses.length > 0 ? (
            <QuietButton
              label={`${stopVerb} idle (${bulkIdleProcesses.length})`}
              colors={colors}
              onPress={() => {
                setScopeMenuOpen(false);
                setStopMenuOpen(false);
                setConfirmStopIdleOpen(true);
              }}
            />
          ) : null}

          <View
            style={{
              flexDirection: "row",
              borderRadius: 7,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface0,
              padding: 2,
            }}
          >
            {(["memory", "cpu"] as const).map((mode) => {
              const active = sortMode === mode;
              const label = mode === "memory" ? "Memory" : "CPU";
              return (
                <Pressable
                  key={mode}
                  accessibilityRole="button"
                  accessibilityLabel={`Sort by ${label}`}
                  onPress={() => {
                    setScopeMenuOpen(false);
                    setStopMenuOpen(false);
                    setSortMode(mode);
                  }}
                >
                  <View
                    style={{
                      paddingVertical: 4,
                      paddingHorizontal: 9,
                      borderRadius: 5,
                      backgroundColor: active ? colors.surface2 : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: active ? colors.foreground : colors.foregroundMuted,
                        fontSize: 11,
                        fontWeight: active ? "600" : "500",
                      }}
                    >
                      {label}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh processes"
            disabled={refreshing}
            onPress={() => void handleRefresh()}
          >
            {({ pressed }) => (
              <View
                style={{
                  padding: 6,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface2,
                  opacity: refreshing ? 0.45 : pressed ? 0.72 : 1,
                }}
              >
                <Icon name="RefreshCw" size={13} color={colors.foreground} />
              </View>
            )}
          </Pressable>
        </View>
      </View>

      {data && data.capabilities.supported ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 16,
            paddingVertical: 6,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
            backgroundColor: colors.surface0,
            zIndex: scopeMenuOpen ? 35 : 5,
          }}
        >
          <View style={{ position: "relative", flexShrink: 1, maxWidth: compact ? 240 : 260 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Filter scope: ${scopeLabel.primary}`}
              onPress={() => {
                setStopMenuOpen(false);
                setScopeMenuOpen((prev) => !prev);
              }}
            >
              {({ pressed }) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    alignSelf: "flex-start",
                    maxWidth: "100%",
                    gap: 5,
                    paddingVertical: 3,
                    paddingHorizontal: 8,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: isScoped ? colors.surface2 : colors.surface1,
                    opacity: pressed ? 0.75 : 1,
                  }}
                >
                  <Icon
                    name={scopeLabel.icon}
                    size={11}
                    color={isScoped ? colors.foreground : colors.foregroundMuted}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      color: isScoped ? colors.foreground : colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: isScoped ? "600" : "500",
                      flexShrink: 1,
                    }}
                  >
                    {scopeLabel.primary}
                  </Text>
                  <Icon
                    name={scopeMenuOpen ? "ChevronUp" : "ChevronDown"}
                    size={11}
                    color={colors.foregroundMuted}
                  />
                </View>
              )}
            </Pressable>

            {scopeMenuOpen ? (
              <View
                style={{
                  position: "absolute",
                  top: 28,
                  left: 0,
                  width: compact ? 260 : 340,
                  maxWidth: compact ? 280 : 380,
                  maxHeight: 320,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface1,
                  overflow: "hidden",
                  zIndex: 40,
                }}
              >
                <ScrollView style={{ maxHeight: 320 }}>
                  {scopeOptions.map((option, idx) => {
                    const active = isSameScope(option.scope, scope);
                    return (
                      <Pressable
                        key={option.key}
                        accessibilityRole="button"
                        onPress={() => {
                          setScope(option.scope);
                          setScopeMenuOpen(false);
                        }}
                      >
                        {({ pressed }) => (
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 10,
                              paddingVertical: 7,
                              paddingRight: 11,
                              paddingLeft: 10 + option.indent * 14,
                              borderTopWidth: idx > 0 && option.indent === 0 ? 1 : 0,
                              borderTopColor: colors.border,
                              backgroundColor: active
                                ? colors.surface2
                                : pressed
                                  ? colors.surface2
                                  : "transparent",
                            }}
                          >
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 6,
                                flex: 1,
                                minWidth: 0,
                              }}
                            >
                              <Icon
                                name={option.icon}
                                size={12}
                                color={
                                  option.isLingering
                                    ? colors.statusWarning
                                    : active
                                      ? colors.foreground
                                      : colors.foregroundMuted
                                }
                              />
                              <Text
                                numberOfLines={1}
                                style={{
                                  color: option.isLingering
                                    ? colors.statusWarning
                                    : colors.foreground,
                                  fontSize: 12,
                                  fontWeight: active ? "600" : option.indent === 0 ? "500" : "400",
                                  flexShrink: 1,
                                }}
                              >
                                {option.label}
                              </Text>
                            </View>
                            <Text
                              style={{
                                color: colors.foregroundMuted,
                                fontSize: 11,
                                fontVariant: ["tabular-nums"],
                              }}
                            >
                              {formatMemory(option.rssKb)}
                            </Text>
                          </View>
                        )}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}
          </View>

          {isScoped ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear scope filter"
              onPress={() => {
                setScope({ kind: "all" });
                setScopeMenuOpen(false);
                setStopMenuOpen(false);
              }}
            >
              {({ pressed }) => (
                <View
                  style={{
                    padding: 4,
                    borderRadius: 5,
                    opacity: pressed ? 0.6 : 0.85,
                  }}
                >
                  <Icon name="X" size={12} color={colors.foregroundMuted} />
                </View>
              )}
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 14, gap: 16 }}
      >
        {isLoading && !data ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
            Scanning session processes...
          </Text>
        ) : error ? (
          <Text style={{ color: colors.statusDanger, fontSize: 13 }}>
            {error instanceof Error ? error.message : "Could not read process list."}
          </Text>
        ) : data && !data.capabilities.supported ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
            {data.capabilities.unsupportedReason ?? "Process monitoring is not supported on this host."}
          </Text>
        ) : !scoped || scoped.totalProcessCount === 0 ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
            {isScoped
              ? "No processes are running in this scope."
              : "No session processes are running."}
          </Text>
        ) : (
          <View style={{ gap: 18, position: "relative" }}>
            {stopMenuOpen ? (
              <Pressable
                accessible={false}
                onPress={() => setStopMenuOpen(false)}
                style={{
                  position: "absolute",
                  top: -20,
                  left: -20,
                  right: -20,
                  bottom: -20,
                  zIndex: 15,
                }}
              />
            ) : null}

            {sortedLingering.length > 0 ? (
              <View style={{ gap: 8, ...(stopMenuOpen ? { zIndex: 30 } : {}) }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    paddingHorizontal: 12,
                    zIndex: 20,
                  }}
                >
                  <View style={{ gap: 1, flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                      <Text
                        style={{
                          color: colors.statusWarning,
                          fontSize: 12,
                          fontWeight: "600",
                        }}
                      >
                        Residual Processes
                      </Text>
                      <InfoTooltip
                        tooltip="Processes that outlive their agents"
                        minWidth={215}
                        colors={colors}
                      />
                    </View>
                    <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                      {pluralize(scoped.lingeringProcessCount, "process", "processes")},{" "}
                      {formatMemory(scoped.lingeringRssKb)}
                    </Text>
                  </View>

                  <View style={{ position: "relative" }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Stop all options"
                      onPress={() => {
                        setScopeMenuOpen(false);
                        setStopMenuOpen((prev) => !prev);
                      }}
                    >
                      {({ pressed }) => (
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 5,
                            paddingVertical: 4,
                            paddingHorizontal: 9,
                            borderRadius: 6,
                            borderWidth: 1,
                            borderColor: colors.statusDanger,
                            backgroundColor: colors.surface2,
                            opacity: pressed ? 0.72 : 1,
                          }}
                        >
                          <Text
                            numberOfLines={1}
                            style={{
                              color: colors.statusDanger,
                              fontSize: 11,
                              fontWeight: "600",
                            }}
                          >
                            {stopVerb} all
                          </Text>
                          <Icon
                            name={stopMenuOpen ? "ChevronUp" : "ChevronDown"}
                            size={12}
                            color={colors.statusDanger}
                          />
                        </View>
                      )}
                    </Pressable>

                    {stopMenuOpen ? (
                      <View
                        style={{
                          position: "absolute",
                          top: 30,
                          right: 0,
                          minWidth: 148,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: colors.border,
                          backgroundColor: colors.surface1,
                          overflow: "hidden",
                          zIndex: 35,
                        }}
                      >
                        <Pressable
                          accessibilityRole="button"
                          disabled={bulkResidualCount === 0}
                          onPress={() => {
                            setStopMenuOpen(false);
                            if (isScoped) {
                              void handleStop({
                                scope: "pids",
                                targets: bulkResidualRefs,
                                label: `residual in ${scopeLabel.primary}`,
                              });
                            } else {
                              void handleStop({ scope: "residual", label: "residual processes" });
                            }
                          }}
                        >
                          {({ pressed }) => (
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 10,
                                paddingHorizontal: 11,
                                paddingVertical: 8,
                                backgroundColor: pressed ? colors.surface2 : "transparent",
                                opacity: bulkResidualCount === 0 ? 0.4 : 1,
                              }}
                            >
                              <Text
                                style={{
                                  color: colors.statusDanger,
                                  fontSize: 12,
                                  fontWeight: "600",
                                }}
                              >
                                Residual
                              </Text>
                              <Text
                                style={{
                                  color: colors.foregroundMuted,
                                  fontSize: 11,
                                  fontVariant: ["tabular-nums"],
                                }}
                              >
                                {bulkResidualCount}
                              </Text>
                            </View>
                          )}
                        </Pressable>

                        <Pressable
                          accessibilityRole="button"
                          disabled={bulkIdleProcesses.length === 0}
                          onPress={() => {
                            setStopMenuOpen(false);
                            setConfirmStopIdleOpen(true);
                          }}
                        >
                          {({ pressed }) => (
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 10,
                                paddingHorizontal: 11,
                                paddingVertical: 8,
                                borderTopWidth: 1,
                                borderTopColor: colors.border,
                                backgroundColor: pressed ? colors.surface2 : "transparent",
                                opacity: bulkIdleProcesses.length === 0 ? 0.4 : 1,
                              }}
                            >
                              <Text
                                style={{
                                  color: colors.statusWarning,
                                  fontSize: 12,
                                  fontWeight: "600",
                                }}
                              >
                                Idle
                              </Text>
                              <Text
                                style={{
                                  color: colors.foregroundMuted,
                                  fontSize: 11,
                                  fontVariant: ["tabular-nums"],
                                }}
                              >
                                {bulkIdleProcesses.length}
                              </Text>
                            </View>
                          )}
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                </View>

                {sortedLingering.map((session) => {
                  const defaultExpanded =
                    (scope.kind === "session" &&
                      (session.id === scope.sessionId || session.agentId === scope.sessionId)) ||
                    (scope.kind === "workspace" && session.workspaceId === scope.workspaceId);
                  const expanded = expandedLingering[session.id] ?? defaultExpanded;
                  return (
                    <SessionCard
                      key={`session-${session.id}`}
                      session={session}
                      isUnknown={false}
                      sortMode={sortMode}
                      isExpanded={expanded}
                      expandedUnits={expandedUnits}
                      stoppingPids={stoppingPids}
                      investigatingKey={investigatingKey}
                      compact={compact}
                      stopVerb={stopVerb}
                      colors={colors}
                      onToggleExpand={(id) => handleToggleLingering(id, expanded)}
                      onToggleUnit={handleToggleUnit}
                      onSelectDetail={setDetailTarget}
                      onInvestigate={openInvestigateConfirm}
                      onStop={(req) => void handleStop(req)}
                    />
                  );
                })}
              </View>
            ) : null}

            {projectGroups.length > 0 ? (
              <View style={{ gap: 10 }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    paddingHorizontal: 13,
                  }}
                >
                  <Text
                    style={{
                      color: colors.foregroundMuted,
                      fontSize: 12,
                      fontWeight: "600",
                    }}
                  >
                    Active workspaces ({totalActiveWorkspaces})
                  </Text>
                  <MetricColumns memory="Memory" cpu="CPU" header compact={compact} colors={colors} />
                </View>
                {projectGroups.map((group, groupIndex) => (
                  <ProjectGroupCard
                    key={`proj-${group.key}`}
                    group={group}
                    groupIndex={groupIndex}
                    scope={scope}
                    expandedWorkspaces={expandedWorkspaces}
                    expandedTabs={expandedTabs}
                    expandedUnits={expandedUnits}
                    sortMode={sortMode}
                    stoppingPids={stoppingPids}
                    investigatingKey={investigatingKey}
                    compact={compact}
                    stopVerb={stopVerb}
                    colors={colors}
                    onSelectProjectScope={handleSelectProjectScope}
                    onToggleWorkspace={handleToggleWorkspace}
                    onToggleTab={handleToggleTab}
                    onToggleUnit={handleToggleUnit}
                    onOpenAgent={(agentId) => void handleOpenAgent(agentId)}
                    onSelectDetail={setDetailTarget}
                    onInvestigate={openInvestigateConfirm}
                    onStop={(req) => void handleStop(req)}
                  />
                ))}
              </View>
            ) : null}

            {sortedUnknown.length > 0 ? (
              <View style={{ gap: 8 }}>
                <View style={{ paddingHorizontal: 12 }}>
                  <Text
                    style={{ color: colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}
                  >
                    Unrecognized sessions ({sortedUnknown.length})
                  </Text>
                </View>
                {sortedUnknown.map((session) => {
                  const defaultExpanded =
                    (scope.kind === "session" &&
                      (session.id === scope.sessionId || session.agentId === scope.sessionId)) ||
                    (scope.kind === "workspace" && session.workspaceId === scope.workspaceId);
                  const expanded = expandedLingering[session.id] ?? defaultExpanded;
                  return (
                    <SessionCard
                      key={`session-${session.id}`}
                      session={session}
                      isUnknown
                      sortMode={sortMode}
                      isExpanded={expanded}
                      expandedUnits={expandedUnits}
                      stoppingPids={stoppingPids}
                      investigatingKey={investigatingKey}
                      compact={compact}
                      stopVerb={stopVerb}
                      colors={colors}
                      onToggleExpand={(id) => handleToggleLingering(id, expanded)}
                      onToggleUnit={handleToggleUnit}
                      onSelectDetail={setDetailTarget}
                      onInvestigate={openInvestigateConfirm}
                      onStop={(req) => void handleStop(req)}
                    />
                  );
                })}
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>

      <ProcessDetailsModal
        target={detailTarget}
        capabilities={data?.capabilities ?? null}
        stopping={detailTarget ? stoppingPids.has(detailTarget.proc.pid) : false}
        investigating={investigatingKey !== null}
        colors={colors}
        onClose={() => setDetailTarget(null)}
        onInvestigate={openInvestigateConfirm}
        onWhitelist={(target) => {
          setDetailTarget(null);
          setSavedWhitelistPattern(null);
          setWhitelistTarget(target);
        }}
        onEditWhitelist={openWhitelistSettings}
        onStop={(target) => {
          setDetailTarget(null);
          void handleStop({
            scope: "pids",
            targets: [{ pid: target.proc.pid, startedAtMs: target.proc.startedAtMs }],
            label: target.proc.command,
          });
        }}
      />

      <WhitelistProcessModal
        target={whitelistTarget}
        saving={savingWhitelist}
        savedPattern={savedWhitelistPattern}
        colors={colors}
        onClose={() => {
          setWhitelistTarget(null);
          setSavedWhitelistPattern(null);
        }}
        onConfirm={(pattern) => void handleAddWhitelistRule(pattern)}
        onOpenSettings={openWhitelistSettings}
      />

      <InvestigateConfirmModal
        target={confirmTarget}
        selectedProvider={selectedProvider}
        modelPickerOpen={modelPickerOpen}
        loadingOptions={optionsQuery.isFetching}
        investigating={investigatingKey !== null}
        investigatorOptions={investigatorOptions}
        colors={colors}
        onSelectProvider={(val) => {
          userSelectedProviderRef.current = true;
          setSelectedProvider(val);
          setModelPickerOpen(false);
        }}
        onTogglePicker={() => setModelPickerOpen((prev) => !prev)}
        onClose={() => {
          setConfirmTarget(null);
          setModelPickerOpen(false);
        }}
        onConfirm={() => void handleConfirmInvestigate()}
      />

      <StopIdleConfirmModal
        open={confirmStopIdleOpen}
        idleProcesses={bulkIdleProcesses}
        gracefulStop={gracefulStop}
        busy={bulkIdleProcesses.some((p) => stoppingPids.has(p.pid))}
        colors={colors}
        onClose={() => setConfirmStopIdleOpen(false)}
        onConfirm={() => {
          setConfirmStopIdleOpen(false);
          if (isScoped) {
            void handleStop({
              scope: "pids",
              targets: bulkIdleProcesses.map((p) => ({ pid: p.pid, startedAtMs: p.startedAtMs })),
              label: `idle in ${scopeLabel.primary}`,
            });
          } else {
            void handleStop({ scope: "idle", label: "idle processes" });
          }
        }}
      />
    </View>
  );
}

export function createProcessMonitorFooterItem(client: PluginClientContext) {
  return function ProcessMonitorFooterItem({ theme, layout }: PluginSidebarItemProps) {
    const [open, setOpen] = useState(false);
    const [openOptions, setOpenOptions] = useState<OpenModalOptions | undefined>(undefined);
    const { trailingText, hasLingering } = useFooterSnapshotSummary();

    useEffect(() => {
      const show = (opts?: OpenModalOptions) => {
        setOpenOptions(opts);
        setOpen(true);
      };
      openers.push(show);
      return () => {
        const idx = openers.indexOf(show);
        if (idx !== -1) openers.splice(idx, 1);
      };
    }, []);

    const { colors } = theme;

    return (
      <>
        <SidebarRow
          icon="Activity"
          label="Processes"
          onPress={() => {
            setOpenOptions(undefined);
            setOpen(true);
          }}
          trailing={
            trailingText ? (
              <Text
                numberOfLines={1}
                style={{
                  color: hasLingering ? colors.statusWarning : colors.foregroundMuted,
                  fontSize: 11,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {trailingText}
              </Text>
            ) : undefined
          }
        />

        <Modal
          title="Session Processes"
          icon={<Icon name="Activity" size={18} color={colors.foreground} />}
          open={open}
          onOpenChange={setOpen}
        >
          <Modal.Content scrollable={false} style={{ flex: 1, minHeight: 0 }}>
            {open ? (
              <SessionProcessesBody
                client={client}
                colors={colors}
                compact={layout.compact}
                initialOptions={openOptions}
                onCloseParent={() => setOpen(false)}
              />
            ) : null}
          </Modal.Content>
        </Modal>
      </>
    );
  };
}

export function createProcessMonitorScreen(client: PluginClientContext) {
  return function ProcessMonitorScreen({ theme, layout }: PluginSurfaceProps) {
    return (
      <SessionProcessesBody
        client={client}
        colors={theme.colors}
        compact={layout.compact}
      />
    );
  };
}

export const WorkspaceProcessBadge = memo(function WorkspaceProcessBadge({
  workspaceId,
}: PluginWorkspaceRowBadgeItemProps) {
  const settings = useSettings(hogwatcherSettings);
  const showUsage =
    settings.status === "ready"
      ? settings.values.showWorkspaceMemoryBadge
      : DEFAULT_HOGWATCHER_SETTINGS.showWorkspaceMemoryBadge;
  const minMemoryMb =
    settings.status === "ready"
      ? settings.values.workspaceBadgeMinMemoryMb
      : DEFAULT_HOGWATCHER_SETTINGS.workspaceBadgeMinMemoryMb;
  const minCpuPercent =
    settings.status === "ready"
      ? settings.values.workspaceBadgeMinCpuPercent
      : DEFAULT_HOGWATCHER_SETTINGS.workspaceBadgeMinCpuPercent;
  const badge = useWorkspaceBadgeSummary(workspaceId, {
    showUsage,
    minMemoryMb,
    minCpuPercent,
  });

  if (badge.kind === "none") return null;

  if (badge.kind === "lingering") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Inspect ${pluralize(badge.count, "lingering process", "lingering processes")}`}
        onPress={(e) => {
          e?.stopPropagation?.();
          requestProcessMonitorModal({
            scope: { kind: "workspace", workspaceId },
            expandLingeringWorkspaceId: workspaceId,
          });
        }}
      >
        {({ pressed }) => (
          <View style={{ opacity: pressed ? 0.68 : 1 }}>
            <WorkspaceRowBadge
              icon="AlertTriangle"
              label={`${badge.count} lingering`}
              tone="warning"
            />
          </View>
        )}
      </Pressable>
    );
  }

  const summaryParts: string[] = [];
  if (badge.memoryLabel) summaryParts.push(`${badge.memoryLabel} memory`);
  if (badge.cpuLabel) summaryParts.push(`${badge.cpuLabel} CPU`);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Inspect ${summaryParts.join(", ")} in workspace`}
      onPress={(e) => {
        e?.stopPropagation?.();
        requestProcessMonitorModal({
          scope: { kind: "workspace", workspaceId },
          expandWorkspaceId: workspaceId,
        });
      }}
    >
      {({ pressed }) => (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            opacity: pressed ? 0.68 : 1,
          }}
        >
          {badge.memoryLabel ? (
            <WorkspaceRowBadge icon="MemoryStick" label={badge.memoryLabel} tone="muted" />
          ) : null}
          {badge.cpuLabel ? (
            <WorkspaceRowBadge icon="Cpu" label={badge.cpuLabel} tone="muted" />
          ) : null}
        </View>
      )}
    </Pressable>
  );
});
