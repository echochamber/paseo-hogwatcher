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
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type AgentProcessGroup,
  type InvestigatorOption,
  type ProcessItem,
  type ProcessRef,
  type WorkspaceProcessGroup,
  hogwatcherSettings,
  processInvestigateRpc,
  processInvestigatorOptionsRpc,
  processKillRpc,
} from "../../shared/process-monitor";
import {
  type ProcessScope,
  buildScopeOptions,
  filterSnapshotByScope,
  isSameScope,
} from "../../shared/process-monitor/scope";
import {
  type ProcessUnit,
  collectUniquePorts,
  formatUnitPorts,
  groupProcessUnits,
} from "../../shared/process-monitor/units";
import { MONO_FONT } from "../ui/mono";
import {
  MetricColumns,
  QuietButton,
  QuietIconButton,
  StatBlock,
  type ThemeColors,
  pluralize,
  tabIconName,
} from "./components";
import {
  type InvestigateConfirmTarget,
  InvestigateConfirmModal,
  type ProcessDetailTarget,
  ProcessDetailsModal,
  type ProcessHierarchy,
  StopIdleConfirmModal,
  WhitelistProcessModal,
} from "./modals";
import { requestOpenWhitelistEditor } from "./settings";
import {
  formatCpu,
  formatMemory,
  useFooterSnapshotSummary,
  useForceRefreshProcessSnapshot,
  useProcessSnapshot,
  useWorkspaceBadgeSummary,
} from "./use-snapshot";

type SortMode = "memory" | "cpu";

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

