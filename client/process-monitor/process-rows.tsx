import { Icon } from "@getpaseo/plugin/client/ui";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { formatCpu, formatMemory } from "../../shared/format";
import type {
  AgentProcessGroup,
  ProcessItem,
  ProcessRef,
  WorkspaceProcessGroup,
} from "../../shared/process-monitor";
import type { ProcessScope, ProjectWorkspaceGroup } from "../../shared/process-monitor/scope";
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
  type ThemeColors,
  pluralize,
  tabIconName,
} from "./components";
import type {
  InvestigateConfirmTarget,
  ProcessDetailTarget,
  ProcessHierarchy,
} from "./modals";

export type SortMode = "memory" | "cpu";

export interface StopRequest {
  scope: "pids" | "residual" | "idle";
  targets?: ProcessRef[];
  label: string;
}

export const ProcessRow = memo(function ProcessRow({
  proc,
  context,
  unitPorts,
  busy,
  investigatingThis,
  investigateDisabled,
  compact,
  stopVerb,
  colors,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  proc: ProcessItem;
  context: ProcessHierarchy;
  unitPorts?: readonly string[];
  busy: boolean;
  investigatingThis: boolean;
  investigateDisabled: boolean;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const isZombie = proc.stateFlag === "zombie";
  const fullCommand = proc.fullCommand || proc.command;
  const hasHoverTooltip = fullCommand !== proc.command || proc.command.length > 26;
  const isHovered = hasHoverTooltip && hovered;
  const portLabel =
    context.isLingering && !proc.isDirectAgentRoot && proc.listeningPorts.length > 0
      ? formatUnitPorts(proc.listeningPorts)
      : "";

  function scheduleHover() {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      setHovered(true);
    }, 150);
  }

  function clearHover() {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHovered(false);
  }

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        paddingVertical: 5,
        ...(isHovered ? { zIndex: 60 } : {}),
      }}
    >
      <View style={{ position: "relative", flex: 1, minWidth: 0 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View details for ${proc.command}`}
          onHoverIn={hasHoverTooltip ? scheduleHover : undefined}
          onHoverOut={hasHoverTooltip ? clearHover : undefined}
          onPress={() => {
            clearHover();
            onSelectDetail({
              proc,
              ...context,
              ...(unitPorts && unitPorts.length > 0 ? { unitPorts } : {}),
            });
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
            disabled={investigateDisabled}
            colors={colors}
            onPress={() =>
              onInvestigate({
                key: `pid:${proc.pid}`,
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
              label={busy ? "..." : stopVerb}
              tone={context.isLingering ? "danger" : "default"}
              disabled={busy || investigatingThis}
              colors={colors}
              onPress={() =>
                onStop({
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
});

export const ProcessUnitRow = memo(function ProcessUnitRow({
  unit,
  context,
  expanded,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onToggleExpand,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  unit: ProcessUnit;
  context: ProcessHierarchy;
  expanded: boolean;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onToggleExpand: (unitKey: string) => void;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  if (unit.processes.length <= 1) {
    const proc = unit.root;
    const investigateKey = `pid:${proc.pid}`;
    return (
      <ProcessRow
        proc={proc}
        context={context}
        unitPorts={unit.listeningPorts}
        busy={stoppingPids.has(proc.pid)}
        investigatingThis={investigatingKey === investigateKey}
        investigateDisabled={investigatingKey !== null}
        compact={compact}
        stopVerb={stopVerb}
        colors={colors}
        onSelectDetail={onSelectDetail}
        onInvestigate={onInvestigate}
        onStop={onStop}
      />
    );
  }

  const anyBusy = unit.stopTargets.some((t) => stoppingPids.has(t.pid));
  const unitInvestigateKey = `unit:${unit.key}`;
  const investigatingUnit = investigatingKey === unitInvestigateKey;
  const portsText = !unit.root.isDirectAgentRoot ? formatUnitPorts(unit.listeningPorts) : "";
  const metaParts = [`${unit.processes.length} procs`];
  if (portsText) metaParts.push(portsText);
  const metaLine = metaParts.join(" · ");
  const investigateTargets = unit.processes.map((p) => ({
    pid: p.pid,
    startedAtMs: p.startedAtMs,
  }));

  return (
    <View style={{ gap: 2 }}>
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
          accessibilityLabel={`${expanded ? "Collapse" : "Expand"} ${unit.root.command} (${unit.processes.length} processes)`}
          onPress={() => onToggleExpand(unit.key)}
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
                  name={expanded ? "ChevronDown" : "ChevronRight"}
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
                  {unit.stale && unit.staleLabel
                    ? `${unit.processes.length} procs · ${unit.staleLabel}`
                    : metaLine}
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
                onInvestigate({
                  key: unitInvestigateKey,
                  targets: investigateTargets,
                  workspaceId: context.workspaceId,
                  sessionTitle: context.sessionTitle,
                  targetLabel: `${unit.root.command} (${pluralize(unit.processes.length, "process", "processes")})`,
                })
              }
            />
          }
          action={
            !unit.allZombie && unit.stopTargets.length > 0 ? (
              <QuietButton
                label={anyBusy ? "..." : stopVerb}
                tone={context.isLingering ? "danger" : "default"}
                disabled={anyBusy || investigatingUnit}
                colors={colors}
                onPress={() =>
                  onStop({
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

      {expanded ? (
        <View
          style={{
            marginLeft: 12,
            paddingLeft: 10,
            borderLeftWidth: 1,
            borderLeftColor: colors.border,
          }}
        >
          {unit.processes.map((proc) => {
            const procInvestigateKey = `pid:${proc.pid}`;
            return (
              <ProcessRow
                key={`${proc.pid}:${proc.startedAtMs}`}
                proc={proc}
                context={context}
                unitPorts={unit.listeningPorts}
                busy={stoppingPids.has(proc.pid)}
                investigatingThis={investigatingKey === procInvestigateKey}
                investigateDisabled={investigatingKey !== null}
                compact={compact}
                stopVerb={stopVerb}
                colors={colors}
                onSelectDetail={onSelectDetail}
                onInvestigate={onInvestigate}
                onStop={onStop}
              />
            );
          })}
        </View>
      ) : null}
    </View>
  );
});

export const SessionCard = memo(function SessionCard({
  session,
  isUnknown,
  sortMode,
  isExpanded,
  expandedUnits,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onToggleExpand,
  onToggleUnit,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  session: AgentProcessGroup;
  isUnknown: boolean;
  sortMode: SortMode;
  isExpanded: boolean;
  expandedUnits: Readonly<Record<string, boolean>>;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onToggleExpand: (sessionId: string) => void;
  onToggleUnit: (unitKey: string) => void;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  const investigateRefs = useMemo<ProcessRef[]>(
    () => session.processes.map((p) => ({ pid: p.pid, startedAtMs: p.startedAtMs })),
    [session.processes],
  );
  const stopRefs = useMemo<ProcessRef[]>(
    () =>
      session.processes
        .filter((p) => p.stateFlag !== "zombie")
        .map((p) => ({ pid: p.pid, startedAtMs: p.startedAtMs })),
    [session.processes],
  );
  const anyBusy = stopRefs.some((r) => stoppingPids.has(r.pid));
  const sessionUnits = useMemo(
    () => groupProcessUnits(session.processes, sortMode),
    [session.processes, sortMode],
  );
  const sessionPorts = useMemo(
    () =>
      !isUnknown
        ? formatUnitPorts(
            collectUniquePorts(
              session.processes.flatMap((p) => (p.isDirectAgentRoot ? [] : p.listeningPorts)),
            ),
          )
        : "",
    [isUnknown, session.processes],
  );

  const context: ProcessHierarchy = {
    projectName: null,
    workspaceName: null,
    workspaceId: session.workspaceId,
    sessionTitle: session.title,
    sessionKind: session.kind,
    isLingering: !isUnknown,
    isUnknown,
  };

  return (
    <View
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
          onPress={() => onToggleExpand(session.id)}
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
                onInvestigate({
                  key: `session:${session.id}`,
                  targets: investigateRefs,
                  workspaceId: session.workspaceId,
                  sessionTitle: session.title,
                  targetLabel: `${session.title} (${pluralize(session.processes.length, "process", "processes")})`,
                })
              }
            />
          }
          action={
            !isUnknown && stopRefs.length > 0 ? (
              <QuietButton
                label={anyBusy ? "..." : stopVerb}
                tone="danger"
                disabled={anyBusy}
                colors={colors}
                onPress={() =>
                  onStop({ scope: "pids", targets: stopRefs, label: session.title })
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
          {sessionUnits.map((unit) => (
            <ProcessUnitRow
              key={`unit-${unit.key}`}
              unit={unit}
              context={context}
              expanded={expandedUnits[unit.key] ?? false}
              stoppingPids={stoppingPids}
              investigatingKey={investigatingKey}
              compact={compact}
              stopVerb={stopVerb}
              colors={colors}
              onToggleExpand={onToggleUnit}
              onSelectDetail={onSelectDetail}
              onInvestigate={onInvestigate}
              onStop={onStop}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
});

const ExpandableTabRow = memo(function ExpandableTabRow({
  tab,
  ws,
  asWorkspaceRow = false,
  hasTopDivider = false,
  scopeKind,
  expandedTabs,
  expandedUnits,
  sortMode,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onToggleTab,
  onToggleUnit,
  onOpenAgent,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  tab: AgentProcessGroup;
  ws: WorkspaceProcessGroup;
  asWorkspaceRow?: boolean;
  hasTopDivider?: boolean;
  scopeKind: ProcessScope["kind"];
  expandedTabs: Readonly<Record<string, boolean>>;
  expandedUnits: Readonly<Record<string, boolean>>;
  sortMode: SortMode;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onToggleTab: (tabId: string, currentExpanded: boolean) => void;
  onToggleUnit: (unitKey: string) => void;
  onOpenAgent: (agentId: string) => void;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  const defaultExpanded =
    scopeKind === "session" || (scopeKind === "workspace" && asWorkspaceRow);
  const isExpanded = expandedTabs[tab.id] ?? defaultExpanded;
  const title = asWorkspaceRow ? ws.workspaceName : tab.title;

  const units = useMemo(
    () => (isExpanded ? groupProcessUnits(tab.processes, sortMode) : []),
    [isExpanded, tab.processes, sortMode],
  );

  const context: ProcessHierarchy = {
    projectName: ws.projectName,
    workspaceName: ws.workspaceName,
    workspaceId: tab.workspaceId,
    sessionTitle: tab.title,
    sessionKind: tab.kind,
    isLingering: false,
  };

  return (
    <View
      style={{
        ...(hasTopDivider
          ? { borderTopWidth: 1, borderTopColor: colors.border, marginTop: 6, paddingTop: 10 }
          : asWorkspaceRow
            ? {}
            : { paddingVertical: 6 }),
        gap: 6,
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
          onPress={() => onToggleTab(tab.id, isExpanded)}
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 7 }}
        >
          <Icon
            name={isExpanded ? "ChevronDown" : "ChevronRight"}
            size={asWorkspaceRow ? 14 : 13}
            color={colors.foregroundMuted}
          />
          <Icon
            name={tabIconName(tab.kind)}
            size={asWorkspaceRow ? 14 : 13}
            color={colors.foregroundMuted}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Text
              numberOfLines={1}
              style={{
                color: colors.foreground,
                fontSize: 13,
                fontWeight: asWorkspaceRow ? "600" : "500",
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
                onPress={() => onOpenAgent(tab.agentId!)}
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
          {units.map((unit) => (
            <ProcessUnitRow
              key={`unit-${unit.key}`}
              unit={unit}
              context={context}
              expanded={expandedUnits[unit.key] ?? false}
              stoppingPids={stoppingPids}
              investigatingKey={investigatingKey}
              compact={compact}
              stopVerb={stopVerb}
              colors={colors}
              onToggleExpand={onToggleUnit}
              onSelectDetail={onSelectDetail}
              onInvestigate={onInvestigate}
              onStop={onStop}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
});

const WorkspaceRow = memo(function WorkspaceRow({
  ws,
  isFirstWorkspace,
  hasTopDivider,
  scopeKind,
  expandedWorkspaces,
  expandedTabs,
  expandedUnits,
  sortMode,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onToggleWorkspace,
  onToggleTab,
  onToggleUnit,
  onOpenAgent,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  ws: WorkspaceProcessGroup;
  isFirstWorkspace: boolean;
  hasTopDivider: boolean;
  scopeKind: ProcessScope["kind"];
  expandedWorkspaces: Readonly<Record<string, boolean>>;
  expandedTabs: Readonly<Record<string, boolean>>;
  expandedUnits: Readonly<Record<string, boolean>>;
  sortMode: SortMode;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onToggleWorkspace: (workspaceId: string, currentExpanded: boolean) => void;
  onToggleTab: (tabId: string, currentExpanded: boolean) => void;
  onToggleUnit: (unitKey: string) => void;
  onOpenAgent: (agentId: string) => void;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  if (ws.tabs.length === 1) {
    return (
      <ExpandableTabRow
        tab={ws.tabs[0]!}
        ws={ws}
        asWorkspaceRow
        hasTopDivider={hasTopDivider}
        scopeKind={scopeKind}
        expandedTabs={expandedTabs}
        expandedUnits={expandedUnits}
        sortMode={sortMode}
        stoppingPids={stoppingPids}
        investigatingKey={investigatingKey}
        compact={compact}
        stopVerb={stopVerb}
        colors={colors}
        onToggleTab={onToggleTab}
        onToggleUnit={onToggleUnit}
        onOpenAgent={onOpenAgent}
        onSelectDetail={onSelectDetail}
        onInvestigate={onInvestigate}
        onStop={onStop}
      />
    );
  }

  const isExpanded =
    expandedWorkspaces[ws.workspaceId] ??
    (isFirstWorkspace || scopeKind === "workspace" || scopeKind === "session");

  return (
    <View
      style={{
        ...(hasTopDivider
          ? { borderTopWidth: 1, borderTopColor: colors.border, marginTop: 6, paddingTop: 10 }
          : {}),
        gap: 4,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => onToggleWorkspace(ws.workspaceId, isExpanded)}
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
          {ws.tabs.map((tab) => (
            <ExpandableTabRow
              key={`tab-${tab.id}`}
              tab={tab}
              ws={ws}
              scopeKind={scopeKind}
              expandedTabs={expandedTabs}
              expandedUnits={expandedUnits}
              sortMode={sortMode}
              stoppingPids={stoppingPids}
              investigatingKey={investigatingKey}
              compact={compact}
              stopVerb={stopVerb}
              colors={colors}
              onToggleTab={onToggleTab}
              onToggleUnit={onToggleUnit}
              onOpenAgent={onOpenAgent}
              onSelectDetail={onSelectDetail}
              onInvestigate={onInvestigate}
              onStop={onStop}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
});

export const ProjectGroupCard = memo(function ProjectGroupCard({
  group,
  groupIndex,
  scope,
  expandedWorkspaces,
  expandedTabs,
  expandedUnits,
  sortMode,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onSelectProjectScope,
  onToggleWorkspace,
  onToggleTab,
  onToggleUnit,
  onOpenAgent,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  group: ProjectWorkspaceGroup;
  groupIndex: number;
  scope: ProcessScope;
  expandedWorkspaces: Readonly<Record<string, boolean>>;
  expandedTabs: Readonly<Record<string, boolean>>;
  expandedUnits: Readonly<Record<string, boolean>>;
  sortMode: SortMode;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onSelectProjectScope: (projectName: string) => void;
  onToggleWorkspace: (workspaceId: string, currentExpanded: boolean) => void;
  onToggleTab: (tabId: string, currentExpanded: boolean) => void;
  onToggleUnit: (unitKey: string) => void;
  onOpenAgent: (agentId: string) => void;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  const hasProjectTab = Boolean(group.projectName);
  const canFilterProject =
    Boolean(group.projectName) &&
    !(scope.kind === "project" && scope.projectName === group.projectName);

  return (
    <View>
      {hasProjectTab ? (
        <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Filter to project ${group.projectName}`}
            disabled={!canFilterProject}
            onPress={() => {
              if (group.projectName) {
                onSelectProjectScope(group.projectName);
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
        {group.workspaces.map((ws, wsIndex) => (
          <WorkspaceRow
            key={`ws-${ws.workspaceId}`}
            ws={ws}
            isFirstWorkspace={groupIndex === 0 && wsIndex === 0}
            hasTopDivider={wsIndex > 0}
            scopeKind={scope.kind}
            expandedWorkspaces={expandedWorkspaces}
            expandedTabs={expandedTabs}
            expandedUnits={expandedUnits}
            sortMode={sortMode}
            stoppingPids={stoppingPids}
            investigatingKey={investigatingKey}
            compact={compact}
            stopVerb={stopVerb}
            colors={colors}
            onToggleWorkspace={onToggleWorkspace}
            onToggleTab={onToggleTab}
            onToggleUnit={onToggleUnit}
            onOpenAgent={onOpenAgent}
            onSelectDetail={onSelectDetail}
            onInvestigate={onInvestigate}
            onStop={onStop}
          />
        ))}
      </View>
    </View>
  );
});
