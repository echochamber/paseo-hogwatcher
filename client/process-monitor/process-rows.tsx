import { useAgent } from "@getpaseo/plugin/client";
import { Icon, ProviderIcon } from "@getpaseo/plugin/client/ui";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type SortMode, formatCpu, formatMemory, formatShortUptime } from "../../shared/format";
import type {
  AgentProcessGroup,
  ProcessItem,
  ProcessRef,
  WorkspaceProcessGroup,
} from "../../shared/process-monitor";
import {
  type ProcessScope,
  type ProjectWorkspaceGroup,
  sessionMaxElapsedSeconds,
  workspaceMaxElapsedSeconds,
} from "../../shared/process-monitor/scope";
import {
  type ProcessUnit,
  collectUniquePorts,
  formatProcessDisplay,
  formatUnitPorts,
  groupProcessUnits,
  shortenHomePath,
  summarizeProcessUnit,
} from "../../shared/process-monitor/units";
import { MONO_FONT } from "../ui/mono";
import {
  ExplainButton,
  InlineStopButton,
  MetricColumns,
  NativeTooltip,
  QuietButton,
  QuietIconButton,
  QuietNavLink,
  type ThemeColors,
  pluralize,
  tabIconName,
} from "./components";
import {
  type InvestigateConfirmTarget,
  type ProcessDetailTarget,
  type ProcessHierarchy,
  buildProcessInvestigateTarget,
  processInvestigateKey,
} from "./modals";

export type { SortMode };

export interface StopRequest {
  scope: "pids" | "residual" | "idle";
  targets?: ProcessRef[];
  label: string;
}

export interface DrillUnitSelection {
  unitKey: string;
  sessionId: string;
  context: ProcessHierarchy;
  agentId?: string | null;
}

function AgentProviderIcon({
  agentId,
  fallbackIcon,
  size = 11,
  color,
}: {
  agentId: string;
  fallbackIcon?: string;
  size?: number;
  color: string;
}) {
  const provider = useAgent(agentId, (a) => a.provider);
  if (provider) return <ProviderIcon provider={provider} size={size} color={color} />;
  if (fallbackIcon) return <Icon name={fallbackIcon} size={size} color={color} />;
  return null;
}

function PortBadge({ label, colors }: { label: string; colors: ThemeColors }) {
  return (
    <Text
      numberOfLines={1}
      style={{
        color: colors.accent,
        fontSize: 11,
        fontWeight: "500",
        fontFamily: MONO_FONT,
        flexShrink: 0,
      }}
    >
      {label}
    </Text>
  );
}

function GroupChip({
  label,
  hovered = false,
  colors,
}: {
  label: string;
  hovered?: boolean;
  colors: ThemeColors;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        backgroundColor: hovered ? colors.surface2 : "transparent",
        flexShrink: 0,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          color: hovered ? colors.foreground : colors.foregroundMuted,
          fontSize: 11,
          fontWeight: "500",
        }}
      >
        {label}
      </Text>
      <Icon
        name="ChevronRight"
        size={11}
        color={hovered ? colors.foreground : colors.foregroundMuted}
      />
    </View>
  );
}