interface ProjectGroup {
  key: string;
  projectName: string | null;
  workspaces: WorkspaceProcessGroup[];
  rssKb: number;
  cpuPercent: number;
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
  const [hoveredProcKey, setHoveredProcKey] = useState<string | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stopMenuOpen, setStopMenuOpen] = useState(false);
  const [residualInfoOpen, setResidualInfoOpen] = useState(false);
  const [confirmStopIdleOpen, setConfirmStopIdleOpen] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<string>("");
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [investigatorOptions, setInvestigatorOptions] = useState<{
    defaultProvider: string;
    options: InvestigatorOption[];
  }>({ defaultProvider: "", options: [] });
  const [loadingOptions, setLoadingOptions] = useState(false);

  const { data, isLoading, error } = useProcessSnapshot(true);
  const settings = useSettings(hogwatcherSettings);
  const forceRefresh = useForceRefreshProcessSnapshot();
  const stopProcesses = useRpc(processKillRpc);
  const investigateProcesses = useRpc(processInvestigateRpc);
  const fetchInvestigatorOptions = useRpc(processInvestigatorOptionsRpc);
  const toast = useToast();

  useEffect(() => {
    setScope(initialOptions?.scope ?? { kind: "all" });
    setScopeMenuOpen(false);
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
    const cmp =
      sortMode === "cpu"
        ? (a: { cpuPercent: number }, b: { cpuPercent: number }) => b.cpuPercent - a.cpuPercent
        : (a: { rssKb: number }, b: { rssKb: number }) => b.rssKb - a.rssKb;
    return [...scoped.lingeringSessions]
      .map((session) => ({ ...session, processes: [...session.processes].sort(cmp) }))
      .sort(cmp);
  }, [scoped, sortMode]);

  const sortedUnknown = useMemo(() => {
    if (!scoped) return [];
    const cmp =
      sortMode === "cpu"
        ? (a: { cpuPercent: number }, b: { cpuPercent: number }) => b.cpuPercent - a.cpuPercent
        : (a: { rssKb: number }, b: { rssKb: number }) => b.rssKb - a.rssKb;
    return [...scoped.unknownSessions]
      .map((session) => ({ ...session, processes: [...session.processes].sort(cmp) }))
      .sort(cmp);
  }, [scoped, sortMode]);

  const projectGroups = useMemo<ProjectGroup[]>(() => {
    if (!scoped) return [];
    const cmp =
      sortMode === "cpu"
        ? (a: { cpuPercent: number }, b: { cpuPercent: number }) => b.cpuPercent - a.cpuPercent
        : (a: { rssKb: number }, b: { rssKb: number }) => b.rssKb - a.rssKb;

    const sortedWorkspaces = [...scoped.activeWorkspaces]
      .map((ws) => ({
        ...ws,
        tabs: [...ws.tabs]
          .map((tab) => ({ ...tab, processes: [...tab.processes].sort(cmp) }))
          .sort(cmp),
      }))
      .sort(cmp);

    const byProject = new Map<string, ProjectGroup>();
    for (const ws of sortedWorkspaces) {
      const key = ws.projectName ?? `__standalone__:${ws.workspaceId}`;
      let group = byProject.get(key);
      if (!group) {
        group = {
          key,
          projectName: ws.projectName,
          workspaces: [],
          rssKb: 0,
          cpuPercent: 0,
        };
        byProject.set(key, group);
      }
      group.workspaces.push(ws);
      group.rssKb += ws.rssKb;
      group.cpuPercent += ws.cpuPercent;
    }

    return [...byProject.values()].sort(cmp);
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
    setRefreshing(true);
    try {
      await forceRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not refresh processes.");
    } finally {
      setRefreshing(false);
    }
  }

  async function handleStop(params: {
    scope: "pids" | "residual" | "idle";
    targets?: ProcessRef[];
    label: string;
  }) {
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
  }

  async function handleOpenAgent(agentId: string) {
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
  }

  function openInvestigateConfirm(target: InvestigateConfirmTarget) {
    setConfirmTarget(target);
    setModelPickerOpen(false);
    setSelectedProvider(investigatorOptions.defaultProvider);
    setLoadingOptions(true);
    void fetchInvestigatorOptions({})
      .then((res) => {
        setInvestigatorOptions(res);
        setSelectedProvider(res.defaultProvider);
      })
      .catch(() => {})
      .finally(() => {
        setLoadingOptions(false);
      });
  }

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

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    };
  }, []);

  function scheduleCommandHover(procKey: string) {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      setHoveredProcKey(procKey);
    }, 150);
  }

  function clearCommandHover(procKey?: string) {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoveredProcKey((prev) => (!procKey || prev === procKey ? null : prev));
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
      const existingLines = settings.values.allowStalePatterns
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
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

  function renderProcessRow(proc: ProcessItem, context: ProcessHierarchy) {
    const rowKey = `${proc.pid}:${proc.startedAtMs}`;
    const busy = stoppingPids.has(proc.pid);
    const investigateKey = `pid:${proc.pid}`;
    const investigating = investigatingKey === investigateKey;
    const isZombie = proc.stateFlag === "zombie";
    const fullCommand = proc.fullCommand || proc.command;
    const hasHoverTooltip = fullCommand !== proc.command || proc.command.length > 26;
    const isHovered = hasHoverTooltip && hoveredProcKey === rowKey;
    const portLabel =
      context.isLingering && !proc.isDirectAgentRoot && proc.listeningPorts.length > 0
        ? formatUnitPorts(proc.listeningPorts)
        : "";

    return (
      <View
        key={rowKey}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          paddingVertical: 5,
          zIndex: isHovered ? 50 : 1,
        }}
      >
        <View style={{ position: "relative", flex: 1, minWidth: 0 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View details for ${proc.command}`}
            onHoverIn={hasHoverTooltip ? () => scheduleCommandHover(rowKey) : undefined}
            onHoverOut={hasHoverTooltip ? () => clearCommandHover(rowKey) : undefined}
            onPress={() => {
              clearCommandHover();
              setDetailTarget({ proc, ...context });
            }}
            style={{ flex: 1, minWidth: 0, gap: 2 }}
          >
            {({ pressed }) => (
              <View style={{ opacity: pressed ? 0.72 : 1, gap: 2 }}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.foreground,
                    fontSize: 12,
                    fontFamily: MONO_FONT,
                  }}
                >
                  {proc.command}
                </Text>
                {proc.stale && proc.staleLabel ? (
                  <Text numberOfLines={1} style={{ color: colors.statusWarning, fontSize: 11 }}>
                    {proc.staleLabel}
                  </Text>
                ) : portLabel ? (
                  <Text
                    numberOfLines={1}
                    style={{ color: colors.foregroundMuted, fontSize: 11, fontFamily: MONO_FONT }}
                  >
                    {portLabel}
                  </Text>
                ) : null}
              </View>
            )}
          </Pressable>

          {isHovered ? (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                bottom: "100%",
                left: 0,
                marginBottom: 4,
                minWidth: 220,
                maxWidth: 440,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 7,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface1,
                zIndex: 60,
              }}
            >
              <Text
                style={{
                  color: colors.foreground,
                  fontSize: 11,
                  fontFamily: MONO_FONT,
                }}
              >
                {fullCommand}
              </Text>
            </View>
          ) : null}
        </View>

        <MetricColumns
          memory={formatMemory(proc.rssKb)}
          cpu={formatCpu(proc.cpuPercent)}
          compact={compact}
          colors={colors}
          secondaryAction={
            <QuietIconButton
              icon="Search"
              label={`Investigate ${proc.command} with agent`}
              disabled={investigatingKey !== null}
              colors={colors}
              onPress={() =>
                openInvestigateConfirm({
                  key: investigateKey,
                  targets: [{ pid: proc.pid, startedAtMs: proc.startedAtMs }],
                  workspaceId: context.workspaceId,
                  sessionTitle: context.sessionTitle,
                  targetLabel: proc.command,
                })
              }
            />
          }
          action={
            !isZombie ? (
              <QuietButton
                label={investigating ? "..." : stopVerb}
                tone={context.isLingering ? "danger" : "default"}
                disabled={busy || investigating}
                colors={colors}
                onPress={() =>
                  void handleStop({
                    scope: "pids",
                    targets: [{ pid: proc.pid, startedAtMs: proc.startedAtMs }],
                    label: proc.command,
                  })
                }
              />
            ) : undefined
          }
        />
      </View>
    );
  }

  function renderProcessUnit(unit: ProcessUnit, context: ProcessHierarchy) {
    if (unit.processes.length <= 1) {
      return renderProcessRow(unit.root, context);
    }

    const isExpanded = expandedUnits[unit.key] ?? false;
    const anyBusy = unit.stopTargets.some((t) => stoppingPids.has(t.pid));
    const investigateKey = `unit:${unit.key}`;
    const investigating = investigatingKey === investigateKey;
    const portsText = !unit.root.isDirectAgentRoot ? formatUnitPorts(unit.listeningPorts) : "";
    const metaParts = [`${unit.processes.length} procs`];
    if (portsText) metaParts.push(portsText);
    const metaLine = metaParts.join(" · ");

    return (
      <View key={`unit-${unit.key}`} style={{ gap: 2 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            paddingVertical: 5,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${isExpanded ? "Collapse" : "Expand"} ${unit.root.command} (${unit.processes.length} processes)`}
            onPress={() =>
              setExpandedUnits((prev) => ({ ...prev, [unit.key]: !isExpanded }))
            }
            style={{
              flex: 1,
              minWidth: 0,
              flexDirection: "row",
              alignItems: "flex-start",
              gap: 6,
            }}
          >
            {({ pressed }) => (
              <>
                <View style={{ paddingTop: 2 }}>
                  <Icon
                    name={isExpanded ? "ChevronDown" : "ChevronRight"}
                    size={12}
                    color={colors.foregroundMuted}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0, opacity: pressed ? 0.72 : 1, gap: 2 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: colors.foreground,
                      fontSize: 12,
                      fontFamily: MONO_FONT,
                    }}
                  >
                    {unit.root.command}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: unit.stale ? colors.statusWarning : colors.foregroundMuted,
                      fontSize: 11,
                      fontFamily: unit.stale ? undefined : MONO_FONT,
                    }}
                  >
                    {unit.stale && unit.staleLabel ? `${unit.processes.length} procs · ${unit.staleLabel}` : metaLine}
                  </Text>
                </View>
              </>
            )}
          </Pressable>

          <MetricColumns
            memory={formatMemory(unit.rssKb)}
            cpu={formatCpu(unit.cpuPercent)}
            compact={compact}
            colors={colors}
            secondaryAction={
              <QuietIconButton
                icon="Search"
                label={`Investigate ${unit.root.command} (${unit.processes.length} processes) with agent`}
                disabled={investigatingKey !== null}
                colors={colors}
                onPress={() =>
                  openInvestigateConfirm({
                    key: investigateKey,
                    targets: unit.stopTargets,
                    workspaceId: context.workspaceId,
                    sessionTitle: context.sessionTitle,
                    targetLabel: `${unit.root.command} (${pluralize(unit.processes.length, "process", "processes")})`,
                  })
                }
              />
            }
            action={
              !unit.allZombie ? (
                <QuietButton
                  label={investigating ? "..." : stopVerb}
                  tone={context.isLingering ? "danger" : "default"}
                  disabled={anyBusy || investigating}
                  colors={colors}
                  onPress={() =>
                    void handleStop({
                      scope: "pids",
                      targets: unit.stopTargets,
                      label: unit.root.command,
                    })
                  }
                />
              ) : undefined
            }
          />
        </View>

        {isExpanded ? (
          <View
            style={{
              marginLeft: 12,
              paddingLeft: 10,
              borderLeftWidth: 1,
              borderLeftColor: colors.border,
            }}
          >
            {unit.processes.map((proc) => renderProcessRow(proc, context))}
          </View>
        ) : null}
      </View>
    );
  }

  function renderSessionCard(session: AgentProcessGroup, isUnknown: boolean) {
    const refs: ProcessRef[] = session.processes.map((p) => ({
      pid: p.pid,
      startedAtMs: p.startedAtMs,
    }));
    const anyBusy = refs.some((r) => stoppingPids.has(r.pid));
    const defaultExpanded =
      (scope.kind === "session" && (session.id === scope.sessionId || session.agentId === scope.sessionId)) ||
      (scope.kind === "workspace" && session.workspaceId === scope.workspaceId);
    const isExpanded = expandedLingering[session.id] ?? defaultExpanded;

    const containsHover =
      hoveredProcKey !== null &&
      session.processes.some((p) => `${p.pid}:${p.startedAtMs}` === hoveredProcKey);

    const sessionUnits = groupProcessUnits(session.processes, sortMode);
    const sessionPorts = !isUnknown
      ? formatUnitPorts(
          collectUniquePorts(
            session.processes.flatMap((p) => (p.isDirectAgentRoot ? [] : p.listeningPorts)),
          ),
        )
      : "";

    return (
      <View
        key={`session-${session.id}`}
        style={{
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          borderLeftWidth: isUnknown ? 1 : 3,
          borderLeftColor: isUnknown ? colors.border : colors.statusWarning,
          backgroundColor: colors.surface1,
          paddingVertical: 10,
          paddingHorizontal: 12,
          gap: 8,
          zIndex: containsHover ? 30 : 1,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              setExpandedLingering((prev) => ({ ...prev, [session.id]: !isExpanded }))
            }
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}
          >
            <Icon
              name={isExpanded ? "ChevronDown" : "ChevronRight"}
              size={14}
              color={colors.foregroundMuted}
            />
            <Icon name={tabIconName(session.kind)} size={14} color={colors.foregroundMuted} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text
                numberOfLines={1}
                style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}
              >
                {session.title}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  color: isUnknown ? colors.foregroundMuted : colors.statusWarning,
                  fontSize: 11,
                }}
              >
                {pluralize(session.processes.length, "process", "processes")}
                {sessionPorts ? ` · ${sessionPorts}` : ""}
              </Text>
            </View>
          </Pressable>

          <MetricColumns
            memory={formatMemory(session.rssKb)}
            cpu={formatCpu(session.cpuPercent)}
            compact={compact}
            colors={colors}
            secondaryAction={
              <QuietIconButton
                icon="Search"
                label={`Investigate ${session.title} with agent`}
                disabled={investigatingKey !== null}
                colors={colors}
                onPress={() =>
                  openInvestigateConfirm({
                    key: `session:${session.id}`,
                    targets: refs,
                    workspaceId: session.workspaceId,
                    sessionTitle: session.title,
                    targetLabel: `${session.title} (${pluralize(session.processes.length, "process", "processes")})`,
                  })
                }
              />
            }
            action={
              !isUnknown ? (
                <QuietButton
                  label={stopVerb}
                  tone="danger"
                  disabled={anyBusy}
                  colors={colors}
                  onPress={() =>
                    void handleStop({ scope: "pids", targets: refs, label: session.title })
                  }
                />
              ) : undefined
            }
          />
        </View>

        {isExpanded ? (
          <View
            style={{
              borderTopWidth: 1,
              borderTopColor: colors.border,
              paddingTop: 6,
              paddingLeft: 22,
            }}
          >
            {sessionUnits.map((unit) =>
              renderProcessUnit(unit, {
                projectName: null,
                workspaceName: null,
                workspaceId: session.workspaceId,
                sessionTitle: session.title,
                sessionKind: session.kind,
                isLingering: !isUnknown,
                isUnknown,
              }),
            )}
          </View>
        ) : null}
      </View>
    );
  }

  function renderExpandableTab(
    tab: AgentProcessGroup,
    ws: WorkspaceProcessGroup,
    options?: { asWorkspaceRow?: boolean; hasTopDivider?: boolean },
  ) {
    const defaultExpanded =
      scope.kind === "session" ||
      (scope.kind === "workspace" && Boolean(options?.asWorkspaceRow));
    const isExpanded = expandedTabs[tab.id] ?? defaultExpanded;
    const isWorkspaceRow = options?.asWorkspaceRow ?? false;
    const title = isWorkspaceRow ? ws.workspaceName : tab.title;

    const containsHover =
      hoveredProcKey !== null &&
      tab.processes.some((p) => `${p.pid}:${p.startedAtMs}` === hoveredProcKey);

    return (
      <View
        key={isWorkspaceRow ? `ws-${ws.workspaceId}` : `tab-${tab.id}`}
        style={{
          ...(options?.hasTopDivider
            ? { borderTopWidth: 1, borderTopColor: colors.border, marginTop: 6, paddingTop: 10 }
            : isWorkspaceRow
              ? {}
              : { paddingVertical: 6 }),
          gap: 6,
          zIndex: containsHover ? 30 : 1,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => setExpandedTabs((prev) => ({ ...prev, [tab.id]: !isExpanded }))}
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 7 }}
          >
            <Icon
              name={isExpanded ? "ChevronDown" : "ChevronRight"}
              size={isWorkspaceRow ? 14 : 13}
              color={colors.foregroundMuted}
            />
            <Icon
              name={tabIconName(tab.kind)}
              size={isWorkspaceRow ? 14 : 13}
              color={colors.foregroundMuted}
            />
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.foreground,
                  fontSize: 13,
                  fontWeight: isWorkspaceRow ? "600" : "500",
                }}
              >
                {title}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  color: tab.staleCount > 0 ? colors.statusWarning : colors.foregroundMuted,
                  fontSize: 11,
                }}
              >
                {pluralize(tab.processes.length, "process", "processes")}
                {tab.staleCount > 0 ? `, ${tab.staleCount} idle` : ""}
              </Text>
            </View>
          </Pressable>

          <MetricColumns
            memory={formatMemory(tab.rssKb)}
            cpu={formatCpu(tab.cpuPercent)}
            compact={compact}
            colors={colors}
            action={
              tab.agentId ? (
                <QuietButton
                  label="Open"
                  colors={colors}
                  onPress={() => void handleOpenAgent(tab.agentId!)}
                />
              ) : undefined
            }
          />
        </View>

        {isExpanded ? (
          <View
            style={{
              marginLeft: 20,
              paddingLeft: 10,
              borderLeftWidth: 1.5,
              borderLeftColor: colors.border,
            }}
          >
            {groupProcessUnits(tab.processes, sortMode).map((unit) =>
              renderProcessUnit(unit, {
                projectName: ws.projectName,
                workspaceName: ws.workspaceName,
                workspaceId: tab.workspaceId,
                sessionTitle: tab.title,
                sessionKind: tab.kind,
                isLingering: false,
              }),
            )}
          </View>
        ) : null}
      </View>
    );
  }

  function renderWorkspaceRow(
    ws: WorkspaceProcessGroup,
    isFirstWorkspace: boolean,
    hasTopDivider: boolean,
  ) {
    if (ws.tabs.length === 1) {
      return renderExpandableTab(ws.tabs[0]!, ws, { asWorkspaceRow: true, hasTopDivider });
    }

    const isExpanded =
      expandedWorkspaces[ws.workspaceId] ??
      (isFirstWorkspace || scope.kind === "workspace" || scope.kind === "session");
    return (
      <View
        key={`ws-${ws.workspaceId}`}
        style={{
          ...(hasTopDivider
            ? { borderTopWidth: 1, borderTopColor: colors.border, marginTop: 6, paddingTop: 10 }
            : {}),
          gap: 4,
        }}
      >
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            setExpandedWorkspaces((prev) => ({ ...prev, [ws.workspaceId]: !isExpanded }))
          }
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 7 }}>
            <Icon
              name={isExpanded ? "ChevronDown" : "ChevronRight"}
              size={14}
              color={colors.foregroundMuted}
            />
            <Icon name="Layers" size={14} color={colors.foregroundMuted} />
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <Text
                numberOfLines={1}
                style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}
              >
                {ws.workspaceName}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  color: ws.staleCount > 0 ? colors.statusWarning : colors.foregroundMuted,
                  fontSize: 11,
                }}
              >
                {pluralize(ws.tabs.length, "tab", "tabs")}
                {ws.staleCount > 0 ? `, ${ws.staleCount} idle` : ""}
              </Text>
            </View>
          </View>

          <MetricColumns
            memory={formatMemory(ws.rssKb)}
            cpu={formatCpu(ws.cpuPercent)}
            compact={compact}
            colors={colors}
          />
        </Pressable>

        {isExpanded && ws.tabs.length > 0 ? (
          <View
            style={{
              marginLeft: 20,
              paddingLeft: 10,
              borderLeftWidth: 1.5,
              borderLeftColor: colors.border,
            }}
          >
            {ws.tabs.map((tab) => renderExpandableTab(tab, ws))}
          </View>
        ) : null}
      </View>
    );
  }

  function renderProjectGroup(group: ProjectGroup, groupIndex: number) {
    const hasProjectTab = Boolean(group.projectName);
    const canFilterProject =
      Boolean(group.projectName) &&
      !(scope.kind === "project" && scope.projectName === group.projectName);
    const containsHover =
      hoveredProcKey !== null &&
      group.workspaces.some((ws) =>
        ws.tabs.some((tab) =>
          tab.processes.some((p) => `${p.pid}:${p.startedAtMs}` === hoveredProcKey),
        ),
      );
    return (
      <View key={`proj-${group.key}`} style={{ zIndex: containsHover ? 30 : 1 }}>
        {hasProjectTab ? (
          <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Filter to project ${group.projectName}`}
              disabled={!canFilterProject}
              onPress={() => {
                if (group.projectName) {
                  setScope({ kind: "project", projectName: group.projectName });
                  setScopeMenuOpen(false);
                }
              }}
            >
              {({ pressed }) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    backgroundColor: colors.surface1,
                    borderTopWidth: 1,
                    borderLeftWidth: 1,
                    borderRightWidth: 1,
                    borderColor: colors.border,
                    borderTopLeftRadius: 7,
                    borderTopRightRadius: 7,
                    paddingHorizontal: 10,
                    paddingTop: 4,
                    paddingBottom: 4,
                    marginBottom: -1,
                    zIndex: 1,
                    opacity: pressed && canFilterProject ? 0.72 : 1,
                  }}
                >
                  <Icon name="FolderGit2" size={12} color={colors.foregroundMuted} />
                  <Text
                    numberOfLines={1}
                    style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}
                  >
                    {group.projectName}
                  </Text>
                </View>
              )}
            </Pressable>
          </View>
        ) : null}

        <View
          style={{
            borderWidth: 1,
            borderColor: colors.border,
            borderTopLeftRadius: hasProjectTab ? 0 : 8,
            borderTopRightRadius: 8,
            borderBottomLeftRadius: 8,
            borderBottomRightRadius: 8,
            backgroundColor: colors.surface1,
            paddingHorizontal: 12,
            paddingVertical: 10,
          }}
        >
          {group.workspaces.map((ws, wsIndex) =>
            renderWorkspaceRow(ws, groupIndex === 0 && wsIndex === 0, wsIndex > 0),
          )}
        </View>
      </View>
    );
  }

  const totalActiveWorkspaces = scoped?.activeWorkspaces.length ?? 0;
  const isScoped = scope.kind !== "all";
  const scopeLabel = scoped?.label ?? {
    icon: "Filter" as const,
    primary: "All",
    secondary: null,
  };

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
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
              onPress={() => setConfirmStopIdleOpen(true)}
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
                  onPress={() => setSortMode(mode)}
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
          <View style={{ position: "relative", flexShrink: 1, maxWidth: 260 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Filter scope: ${scopeLabel.primary}`}
              onPress={() => setScopeMenuOpen((prev) => !prev)}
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
                  width: 340,
                  maxWidth: 380,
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
          <View style={{ gap: 18 }}>
            {sortedLingering.length > 0 ? (
              <View style={{ gap: 8, zIndex: 10 }}>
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
                      <View style={{ position: "relative" }}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Processes that outlive their agents"
                          onHoverIn={() => setResidualInfoOpen(true)}
                          onHoverOut={() => setResidualInfoOpen(false)}
                          onPress={() => setResidualInfoOpen((prev) => !prev)}
                          style={{ padding: 2 }}
                        >
                          <Icon name="Info" size={12} color={colors.foregroundMuted} />
                        </Pressable>
                        {residualInfoOpen ? (
                          <View
                            pointerEvents="none"
                            style={{
                              position: "absolute",
                              top: 20,
                              left: 0,
                              minWidth: 215,
                              paddingHorizontal: 9,
                              paddingVertical: 6,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: colors.border,
                              backgroundColor: colors.surface1,
                              zIndex: 40,
                            }}
                          >
                            <Text
                              numberOfLines={1}
                              style={{ color: colors.foregroundMuted, fontSize: 11 }}
                            >
                              Processes that outlive their agents
                            </Text>
                          </View>
                        ) : null}
                      </View>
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
                      onPress={() => setStopMenuOpen((prev) => !prev)}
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
                          zIndex: 30,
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
                {sortedLingering.map((s) => renderSessionCard(s, false))}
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
                {projectGroups.map(renderProjectGroup)}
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
                {sortedUnknown.map((s) => renderSessionCard(s, true))}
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
        loadingOptions={loadingOptions}
        investigating={investigatingKey !== null}
        investigatorOptions={investigatorOptions}
        colors={colors}
        onSelectProvider={(val) => {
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
    settings.status === "ready" ? settings.values.showWorkspaceMemoryBadge : true;
  const minMemoryMb =
    settings.status === "ready" ? settings.values.workspaceBadgeMinMemoryMb : 50;
  const minCpuPercent =
    settings.status === "ready" ? settings.values.workspaceBadgeMinCpuPercent : 10;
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
