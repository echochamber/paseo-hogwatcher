import {
  type PluginButtonRegistration,
  type PluginClientContext,
  type PluginSidebarItemProps,
  type PluginSurfaceProps,
  type PluginWorkspaceRowBadgeItemProps,
  useRpc,
  useSettings,
  useWorkspaces,
} from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  type ModalProps,
  ScrollView,
  SidebarRow,
  TextInput,
  useToast,
  WorkspaceRowBadge,
  type WorkspaceRowBadgeProps,
} from "@getpaseo/plugin/client/ui";
import { type ComponentType, memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, type TextInput as NativeTextInput, View } from "react-native";
import {
  formatCpu,
  formatMemory,
  splitPatternLines,
} from "../../shared/format";
import {
  DEFAULT_HOGWATCHER_SETTINGS,
  type ProcessRef,
  hogwatcherSettings,
  processInvestigateRpc,
  processKillRpc,
} from "../../shared/process-monitor";
import {
  type ProcessScope,
  type ProjectWorkspaceGroup,
  buildScopeOptions,
  collectBulkIdleProcesses,
  collectBulkResidualProcesses,
  filterScopeOptions,
  filterSnapshotByScope,
  groupWorkspacesByProject,
  isSameScope,
  matchesSession,
  sortAgentGroups,
} from "../../shared/process-monitor/scope";
import { groupProcessUnits } from "../../shared/process-monitor/units";
import {
  HoverMenuRow,
  InfoTooltip,
  MetricColumns,
  NativeTooltip,
  QuietButton,
  StatBlock,
  type ThemeColors,
  TooltipThemeProvider,
  pluralize,
} from "./components";
import {
  type InvestigateConfirmTarget,
  type ProcessDetailTarget,
  ProcessDetailsView,
  StopIdleConfirmModal,
  WhitelistProcessModal,
} from "./modals";
import {
  type DrillUnitSelection,
  ProcessUnitDetailView,
  ProjectGroupCard,
  SessionCard,
  type SortMode,
  type StopRequest,
} from "./process-rows";
import { BadgeThresholdSelects, requestOpenWhitelistEditor } from "./settings";
import {
  useFooterSnapshotSummary,
  useForceRefreshProcessSnapshot,
  useProcessSnapshot,
  useWorkspaceBadgeSummary,
} from "./use-snapshot";

// Typed wrappers for Paseo Personal fork SDK extensions (D8 badge tooltip, D9 modal header slots).
// Stock Paseo ignores unknown props safely.
const ForkModal = Modal as typeof Modal &
  ComponentType<ModalProps & { subtitle?: ReactNode; actions?: ReactNode }>;
const ForkWorkspaceRowBadge = WorkspaceRowBadge as ComponentType<
  WorkspaceRowBadgeProps & { tooltip?: string }