export const ProcessRow = memo(function ProcessRow({
  proc,
  context,
  unitPorts,
  sortMode,
  isRootInDetail = false,
  showFullPath = false,
  hasTopDivider = false,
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
  sortMode: SortMode;
  isRootInDetail?: boolean;
  showFullPath?: boolean;
  hasTopDivider?: boolean;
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
  const [confirmingStop, setConfirmingStop] = useState(false);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const isZombie = proc.stateFlag === "zombie";
  const fullCommand = proc.fullCommand || proc.command;
  const display = useMemo(() => formatProcessDisplay(proc), [proc]);
  const hasHoverTooltip =
    !showFullPath && (fullCommand !== display.title || display.title.length > 26);
  const isHovered = hasHoverTooltip && hovered;
  const portLabel =
    !proc.isDirectAgentRoot && proc.listeningPorts.length > 0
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

  const secondaryLine = showFullPath
    ? shortenHomePath(fullCommand)
    : proc.stale && proc.staleLabel
      ? proc.staleLabel
      : null;

  return (
    <View
      testID={proc.stale ? "hogwatcher-idle-row" : `hogwatcher-proc-row-${proc.pid}`}
      style={{
        flexDirection: "row",
        alignItems: showFullPath ? "flex-start" : "center",
        justifyContent: "space-between",
        gap: 10,
        paddingVertical: showFullPath ? 9 : 7,
        paddingHorizontal: 10,
        ...(hasTopDivider ? { borderTopWidth: 1, borderTopColor: colors.border } : {}),
        ...(isHovered ? { zIndex: 60 } : {}),
      }}
    >
      <View style={{ position: "relative", flex: 1, minWidth: 0 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View details for ${display.title}`}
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
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.foreground,
                    fontSize: 12.5,
                    fontWeight: "500",
                    fontFamily: MONO_FONT,
                    flexShrink: 1,
                  }}
                >
                  {display.title}
                </Text>
                {portLabel ? <PortBadge label={portLabel} colors={colors} /> : null}
                {isRootInDetail ? (
                  <View
                    style={{
                      paddingHorizontal: 5,
                      paddingVertical: 1,
                      borderRadius: 4,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface2,
                      flexShrink: 0,
                    }}
                  >
                    <Text style={{ color: colors.foregroundMuted, fontSize: 10, fontWeight: "500" }}>
                      root
                    </Text>
                  </View>
                ) : null}
                {showFullPath ? (
                  <Text
                    numberOfLines={1}
                    style={{
                      color: colors.foregroundMuted,
                      fontSize: 10.5,
                      fontFamily: MONO_FONT,
                      flexShrink: 0,
                    }}
                  >
                    PID {proc.pid}
                  </Text>
                ) : null}
              </View>
              {secondaryLine ? (
                <Text
                  numberOfLines={showFullPath ? 2 : 1}
                  style={{
                    color:
                      !showFullPath && proc.stale && proc.staleLabel
                        ? colors.statusWarning
                        : colors.foregroundMuted,
                    fontSize: 11,
                    fontFamily:
                      !showFullPath && proc.stale && proc.staleLabel ? undefined : MONO_FONT,
                  }}
                >
                  {secondaryLine}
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
              maxWidth: 420,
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
        time={formatShortUptime(proc.elapsedSeconds)}
        memory={formatMemory(proc.rssKb)}
        cpu={formatCpu(proc.cpuPercent)}
        sortMode={sortMode}
        compact={compact}
        hideSecondaryAction={confirmingStop}
        colors={colors}
        secondaryAction={
          <ExplainButton
            iconOnly
            targetLabel={display.title}
            disabled={investigateDisabled}
            colors={colors}
            onPress={() => onInvestigate(buildProcessInvestigateTarget(proc, context))}
          />
        }
        action={
          !isZombie ? (
            <InlineStopButton
              stopVerb={stopVerb}
              targetLabel={display.title}
              tone={context.isLingering ? "danger" : "default"}
              variant="ghost"
              disabled={busy || investigatingThis}
              colors={colors}
              onArmedChange={setConfirmingStop}
              onConfirm={() =>
                onStop({
                  scope: "pids",
                  targets: [{ pid: proc.pid, startedAtMs: proc.startedAtMs }],
                  label: display.title,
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
  sessionId,
  agentId,
  context,
  sortMode,
  hasTopDivider = false,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onDrillUnit,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  unit: ProcessUnit;
  sessionId: string;
  agentId?: string | null;
  context: ProcessHierarchy;
  sortMode: SortMode;
  hasTopDivider?: boolean;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onDrillUnit: (selection: DrillUnitSelection) => void;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [confirmingStop, setConfirmingStop] = useState(false);
  const summary = useMemo(() => summarizeProcessUnit(unit), [unit]);

  if (unit.processes.length <= 1) {
    const proc = unit.root;
    return (
      <ProcessRow
        proc={proc}
        context={context}
        unitPorts={unit.listeningPorts}
        sortMode={sortMode}
        hasTopDivider={hasTopDivider}
        busy={stoppingPids.has(proc.pid)}
        investigatingThis={investigatingKey === processInvestigateKey(proc.pid)}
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
  const investigateTargets = unit.processes.map((p) => ({
    pid: p.pid,
    startedAtMs: p.startedAtMs,
  }));

  return (
    <View
      testID="hogwatcher-unit-group"
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        paddingVertical: 7,
        paddingHorizontal: 10,
        borderRadius: 6,
        backgroundColor: hovered ? colors.surface2 : "transparent",
        ...(hasTopDivider ? { borderTopWidth: 1, borderTopColor: colors.border } : {}),
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Inspect ${summary.title} (${unit.processes.length} processes)`}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        onPress={() =>
          onDrillUnit({
            unitKey: unit.key,
            sessionId,
            context,
            agentId,
          })
        }
        style={{
          flex: 1,
          minWidth: 0,
        }}
      >
        {({ pressed }) => (
          <View style={{ opacity: pressed ? 0.72 : 1, gap: 2, minWidth: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.foreground,
                  fontSize: 12.5,
                  fontWeight: "500",
                  fontFamily: MONO_FONT,
                  flexShrink: 1,
                }}
              >
                {summary.title}
              </Text>
              {portsText ? <PortBadge label={portsText} colors={colors} /> : null}
              <GroupChip label={`${unit.processes.length}`} hovered={hovered} colors={colors} />
            </View>
            {unit.stale && unit.staleLabel ? (
              <Text numberOfLines={1} style={{ color: colors.statusWarning, fontSize: 11 }}>
                {unit.staleLabel}
              </Text>
            ) : null}
          </View>
        )}
      </Pressable>

      <MetricColumns
        time={formatShortUptime(unit.elapsedSeconds)}
        memory={formatMemory(unit.rssKb)}
        cpu={formatCpu(unit.cpuPercent)}
        sortMode={sortMode}
        compact={compact}
        hideSecondaryAction={confirmingStop}
        colors={colors}
        secondaryAction={
          <ExplainButton
            iconOnly
            targetLabel={`${summary.title} (${unit.processes.length} processes)`}
            plural
            disabled={investigatingKey !== null}
            colors={colors}
            onPress={() =>
              onInvestigate({
                key: unitInvestigateKey,
                targets: investigateTargets,
                workspaceId: context.workspaceId,
                sessionTitle: context.sessionTitle,
                targetLabel: `${summary.title} (${pluralize(unit.processes.length, "process", "processes")})`,
              })
            }
          />
        }
        action={
          !unit.allZombie && unit.stopTargets.length > 0 ? (
            <InlineStopButton
              stopVerb={stopVerb}
              targetLabel={summary.title}
              count={unit.stopTargets.length}
              tone={context.isLingering ? "danger" : "default"}
              variant="ghost"
              disabled={anyBusy || investigatingUnit}
              colors={colors}
              onArmedChange={setConfirmingStop}
              onConfirm={() =>
                onStop({
                  scope: "pids",
                  targets: unit.stopTargets,
                  label: summary.title,
                })
              }
            />
          ) : undefined
        }
      />
    </View>
  );
});

export const ProcessUnitDetailView = memo(function ProcessUnitDetailView({
  unit,
  context,
  agentId,
  sortMode,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onBack,
  onOpenAgent,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  unit: ProcessUnit;
  context: ProcessHierarchy;
  agentId?: string | null;
  sortMode: SortMode;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onBack: () => void;
  onOpenAgent: (agentId: string) => void;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  const [commandExpanded, setCommandExpanded] = useState(false);
  const summary = useMemo(() => summarizeProcessUnit(unit), [unit]);
  const portsText = !unit.root.isDirectAgentRoot ? formatUnitPorts(unit.listeningPorts) : "";
  const anyBusy = unit.stopTargets.some((t) => stoppingPids.has(t.pid));
  const unitInvestigateKey = `unit:${unit.key}`;
  const investigatingUnit = investigatingKey === unitInvestigateKey;
  const investigateTargets = useMemo(
    () => unit.processes.map((p) => ({ pid: p.pid, startedAtMs: p.startedAtMs })),
    [unit.processes],
  );
  const fullRootCmd = shortenHomePath(unit.root.fullCommand || unit.root.command);
  const isLongCommand = fullRootCmd.length > 140;

  const crumbParts: string[] = [];
  if (context.projectName) crumbParts.push(context.projectName);
  if (context.workspaceName) {
    crumbParts.push(context.workspaceName);
  } else if (context.sessionTitle) {
    crumbParts.push(context.sessionTitle);
  }

  return (
    <View style={{ gap: 12 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingBottom: 10,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <QuietButton
          icon="ArrowLeft"
          iconPosition="left"
          label="Back"
          colors={colors}
          onPress={onBack}
        />
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            color: colors.foregroundMuted,
            fontSize: 12,
          }}
        >
          {crumbParts.join(" / ")}
        </Text>
      </View>

      <View
        style={{
          borderRadius: 9,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          padding: 12,
          gap: 10,
        }}
      >
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Text
              numberOfLines={2}
              style={{
                color: colors.foreground,
                fontSize: 13.5,
                fontWeight: "600",
                fontFamily: MONO_FONT,
                flexShrink: 1,
              }}
            >
              {summary.title}
            </Text>
            {portsText ? <PortBadge label={portsText} colors={colors} /> : null}
          </View>
          <Text
            selectable
            numberOfLines={commandExpanded ? undefined : 3}
            style={{
              color: colors.foregroundMuted,
              fontSize: 11,
              fontFamily: MONO_FONT,
            }}
          >
            {fullRootCmd}
          </Text>
          {isLongCommand ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setCommandExpanded((prev) => !prev)}
              style={{ alignSelf: "flex-start" }}
            >
              {({ pressed }) => (
                <Text
                  style={{
                    color: colors.accent,
                    fontSize: 11,
                    fontWeight: "500",
                    opacity: pressed ? 0.7 : 1,
                  }}
                >
                  {commandExpanded ? "Show less" : "Show full command"}
                </Text>
              )}
            </Pressable>
          ) : null}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>
            <Text style={{ color: colors.foreground, fontWeight: "600" }}>
              {formatMemory(unit.rssKb)}
            </Text>{" "}
            RAM
          </Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>
            <Text style={{ color: colors.foreground, fontWeight: "600" }}>
              {formatCpu(unit.cpuPercent)}
            </Text>{" "}
            CPU
          </Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>
            <Text style={{ color: colors.foreground, fontWeight: "600" }}>
              {unit.processes.length}
            </Text>{" "}
            {unit.processes.length === 1 ? "process" : "processes"}
          </Text>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <ExplainButton
            label="Explain group"
            targetLabel={`${summary.title} (${unit.processes.length} processes)`}
            plural
            disabled={investigatingKey !== null}
            colors={colors}
            onPress={() =>
              onInvestigate({
                key: unitInvestigateKey,
                targets: investigateTargets,
                workspaceId: context.workspaceId,
                sessionTitle: context.sessionTitle,
                targetLabel: `${summary.title} (${pluralize(unit.processes.length, "process", "processes")})`,
              })
            }
          />
          {!unit.allZombie && unit.stopTargets.length > 0 ? (
            <InlineStopButton
              stopVerb={stopVerb}
              targetLabel={summary.title}
              count={unit.stopTargets.length}
              iconOnly={false}
              idleLabel={`${stopVerb} group (${unit.stopTargets.length})`}
              tone="danger"
              disabled={anyBusy || investigatingUnit}
              colors={colors}
              onConfirm={() =>
                onStop({
                  scope: "pids",
                  targets: unit.stopTargets,
                  label: summary.title,
                })
              }
            />
          ) : null}
          {agentId ? (
            <View style={{ marginLeft: "auto" }}>
              <QuietNavLink
                label="Session"
                colors={colors}
                onPress={() => onOpenAgent(agentId)}
              />
            </View>
          ) : null}
        </View>
      </View>

      <View style={{ gap: 6 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 4,
          }}
        >
          <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, fontWeight: "500" }}>
            Processes in group (sorted by {sortMode === "memory" ? "RAM" : sortMode === "cpu" ? "CPU" : "Time"})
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

        <View
          style={{
            borderRadius: 9,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            overflow: "hidden",
          }}
        >
          {unit.processes.map((proc, idx) => (
            <ProcessRow
              key={`${proc.pid}:${proc.startedAtMs}`}
              proc={proc}
              context={context}
              unitPorts={unit.listeningPorts}
              sortMode={sortMode}
              isRootInDetail={proc.pid === unit.root.pid}
              showFullPath
              hasTopDivider={idx > 0}
              busy={stoppingPids.has(proc.pid)}
              investigatingThis={investigatingKey === processInvestigateKey(proc.pid)}
              investigateDisabled={investigatingKey !== null}
              compact={compact}
              stopVerb={stopVerb}
              colors={colors}
              onSelectDetail={onSelectDetail}
              onInvestigate={onInvestigate}
              onStop={onStop}
            />
          ))}
        </View>
      </View>
    </View>
  );
});