>;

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
  const [lingeringOnly, setLingeringOnly] = useState(false);
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false);
  const [scopeQuery, setScopeQuery] = useState("");
  const [quickSettingsOpen, setQuickSettingsOpen] = useState(false);
  const scopeSearchInputRef = useRef<NativeTextInput | null>(null);
  const previousScopeFocusRef = useRef<{ focus?: () => void; isConnected?: boolean } | null>(null);
  const wasScopeMenuOpenRef = useRef(false);
  const [expandedLingering, setExpandedLingering] = useState<Record<string, boolean>>({});
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<Record<string, boolean>>(() =>
    initialOptions?.expandWorkspaceId ? { [initialOptions.expandWorkspaceId]: true } : {},
  );
  const [expandedTabs, setExpandedTabs] = useState<Record<string, boolean>>({});
  const [drilledUnit, setDrilledUnit] = useState<DrillUnitSelection | null>(null);
  const [stoppingPids, setStoppingPids] = useState<Set<number>>(new Set());
  const [investigatingKey, setInvestigatingKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [detailTarget, setDetailTarget] = useState<ProcessDetailTarget | null>(null);
  const [whitelistTarget, setWhitelistTarget] = useState<ProcessDetailTarget | null>(null);
  const [savingWhitelist, setSavingWhitelist] = useState(false);
  const [savedWhitelistPattern, setSavedWhitelistPattern] = useState<string | null>(null);
  const [stopMenuOpen, setStopMenuOpen] = useState(false);
  const [confirmStopIdleOpen, setConfirmStopIdleOpen] = useState(false);

  const { data, isLoading, error } = useProcessSnapshot(true);
  const settings = useSettings(hogwatcherSettings);
  const forceRefresh = useForceRefreshProcessSnapshot();
  const stopProcesses = useRpc(processKillRpc);
  const investigateProcesses = useRpc(processInvestigateRpc);
  const toast = useToast();

  useEffect(() => {
    setScope(initialOptions?.scope ?? { kind: "all" });
    setScopeMenuOpen(false);
    setStopMenuOpen(false);
    setDrilledUnit(null);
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
  const filteredScopeOptions = useMemo(
    () => filterScopeOptions(scopeOptions, scopeQuery),
    [scopeOptions, scopeQuery],
  );

  useEffect(() => {
    const wasOpen = wasScopeMenuOpenRef.current;
    wasScopeMenuOpenRef.current = scopeMenuOpen;

    if (scopeMenuOpen && !wasOpen) {
      setScopeQuery("");
      const frame =
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame(() => scopeSearchInputRef.current?.focus?.())
          : null;
      if (frame === null) {
        scopeSearchInputRef.current?.focus?.();
      }
      return () => {
        if (frame !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(frame);
        }
      };
    }

    if (!scopeMenuOpen && wasOpen) {
      setScopeQuery("");
      const prev = previousScopeFocusRef.current;
      previousScopeFocusRef.current = null;
      if (prev && prev.isConnected !== false) {
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => prev.focus?.());
        } else {
          prev.focus?.();
        }
      }
    }
  }, [scopeMenuOpen]);

  const sortedLingering = useMemo(
    () => (scoped ? sortAgentGroups(scoped.lingeringSessions, sortMode) : []),
    [scoped, sortMode],
  );

  const sortedUnknown = useMemo(
    () => (scoped ? sortAgentGroups(scoped.unknownSessions, sortMode) : []),
    [scoped, sortMode],
  );

  const projectGroups = useMemo<ProjectWorkspaceGroup[]>(() => {
    if (!scoped) return [];
    const sortedWorkspaces = scoped.activeWorkspaces.map((ws) => ({
      ...ws,
      tabs: sortAgentGroups(ws.tabs, sortMode),
    }));
    return groupWorkspacesByProject(sortedWorkspaces, sortMode);
  }, [scoped, sortMode]);

  const bulkResidualRefs = useMemo<ProcessRef[]>(
    () =>
      collectBulkResidualProcesses(sortedLingering).map((proc) => ({
        pid: proc.pid,
        startedAtMs: proc.startedAtMs,
      })),
    [sortedLingering],
  );

  const bulkResidualCount = bulkResidualRefs.length;

  const bulkIdleProcesses = useMemo(
    () => (scoped ? collectBulkIdleProcesses(scoped.activeWorkspaces) : []),
    [scoped],
  );

  const settingsValues =
    settings.status === "ready" ? settings.values : DEFAULT_HOGWATCHER_SETTINGS;
  const settingsSaveError = settings.status === "ready" ? settings.saveError : null;
  useEffect(() => {
    if (settingsSaveError) toast.error(settingsSaveError);
  }, [settingsSaveError, toast]);

  const gracefulStop = data?.capabilities.gracefulStop !== false;
  const stopVerb = gracefulStop ? "Kill" : "End";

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
            `${gracefulStop ? "Killed" : "Ended"} ${pluralize(result.stopped.length, "process", "processes")} (${params.label})`,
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

  const handleInvestigate = useCallback(
    async (target: InvestigateConfirmTarget) => {
      if (target.targets.length === 0) return;
      setInvestigatingKey(target.key);
      try {
        const result = await investigateProcesses({
          targets: target.targets,
          workspaceId: target.workspaceId ?? null,
          sessionTitle: target.sessionTitle,
        });
        toast.show("Started explain agent", { variant: "success" });
        setDetailTarget(null);
        onCloseParent?.();
        const composer = client.composers({ agentId: result.agentId })[0];
        if (composer) {
          await composer.focus().catch(() => {});
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not start explain agent.");
      } finally {
        setInvestigatingKey(null);
      }
    },
    [client, investigateProcesses, onCloseParent, toast],
  );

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
        toast.error("Could not save allowlist rule.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save allowlist rule.");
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

  const handleDrillUnit = useCallback((selection: DrillUnitSelection) => {
    setScopeMenuOpen(false);
    setStopMenuOpen(false);
    setDrilledUnit(selection);
  }, []);

  const handleSelectProjectScope = useCallback((projectName: string) => {
    setScope({ kind: "project", projectName });
    setScopeMenuOpen(false);
    setStopMenuOpen(false);
    setDrilledUnit(null);
  }, []);

  const resolvedDrilledUnit = useMemo(() => {
    if (!drilledUnit || !scoped) return null;
    const allSessions = [
      ...scoped.activeWorkspaces.flatMap((ws) => ws.tabs),
      ...scoped.lingeringSessions,
      ...scoped.unknownSessions,
    ];
    const session = allSessions.find((s) => s.id === drilledUnit.sessionId);
    if (!session) return null;
    const units = groupProcessUnits(session.processes, sortMode);
    const unit = units.find((u) => u.key === drilledUnit.unitKey);
    if (!unit) return null;
    return {
      unit,
      context: drilledUnit.context,
      agentId: drilledUnit.agentId ?? session.agentId,
    };
  }, [drilledUnit, scoped, sortMode]);

  useEffect(() => {
    if (drilledUnit && scoped && !resolvedDrilledUnit) {
      setDrilledUnit(null);
    }
  }, [drilledUnit, scoped, resolvedDrilledUnit]);

  const anyExpanded = useMemo(() => {
    if (!scoped) return false;
    if (!lingeringOnly) {
      for (let gIdx = 0; gIdx < projectGroups.length; gIdx += 1) {
        const group = projectGroups[gIdx]!;
        for (let wIdx = 0; wIdx < group.workspaces.length; wIdx += 1) {
          const ws = group.workspaces[wIdx]!;
          const isFirst = gIdx === 0 && wIdx === 0;
          const defaultOpen = isFirst || scope.kind === "workspace" || scope.kind === "session";
          const singleTab = ws.tabs.length === 1 ? ws.tabs[0]! : null;
          const open = singleTab
            ? (expandedTabs[singleTab.id] ?? defaultOpen)
            : (expandedWorkspaces[ws.workspaceId] ?? defaultOpen);
          if (open) return true;
        }
      }
    }
    const sessions = lingeringOnly ? sortedLingering : [...sortedLingering, ...sortedUnknown];
    for (const session of sessions) {
      const defaultOpen =
        (scope.kind === "session" && matchesSession(session, scope.sessionId)) ||
        (scope.kind === "workspace" && session.workspaceId === scope.workspaceId);
      if (expandedLingering[session.id] ?? defaultOpen) return true;
    }
    return false;
  }, [
    scoped,
    lingeringOnly,
    projectGroups,
    scope,
    expandedTabs,
    expandedWorkspaces,
    sortedLingering,
    sortedUnknown,
    expandedLingering,
  ]);

  const handleToggleExpandAll = useCallback(() => {
    setScopeMenuOpen(false);
    setStopMenuOpen(false);
    setQuickSettingsOpen(false);
    const next = !anyExpanded;
    const nextWorkspaces: Record<string, boolean> = { ...expandedWorkspaces };
    const nextTabs: Record<string, boolean> = { ...expandedTabs };
    const nextLingering: Record<string, boolean> = { ...expandedLingering };

    for (const group of projectGroups) {
      for (const ws of group.workspaces) {
        nextWorkspaces[ws.workspaceId] = next;
        for (const tab of ws.tabs) {
          nextTabs[tab.id] = next;
        }
      }
    }
    for (const session of [...sortedLingering, ...sortedUnknown]) {
      nextLingering[session.id] = next;
    }

    setExpandedWorkspaces(nextWorkspaces);
    setExpandedTabs(nextTabs);
    setExpandedLingering(nextLingering);
  }, [
    anyExpanded,
    expandedWorkspaces,
    expandedTabs,
    expandedLingering,
    projectGroups,
    sortedLingering,
    sortedUnknown,
  ]);

  const totalActiveWorkspaces = scoped?.activeWorkspaces.length ?? 0;
  const lingeringCpuPercent = useMemo(
    () => sortedLingering.reduce((sum, session) => sum + session.cpuPercent, 0),
    [sortedLingering],
  );
  const displayedMemory = scoped
    ? formatMemory(lingeringOnly ? scoped.lingeringRssKb : scoped.totalRssKb)
    : "-";
  const displayedCpu = scoped
    ? formatCpu(lingeringOnly ? lingeringCpuPercent : scoped.totalCpuPercent)
    : "-";
  const displayedCount = scoped
    ? String(lingeringOnly ? scoped.lingeringProcessCount : scoped.totalProcessCount)
    : "-";
  const isScoped = scope.kind !== "all";
  const scopeLabel = scoped?.label ?? {
    icon: "Filter" as const,
    primary: "All",
    secondary: null,
  };

  const renderSessionCards = (sessions: typeof sortedLingering, isUnknown: boolean) =>
    sessions.map((session) => {
      const defaultExpanded =
        (scope.kind === "session" && matchesSession(session, scope.sessionId)) ||
        (scope.kind === "workspace" && session.workspaceId === scope.workspaceId);
      const expanded = expandedLingering[session.id] ?? defaultExpanded;
      return (
        <SessionCard
          key={`session-${session.id}`}
          session={session}
          isUnknown={isUnknown}
          sortMode={sortMode}
          isExpanded={expanded}
          stoppingPids={stoppingPids}
          investigatingKey={investigatingKey}
          compact={compact}
          stopVerb={stopVerb}
          colors={colors}
          onToggleExpand={(id) => handleToggleLingering(id, expanded)}
          onDrillUnit={handleDrillUnit}
          onSelectDetail={setDetailTarget}
          onInvestigate={handleInvestigate}
          onStop={(req) => void handleStop(req)}
        />
      );
    });

  return (
    <TooltipThemeProvider value={colors}>
    <View style={{ flex: 1, minHeight: 0, position: "relative", backgroundColor: colors.surface0 }}>
      {scopeMenuOpen || quickSettingsOpen ? (
        <Pressable
          accessible={false}
          onPress={() => {
            setScopeMenuOpen(false);
            setQuickSettingsOpen(false);
          }}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(0, 0, 0, 0.36)",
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
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          backgroundColor: colors.surface1,
          zIndex: quickSettingsOpen ? 40 : 10,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 10 : 14 }}>
          <StatBlock
            label="RAM"
            value={displayedMemory}
            minWidth={compact ? 66 : 76}
            colors={colors}
          />
          <StatBlock
            label="CPU"
            value={displayedCpu}
            minWidth={compact ? 48 : 54}
            colors={colors}
          />
          <StatBlock
            label="Processes"
            value={displayedCount}
            minWidth={compact ? 56 : 62}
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

          <NativeTooltip title="Cycle sorts">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Sort by ${sortMode === "memory" ? "RAM" : sortMode === "cpu" ? "CPU" : "Time"} (click to toggle)`}
              onPress={() => {
                setScopeMenuOpen(false);
                setStopMenuOpen(false);
                setQuickSettingsOpen(false);
                setSortMode((prev) =>
                  prev === "memory" ? "cpu" : prev === "cpu" ? "time" : "memory",
                );
              }}
            >
              {({ pressed }) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingVertical: 5,
                    paddingHorizontal: 8,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.surface2,
                    opacity: pressed ? 0.72 : 1,
                  }}
                >
                  <Icon name="ArrowUpDown" size={11} color={colors.foregroundMuted} />
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
                    Sort:
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={{
                      width: 30,
                      color: colors.foreground,
                      fontSize: 11,
                      fontWeight: "600",
                    }}
                  >
                    {sortMode === "memory" ? "RAM" : sortMode === "cpu" ? "CPU" : "Time"}
                  </Text>
                </View>
              )}
            </Pressable>
          </NativeTooltip>

          {!resolvedDrilledUnit && !detailTarget ? (
            <NativeTooltip title={anyExpanded ? "Collapse all" : "Expand all"}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={anyExpanded ? "Collapse all" : "Expand all"}
                onPress={handleToggleExpandAll}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      padding: 6,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface2,
                      opacity: pressed ? 0.72 : 1,
                    }}
                  >
                    <Icon
                      name={anyExpanded ? "ChevronsDownUp" : "ChevronsUpDown"}
                      size={13}
                      color={colors.foregroundMuted}
                    />
                  </View>
                )}
              </Pressable>
            </NativeTooltip>
          ) : null}

          <NativeTooltip title="Refresh">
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
          </NativeTooltip>

          <View style={{ position: "relative" }}>
            <NativeTooltip title="Settings">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Badge threshold settings"
                onPress={() => {
                  setScopeMenuOpen(false);
                  setStopMenuOpen(false);
                  setQuickSettingsOpen((prev) => !prev);
                }}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      padding: 6,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: quickSettingsOpen ? colors.surface0 : colors.surface2,
                      opacity: pressed ? 0.72 : 1,
                    }}
                  >
                    <Icon name="Settings" size={13} color={colors.foreground} />
                  </View>
                )}
              </Pressable>
            </NativeTooltip>

            {quickSettingsOpen ? (
              <View
                style={{
                  position: "absolute",
                  top: 32,
                  right: 0,
                  width: compact ? 280 : 320,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface1,
                  shadowColor: "#000000",
                  shadowOpacity: 0.4,
                  shadowRadius: 12,
                  shadowOffset: { width: 0, height: 6 },
                  elevation: 12,
                  overflow: "hidden",
                  zIndex: 45,
                }}
              >
                <BadgeThresholdSelects
                  values={settingsValues}
                  disabled={settings.status !== "ready" || settings.saving}
                  showHints={false}
                  dividerColor={colors.border}
                  onChange={(patch) => {
                    if (settings.status !== "ready") return;
                    void settings.save({ ...settings.values, ...patch }, settings.revision);
                  }}
                />
              </View>
            ) : null}
          </View>
        </View>
      </View>

      {data && data.capabilities.supported && !resolvedDrilledUnit && !detailTarget ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            paddingHorizontal: 14,
            paddingVertical: 6,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
            backgroundColor: colors.surface0,
            zIndex: scopeMenuOpen ? 35 : 5,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, minWidth: 0 }}>
          <View style={{ position: "relative", flexShrink: 1, maxWidth: compact ? 200 : 260 }}>
            <NativeTooltip title={scopeMenuOpen ? undefined : "Filter"}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Filter scope: ${scopeLabel.primary}`}
                onPress={() => {
                  setStopMenuOpen(false);
                  setQuickSettingsOpen(false);
                  setScopeMenuOpen((prev) => {
                    if (!prev && Platform.OS === "web") {
                      const doc = (globalThis as { document?: { activeElement?: unknown } }).document;
                      previousScopeFocusRef.current =
                        (doc?.activeElement as { focus?: () => void; isConnected?: boolean } | null) ??
                        null;
                    }
                    return !prev;
                  });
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
                    {scopeLabel.icon !== "Filter" ? (
                      <Icon
                        name={scopeLabel.icon}
                        size={11}
                        color={isScoped ? colors.foreground : colors.foregroundMuted}
                      />
                    ) : null}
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
            </NativeTooltip>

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
                  backgroundColor: colors.surface2,
                  shadowColor: "#000000",
                  shadowOpacity: 0.5,
                  shadowRadius: 20,
                  shadowOffset: { width: 0, height: 10 },
                  elevation: 16,
                  overflow: "hidden",
                  zIndex: 40,
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                    backgroundColor: colors.surface1,
                  }}
                >
                  <Icon name="Search" size={12} color={colors.foregroundMuted} />
                  <TextInput
                    ref={scopeSearchInputRef}
                    autoFocus
                    value={scopeQuery}
                    onChangeText={setScopeQuery}
                    placeholder="Filter..."
                    placeholderTextColor={colors.foregroundMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="done"
                    onSubmitEditing={() => {
                      const first = filteredScopeOptions[0];
                      if (first) {
                        setScope(first.scope);
                        setScopeMenuOpen(false);
                      }
                    }}
                    onKeyPress={(e) => {
                      if (e.nativeEvent.key === "Escape") {
                        setScopeMenuOpen(false);
                      }
                    }}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      paddingVertical: 2,
                      color: colors.foreground,
                      fontSize: 12,
                    }}
                  />
                  {scopeQuery.length > 0 ? (
                    <NativeTooltip title="Clear search">
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Clear scope search"
                        onPress={() => {
                          setScopeQuery("");
                          scopeSearchInputRef.current?.focus?.();
                        }}
                      >
                        {({ pressed }) => (
                          <View style={{ padding: 2, opacity: pressed ? 0.6 : 0.85 }}>
                            <Icon name="X" size={12} color={colors.foregroundMuted} />
                          </View>
                        )}
                      </Pressable>
                    </NativeTooltip>
                  ) : null}
                </View>

                <ScrollView style={{ maxHeight: 280 }} keyboardShouldPersistTaps="handled">
                  {filteredScopeOptions.length === 0 ? (
                    <View style={{ paddingHorizontal: 12, paddingVertical: 12 }}>
                      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                        No matching scopes.
                      </Text>
                    </View>
                  ) : (
                    filteredScopeOptions.map((option, idx) => {
                      const active = isSameScope(option.scope, scope);
                      const isSearching = scopeQuery.trim().length > 0;
                      return (
                        <HoverMenuRow
                          key={option.key}
                          active={active}
                          hoverColor={colors.surface1}
                          borderTop={idx > 0 && (isSearching || option.indent === 0)}
                          borderColor={colors.border}
                          paddingLeft={isSearching ? 10 : 10 + option.indent * 14}
                          paddingRight={11}
                          paddingVertical={7}
                          onPress={() => {
                            setScope(option.scope);
                            setScopeMenuOpen(false);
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
                            {option.scope.kind !== "all" ? (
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
                            ) : null}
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
                        </HoverMenuRow>
                      );
                    })
                  )}
                </ScrollView>
              </View>
            ) : null}
          </View>

          {isScoped ? (
            <NativeTooltip title="Clear scope filter">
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
            </NativeTooltip>
          ) : null}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: lingeringOnly }}
              accessibilityLabel={
                lingeringOnly ? "Show all processes" : "Show only lingering processes"
              }
              onPress={() => {
                setScopeMenuOpen(false);
                setStopMenuOpen(false);
                setLingeringOnly((prev) => !prev);
              }}
            >
              {({ pressed }) => {
                const lingeringCount = scoped?.lingeringProcessCount ?? 0;
                return (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingVertical: 3,
                      paddingHorizontal: 8,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: lingeringOnly ? colors.statusWarning : colors.border,
                      backgroundColor: lingeringOnly ? colors.surface2 : colors.surface1,
                      opacity: pressed ? 0.75 : 1,
                      flexShrink: 0,
                    }}
                  >
                    <Icon
                      name="Clock"
                      size={11}
                      color={
                        lingeringOnly || lingeringCount > 0
                          ? colors.statusWarning
                          : colors.foregroundMuted
                      }
                    />
                    <Text
                      numberOfLines={1}
                      style={{
                        color: lingeringOnly ? colors.statusWarning : colors.foregroundMuted,
                        fontSize: 11,
                        fontWeight: lingeringOnly ? "600" : "500",
                      }}
                    >
                      {lingeringCount > 0 ? `Lingering only (${lingeringCount})` : "Lingering only"}
                    </Text>
                  </View>
                );
              }}
            </Pressable>
            <NativeTooltip title="Lingering processes are still running after their session was closed or archived.">
              <View
                accessibilityLabel="Lingering processes are still running after their session was closed or archived."
                style={{ padding: 2 }}
              >
                <Icon name="Info" size={12} color={colors.foregroundMuted} />
              </View>
            </NativeTooltip>
          </View>
        </View>
      ) : null}

      <ScrollView
        style={{
          flex: 1,
          ...(Platform.OS === "web" ? ({ scrollbarGutter: "stable" } as Record<string, unknown>) : {}),
        }}
        contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 10, gap: 14 }}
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
        ) : !scoped || (lingeringOnly ? sortedLingering.length === 0 : scoped.totalProcessCount === 0) ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
            {lingeringOnly
              ? isScoped
                ? "No lingering processes in this scope."
                : "No lingering processes are running."
              : isScoped
                ? "No processes are running in this scope."
                : "No session processes are running."}
          </Text>
        ) : detailTarget ? (
          <ProcessDetailsView
            target={detailTarget}
            capabilities={data?.capabilities ?? null}
            stopping={stoppingPids.has(detailTarget.proc.pid)}
            investigating={investigatingKey !== null}
            backLabel={resolvedDrilledUnit ? "Group" : "Back"}
            colors={colors}
            onBack={() => setDetailTarget(null)}
            onInvestigate={handleInvestigate}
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
        ) : resolvedDrilledUnit ? (
          <ProcessUnitDetailView
            unit={resolvedDrilledUnit.unit}
            context={resolvedDrilledUnit.context}
            agentId={resolvedDrilledUnit.agentId}
            sortMode={sortMode}
            stoppingPids={stoppingPids}
            investigatingKey={investigatingKey}
            compact={compact}
            stopVerb={stopVerb}
            colors={colors}
            onBack={() => setDrilledUnit(null)}
            onOpenAgent={(agentId) => void handleOpenAgent(agentId)}
            onSelectDetail={setDetailTarget}
            onInvestigate={handleInvestigate}
            onStop={(req) => void handleStop(req)}
          />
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
                  backgroundColor: "rgba(0, 0, 0, 0.36)",
                  zIndex: 15,
                }}
              />
            ) : null}

            {sortedLingering.length > 0 ? (
              <View
                testID="hogwatcher-residual-section"
                style={{ gap: 8, ...(stopMenuOpen ? { zIndex: 30 } : {}) }}
              >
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
                          backgroundColor: colors.surface2,
                          shadowColor: "#000000",
                          shadowOpacity: 0.5,
                          shadowRadius: 20,
                          shadowOffset: { width: 0, height: 10 },
                          elevation: 16,
                          overflow: "hidden",
                          zIndex: 35,
                        }}
                      >
                        <HoverMenuRow
                          disabled={bulkResidualCount === 0}
                          hoverColor={colors.surface1}
                          paddingVertical={8}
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
                        </HoverMenuRow>

                        <HoverMenuRow
                          disabled={bulkIdleProcesses.length === 0}
                          hoverColor={colors.surface1}
                          borderTop
                          borderColor={colors.border}
                          paddingVertical={8}
                          onPress={() => {
                            setStopMenuOpen(false);
                            setConfirmStopIdleOpen(true);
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
                        </HoverMenuRow>
                      </View>
                    ) : null}
                  </View>
                </View>

                {renderSessionCards(sortedLingering, false)}
              </View>
            ) : null}

            {!lingeringOnly && projectGroups.length > 0 ? (
              <View style={{ gap: 8 }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    paddingHorizontal: 11,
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
                  <MetricColumns
                    time="Time"
                    memory="RAM"
                    cpu="CPU"
                    sortMode={sortMode}
                    header
                    compact={compact}
                    colors={colors}
                  />
                </View>
                {projectGroups.map((group, groupIndex) => (
                  <ProjectGroupCard
                    key={`proj-${group.key}`}
                    group={group}
                    groupIndex={groupIndex}
                    showProjectHeader={projectGroups.length > 1}
                    scope={scope}
                    expandedWorkspaces={expandedWorkspaces}
                    expandedTabs={expandedTabs}
                    sortMode={sortMode}
                    stoppingPids={stoppingPids}
                    investigatingKey={investigatingKey}
                    compact={compact}
                    stopVerb={stopVerb}
                    colors={colors}
                    onSelectProjectScope={handleSelectProjectScope}
                    onToggleWorkspace={handleToggleWorkspace}
                    onToggleTab={handleToggleTab}
                    onDrillUnit={handleDrillUnit}
                    onOpenAgent={(agentId) => void handleOpenAgent(agentId)}
                    onSelectDetail={setDetailTarget}
                    onInvestigate={handleInvestigate}
                    onStop={(req) => void handleStop(req)}
                  />
                ))}
              </View>
            ) : null}

            {!lingeringOnly && sortedUnknown.length > 0 ? (
              <View style={{ gap: 8 }}>
                <View style={{ paddingHorizontal: 12 }}>
                  <Text
                    style={{ color: colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}
                  >
                    Unrecognized sessions ({sortedUnknown.length})
                  </Text>
                </View>
                {renderSessionCards(sortedUnknown, true)}
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>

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
    </TooltipThemeProvider>
  );
}

function WorkspaceHeaderButtonsSync({ client }: { client: PluginClientContext }) {
  const workspaces = useWorkspaces();
  const { data: snapshot } = useProcessSnapshot(false);
  const regsRef = useRef<
    Map<string, { reg: PluginButtonRegistration<string>; label: string | undefined }>
  >(new Map());
  const statsByWsRef = useRef<
    Map<string, { rssKb: number; cpuPercent: number; processCount: number; lingeringCount: number }>
  >(new Map());

  useEffect(() => {
    if (typeof client.addHeaderButton !== "function") return;

    const regs = regsRef.current;
    const activeIds = new Set<string>();
    const byWs = new Map<
      string,
      { rssKb: number; cpuPercent: number; processCount: number; lingeringCount: number }
    >();

    if (snapshot?.capabilities.supported) {
      for (const ws of snapshot.activeWorkspaces) {
        byWs.set(ws.workspaceId, {
          rssKb: ws.rssKb,
          cpuPercent: ws.cpuPercent,
          processCount: ws.processCount,
          lingeringCount: 0,
        });
      }
      for (const session of snapshot.lingeringSessions) {
        if (!session.workspaceId) continue;
        const curr = byWs.get(session.workspaceId) ?? {
          rssKb: 0,
          cpuPercent: 0,
          processCount: 0,
          lingeringCount: 0,
        };
        curr.rssKb += session.rssKb;
        curr.cpuPercent += session.cpuPercent;
        curr.processCount += session.processes.length;
        curr.lingeringCount += session.processes.length;
        byWs.set(session.workspaceId, curr);
      }
    }
    statsByWsRef.current = byWs;

    for (const wsRef of workspaces) {
      const wsId = wsRef.id;
      activeIds.add(wsId);
      const stats = byWs.get(wsId);
      let label: string | undefined;
      if (stats && stats.processCount > 0) {
        const usage = `${formatMemory(stats.rssKb)} / ${formatCpu(stats.cpuPercent)}`;
        label = stats.lingeringCount > 0 ? `${usage} · ${stats.lingeringCount} residual` : usage;
      }

      const existing = regs.get(wsId);
      if (existing) {
        if (existing.label !== label) {
          existing.reg.update({ label });
          existing.label = label;
        }
      } else {
        const reg = client.addHeaderButton({
          id: "process-monitor-header",
          workspaceId: wsId,
          button: {
            title: "Hogwatcher Processes",
            icon: "Activity",
            label,
            behavior: {
              kind: "action",
              onPress: () => {
                const currentStats = statsByWsRef.current.get(wsId);
                requestProcessMonitorModal({
                  scope: { kind: "workspace", workspaceId: wsId },
                  expandWorkspaceId: wsId,
                  ...(currentStats && currentStats.lingeringCount > 0
                    ? { expandLingeringWorkspaceId: wsId }
                    : {}),
                });
              },
            },
          },
        });
        regs.set(wsId, { reg, label });
      }
    }

    for (const [wsId, entry] of regs) {
      if (!activeIds.has(wsId)) {
        entry.reg.remove();
        regs.delete(wsId);
      }
    }
  }, [client, workspaces, snapshot]);

  useEffect(() => {
    const regs = regsRef.current;
    return () => {
      for (const entry of regs.values()) {
        entry.reg.remove();
      }
      regs.clear();
    };
  }, []);

  return null;
}

export function createProcessMonitorFooterItem(client: PluginClientContext) {
  return function ProcessMonitorFooterItem({ theme, layout }: PluginSidebarItemProps) {
    const [open, setOpen] = useState(false);
    const [openOptions, setOpenOptions] = useState<OpenModalOptions | undefined>(undefined);
    const [headerRefreshing, setHeaderRefreshing] = useState(false);
    const { trailingText, hasLingering } = useFooterSnapshotSummary();
    const forceRefresh = useForceRefreshProcessSnapshot();

    const handleHeaderRefresh = useCallback(async () => {
      if (headerRefreshing) return;
      setHeaderRefreshing(true);
      try {
        await forceRefresh();
      } finally {
        setHeaderRefreshing(false);
      }
    }, [forceRefresh, headerRefreshing]);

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
      <TooltipThemeProvider value={colors}>
        <WorkspaceHeaderButtonsSync client={client} />
        <SidebarRow
          icon="Activity"
          label="Processes"
          onPress={() => {
            setOpenOptions(undefined);
            setOpen(true);
          }}
          trailing={
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {trailingText ? (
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
              ) : null}
              <NativeTooltip title="Settings">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Settings"
                  onPress={(e) => {
                    e?.stopPropagation?.();
                    client.openSettings("hogwatcher");
                  }}
                >
                  {({ pressed }) => (
                    <View style={{ padding: 2, opacity: pressed ? 0.55 : 0.8 }}>
                      <Icon name="Settings" size={12} color={colors.foregroundMuted} />
                    </View>
                  )}
                </Pressable>
              </NativeTooltip>
            </View>
          }
        />

        <ForkModal
          title="Hogwatcher Processes"
          subtitle={trailingText || undefined}
          icon={<Icon name="Activity" size={18} color={colors.foreground} />}
          actions={
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Refresh processes"
                disabled={headerRefreshing}
                onPress={() => void handleHeaderRefresh()}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      padding: 6,
                      borderRadius: 6,
                      opacity: headerRefreshing ? 0.4 : pressed ? 0.65 : 0.85,
                    }}
                  >
                    <Icon name="RefreshCw" size={15} color={colors.foregroundMuted} />
                  </View>
                )}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hogwatcher settings"
                onPress={() => {
                  setOpen(false);
                  client.openSettings("hogwatcher");
                }}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      padding: 6,
                      borderRadius: 6,
                      opacity: pressed ? 0.65 : 0.85,
                    }}
                  >
                    <Icon name="Settings" size={15} color={colors.foregroundMuted} />
                  </View>
                )}
              </Pressable>
            </View>
          }
          open={open}
          onOpenChange={setOpen}
        >
          <Modal.Content
            scrollable={false}
            style={{ flex: 1, minHeight: 0, padding: 0 }}
            contentContainerStyle={{
              flex: 1,
              minHeight: 0,
              padding: 0,
              paddingHorizontal: 0,
              paddingVertical: 0,
            }}
          >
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
        </ForkModal>
      </TooltipThemeProvider>
    );
  };
}