export const SessionCard = memo(function SessionCard({
  session,
  isUnknown,
  sortMode,
  isExpanded,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onToggleExpand,
  onDrillUnit,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  session: AgentProcessGroup;
  isUnknown: boolean;
  sortMode: SortMode;
  isExpanded: boolean;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onToggleExpand: (sessionId: string) => void;
  onDrillUnit: (selection: DrillUnitSelection) => void;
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
        borderRadius: 9,
        borderWidth: 1,
        borderColor: colors.border,
        borderLeftWidth: isUnknown ? 1 : 3,
        borderLeftColor: isUnknown ? colors.border : colors.statusWarning,
        backgroundColor: colors.surface1,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          paddingVertical: 9,
          paddingHorizontal: 12,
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
          {session.agentId ? (
            <AgentProviderIcon
              agentId={session.agentId}
              fallbackIcon={tabIconName(session.kind)}
              size={14}
              color={colors.foregroundMuted}
            />
          ) : (
            <Icon name={tabIconName(session.kind)} size={14} color={colors.foregroundMuted} />
          )}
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
          time={formatShortUptime(sessionMaxElapsedSeconds(session))}
          memory={formatMemory(session.rssKb)}
          cpu={formatCpu(session.cpuPercent)}
          sortMode={sortMode}
          compact={compact}
          colors={colors}
          secondaryAction={
            <ExplainButton
              iconOnly
              targetLabel={session.title}
              plural={session.processes.length !== 1}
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
              <InlineStopButton
                stopVerb={stopVerb}
                targetLabel={session.title}
                count={stopRefs.length}
                tone="danger"
                variant="ghost"
                disabled={anyBusy}
                colors={colors}
                onConfirm={() =>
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
          }}
        >
          {sessionUnits.map((unit, idx) => (
            <ProcessUnitRow
              key={`unit-${unit.key}`}
              unit={unit}
              sessionId={session.id}
              agentId={session.agentId}
              context={context}
              sortMode={sortMode}
              hasTopDivider={idx > 0}
              stoppingPids={stoppingPids}
              investigatingKey={investigatingKey}
              compact={compact}
              stopVerb={stopVerb}
              colors={colors}
              onDrillUnit={onDrillUnit}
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

const TabSection = memo(function TabSection({
  tab,
  ws,
  isFirstTab,
  scopeKind,
  expandedTabs,
  sortMode,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onToggleTab,
  onDrillUnit,
  onOpenAgent,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  tab: AgentProcessGroup;
  ws: WorkspaceProcessGroup;
  isFirstTab: boolean;
  scopeKind: ProcessScope["kind"];
  expandedTabs: Readonly<Record<string, boolean>>;
  sortMode: SortMode;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onToggleTab: (tabId: string, currentExpanded: boolean) => void;
  onDrillUnit: (selection: DrillUnitSelection) => void;
  onOpenAgent: (agentId: string) => void;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  const defaultExpanded = scopeKind === "session" || isFirstTab;
  const isExpanded = expandedTabs[tab.id] ?? defaultExpanded;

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
    <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          paddingVertical: 7,
          paddingHorizontal: 12,
          backgroundColor: colors.surface2,
        }}
      >
        <Pressable
          accessibilityRole="button"
          onPress={() => onToggleTab(tab.id, isExpanded)}
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          <Icon
            name={isExpanded ? "ChevronDown" : "ChevronRight"}
            size={12}
            color={colors.foregroundMuted}
          />
          {tab.agentId ? (
            <AgentProviderIcon
              agentId={tab.agentId}
              fallbackIcon={tabIconName(tab.kind)}
              size={12}
              color={colors.foregroundMuted}
            />
          ) : (
            <Icon name={tabIconName(tab.kind)} size={12} color={colors.foregroundMuted} />
          )}
          <Text
            numberOfLines={1}
            style={{
              color: colors.foreground,
              fontSize: 12,
              fontWeight: "500",
              flexShrink: 1,
            }}
          >
            {tab.title}
          </Text>
          <Text
            numberOfLines={1}
            style={{
              color: tab.staleCount > 0 ? colors.statusWarning : colors.foregroundMuted,
              fontSize: 11,
              flexShrink: 0,
            }}
          >
            · {pluralize(tab.processes.length, "proc", "procs")}
          </Text>
        </Pressable>

        <MetricColumns
          time={formatShortUptime(sessionMaxElapsedSeconds(tab))}
          memory={formatMemory(tab.rssKb)}
          cpu={formatCpu(tab.cpuPercent)}
          sortMode={sortMode}
          compact={compact}
          colors={colors}
          fullAction={
            tab.agentId ? (
              <View testID="hogwatcher-open-session-btn">
                <QuietIconButton
                  icon="ArrowUpRight"
                  label={`Open ${tab.title} session`}
                  tooltip="Open session"
                  variant="ghost"
                  colors={colors}
                  onPress={() => onOpenAgent(tab.agentId!)}
                />
              </View>
            ) : undefined
          }
        />
      </View>

      {isExpanded ? (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
          {units.map((unit, idx) => (
            <ProcessUnitRow
              key={`unit-${unit.key}`}
              unit={unit}
              sessionId={tab.id}
              agentId={tab.agentId}
              context={context}
              sortMode={sortMode}
              hasTopDivider={idx > 0}
              stoppingPids={stoppingPids}
              investigatingKey={investigatingKey}
              compact={compact}
              stopVerb={stopVerb}
              colors={colors}
              onDrillUnit={onDrillUnit}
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

const WorkspaceCard = memo(function WorkspaceCard({
  ws,
  isFirstWorkspace,
  showProjectInline,
  scopeKind,
  expandedWorkspaces,
  expandedTabs,
  sortMode,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onToggleWorkspace,
  onToggleTab,
  onDrillUnit,
  onOpenAgent,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  ws: WorkspaceProcessGroup;
  isFirstWorkspace: boolean;
  showProjectInline: boolean;
  scopeKind: ProcessScope["kind"];
  expandedWorkspaces: Readonly<Record<string, boolean>>;
  expandedTabs: Readonly<Record<string, boolean>>;
  sortMode: SortMode;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onToggleWorkspace: (workspaceId: string, currentExpanded: boolean) => void;
  onToggleTab: (tabId: string, currentExpanded: boolean) => void;
  onDrillUnit: (selection: DrillUnitSelection) => void;
  onOpenAgent: (agentId: string) => void;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  const [headerHovered, setHeaderHovered] = useState(false);
  const singleTab = ws.tabs.length === 1 ? ws.tabs[0]! : null;
  const isExpanded = singleTab
    ? (expandedTabs[singleTab.id] ??
      (isFirstWorkspace || scopeKind === "workspace" || scopeKind === "session"))
    : (expandedWorkspaces[ws.workspaceId] ??
      (isFirstWorkspace || scopeKind === "workspace" || scopeKind === "session"));

  const singleTabUnits = useMemo(
    () => (singleTab && isExpanded ? groupProcessUnits(singleTab.processes, sortMode) : []),
    [singleTab, isExpanded, sortMode],
  );

  const singleTabContext = useMemo<ProcessHierarchy | null>(
    () =>
      singleTab
        ? {
            projectName: ws.projectName,
            workspaceName: ws.workspaceName,
            workspaceId: singleTab.workspaceId,
            sessionTitle: singleTab.title,
            sessionKind: singleTab.kind,
            isLingering: false,
          }
        : null,
    [singleTab, ws.projectName, ws.workspaceName],
  );

  const metaParts: string[] = [];
  if (showProjectInline && ws.projectName) metaParts.push(ws.projectName);
  if (singleTab) {
    metaParts.push(pluralize(singleTab.processes.length, "process", "processes"));
    if (singleTab.staleCount > 0) metaParts.push(`${singleTab.staleCount} idle`);
  } else {
    metaParts.push(pluralize(ws.tabs.length, "tab", "tabs"));
    if (ws.staleCount > 0) metaParts.push(`${ws.staleCount} idle`);
  }

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          paddingVertical: 8,
          paddingHorizontal: 10,
          backgroundColor: isExpanded || headerHovered ? colors.surface2 : colors.surface1,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: isExpanded }}
          onHoverIn={() => setHeaderHovered(true)}
          onHoverOut={() => setHeaderHovered(false)}
          onPress={() =>
            singleTab
              ? onToggleTab(singleTab.id, isExpanded)
              : onToggleWorkspace(ws.workspaceId, isExpanded)
          }
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 7 }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
              {singleTab?.agentId ? (
                <AgentProviderIcon
                  agentId={singleTab.agentId}
                  size={13}
                  color={colors.foregroundMuted}
                />
              ) : null}
              <Text
                numberOfLines={1}
                style={{
                  color: colors.foreground,
                  fontSize: 13,
                  fontWeight: "600",
                  flexShrink: 1,
                }}
              >
                {ws.workspaceName}
              </Text>
            </View>
            <Text
              numberOfLines={1}
              style={{
                color: ws.staleCount > 0 ? colors.statusWarning : colors.foregroundMuted,
                fontSize: 11,
              }}
            >
              {metaParts.join(" · ")}
            </Text>
          </View>
        </Pressable>

        <MetricColumns
          time={formatShortUptime(workspaceMaxElapsedSeconds(ws))}
          memory={formatMemory(ws.rssKb)}
          cpu={formatCpu(ws.cpuPercent)}
          sortMode={sortMode}
          compact={compact}
          colors={colors}
          fullAction={
            singleTab?.agentId ? (
              <View testID="hogwatcher-open-session-btn">
                <QuietIconButton
                  icon="ArrowUpRight"
                  label={`Open ${ws.workspaceName} session`}
                  tooltip="Open session"
                  variant="ghost"
                  colors={colors}
                  onPress={() => onOpenAgent(singleTab.agentId!)}
                />
              </View>
            ) : undefined
          }
        />
      </View>

      {isExpanded && singleTab && singleTabContext ? (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 4 }}>
          {singleTabUnits.map((unit) => (
            <ProcessUnitRow
              key={`unit-${unit.key}`}
              unit={unit}
              sessionId={singleTab.id}
              agentId={singleTab.agentId}
              context={singleTabContext}
              sortMode={sortMode}
              stoppingPids={stoppingPids}
              investigatingKey={investigatingKey}
              compact={compact}
              stopVerb={stopVerb}
              colors={colors}
              onDrillUnit={onDrillUnit}
              onSelectDetail={onSelectDetail}
              onInvestigate={onInvestigate}
              onStop={onStop}
            />
          ))}
        </View>
      ) : null}

      {isExpanded && !singleTab && ws.tabs.length > 0 ? (
        <View>
          {ws.tabs.map((tab, tabIdx) => (
            <TabSection
              key={`tab-${tab.id}`}
              tab={tab}
              ws={ws}
              isFirstTab={tabIdx === 0}
              scopeKind={scopeKind}
              expandedTabs={expandedTabs}
              sortMode={sortMode}
              stoppingPids={stoppingPids}
              investigatingKey={investigatingKey}
              compact={compact}
              stopVerb={stopVerb}
              colors={colors}
              onToggleTab={onToggleTab}
              onDrillUnit={onDrillUnit}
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
  showProjectHeader,
  scope,
  expandedWorkspaces,
  expandedTabs,
  sortMode,
  stoppingPids,
  investigatingKey,
  compact,
  stopVerb,
  colors,
  onSelectProjectScope,
  onToggleWorkspace,
  onToggleTab,
  onDrillUnit,
  onOpenAgent,
  onSelectDetail,
  onInvestigate,
  onStop,
}: {
  group: ProjectWorkspaceGroup;
  groupIndex: number;
  showProjectHeader: boolean;
  scope: ProcessScope;
  expandedWorkspaces: Readonly<Record<string, boolean>>;
  expandedTabs: Readonly<Record<string, boolean>>;
  sortMode: SortMode;
  stoppingPids: ReadonlySet<number>;
  investigatingKey: string | null;
  compact: boolean;
  stopVerb: string;
  colors: ThemeColors;
  onSelectProjectScope: (projectName: string) => void;
  onToggleWorkspace: (workspaceId: string, currentExpanded: boolean) => void;
  onToggleTab: (tabId: string, currentExpanded: boolean) => void;
  onDrillUnit: (selection: DrillUnitSelection) => void;
  onOpenAgent: (agentId: string) => void;
  onSelectDetail: (target: ProcessDetailTarget) => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onStop: (request: StopRequest) => void;
}) {
  const hasProjectBanner = showProjectHeader && Boolean(group.projectName);
  const canFilterProject =
    Boolean(group.projectName) &&
    !(scope.kind === "project" && scope.projectName === group.projectName);

  return (
    <View style={{ gap: 6, paddingTop: groupIndex > 0 ? 14 : 0 }}>
      {hasProjectBanner ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 11,
            paddingBottom: 2,
          }}
        >
          <NativeTooltip
            title={canFilterProject ? `Filter to project ${group.projectName}` : undefined}
          >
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
          </NativeTooltip>
        </View>
      ) : null}

      <View style={{ gap: 10 }}>
        {group.workspaces.map((ws, wsIndex) => (
          <WorkspaceCard
            key={`ws-${ws.workspaceId}`}
            ws={ws}
            isFirstWorkspace={groupIndex === 0 && wsIndex === 0}
            showProjectInline={!hasProjectBanner}
            scopeKind={scope.kind}
            expandedWorkspaces={expandedWorkspaces}
            expandedTabs={expandedTabs}
            sortMode={sortMode}
            stoppingPids={stoppingPids}
            investigatingKey={investigatingKey}
            compact={compact}
            stopVerb={stopVerb}
            colors={colors}
            onToggleWorkspace={onToggleWorkspace}
            onToggleTab={onToggleTab}
            onDrillUnit={onDrillUnit}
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