export function createProcessMonitorScreen(client: PluginClientContext) {
  return function ProcessMonitorScreen({ theme, layout }: PluginSurfaceProps) {
    return (
      <TooltipThemeProvider value={theme.colors}>
        <SessionProcessesBody
          client={client}
          colors={theme.colors}
          compact={layout.compact}
        />
      </TooltipThemeProvider>
    );
  };
}

export const WorkspaceProcessBadge = memo(function WorkspaceProcessBadge({
  workspaceId,
}: PluginWorkspaceRowBadgeItemProps) {
  const settings = useSettings(hogwatcherSettings);
  const settingsValues =
    settings.status === "ready" ? settings.values : DEFAULT_HOGWATCHER_SETTINGS;
  const badge = useWorkspaceBadgeSummary(workspaceId, {
    showUsage: settingsValues.showWorkspaceMemoryBadge,
    minMemoryMb: settingsValues.workspaceBadgeMinMemoryMb,
    minCpuPercent: settingsValues.workspaceBadgeMinCpuPercent,
  });

  if (badge.kind === "none") return null;

  let badgeConfig: {
    icon: string;
    label: string;
    tone: "warning" | "muted";
    accessibilityLabel: string;
    tooltip: string;
    modalOptions: OpenModalOptions;
  };

  if (badge.kind === "lingering") {
    badgeConfig = {
      icon: "AlertTriangle",
      label: `${badge.count} lingering`,
      tone: "warning",
      accessibilityLabel: `Inspect ${pluralize(badge.count, "lingering process", "lingering processes")}`,
      tooltip: `${pluralize(badge.count, "lingering process", "lingering processes")} still running after session closed. Click to inspect.`,
      modalOptions: {
        scope: { kind: "workspace", workspaceId },
        expandLingeringWorkspaceId: workspaceId,
      },
    };
  } else {
    const usageLabel = [badge.memoryLabel, badge.cpuLabel].filter(Boolean).join(" / ");
    if (!usageLabel) return null;
    const summaryParts: string[] = [];
    if (badge.memoryLabel) summaryParts.push(`${badge.memoryLabel} RAM`);
    if (badge.cpuLabel) summaryParts.push(`${badge.cpuLabel} CPU`);
    badgeConfig = {
      icon: "Activity",
      label: usageLabel,
      tone: "muted",
      accessibilityLabel: `Inspect ${summaryParts.join(", ")} in workspace`,
      tooltip: `${summaryParts.join(", ")} in this workspace. Click to inspect.`,
      modalOptions: {
        scope: { kind: "workspace", workspaceId },
        expandWorkspaceId: workspaceId,
      },
    };
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={badgeConfig.accessibilityLabel}
      onPress={(e) => {
        e?.stopPropagation?.();
        requestProcessMonitorModal(badgeConfig.modalOptions);
      }}
    >
      {({ pressed }) => (
        <View style={{ opacity: pressed ? 0.68 : 1 }}>
          <ForkWorkspaceRowBadge
            icon={badgeConfig.icon}
            label={badgeConfig.label}
            tone={badgeConfig.tone}
            tooltip={badgeConfig.tooltip}
            accessibilityLabel={badgeConfig.accessibilityLabel}
          />
        </View>
      )}
    </Pressable>
  );
});
