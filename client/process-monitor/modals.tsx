import { Icon, Modal, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  buildInspectProcessCommand,
  formatCpu,
  formatMemory,
  formatOutputAge,
  normalizePortNumber,
} from "../../shared/format";
import type {
  AgentProcessGroup,
  InvestigatorOption,
  PlatformCapabilities,
  ProcessItem,
  ProcessRef,
} from "../../shared/process-monitor";
import { buildWhitelistChoices } from "../../shared/process-monitor/units";
import { MONO_FONT } from "../ui/mono";
import { hasTextSelectionWeb } from "../web";
import {
  type BreadcrumbItem,
  DetailRow,
  ExplainButton,
  HierarchyBreadcrumb,
  HoverMenuRow,
  InfoTooltip,
  InlineStopButton,
  NativeTooltip,
  QuietButton,
  type ThemeColors,
  attributionLabel,
  pluralize,
  tabIconName,
} from "./components";

function formatProcessState(state: string, stateFlag: ProcessItem["stateFlag"]): string {
  const lead = state.trim().charAt(0).toUpperCase();
  const labelByCode: Record<string, string> = {
    R: "running",
    S: "sleeping",
    I: "idle",
    T: "suspended",
    U: "uninterruptible I/O",
    D: "uninterruptible I/O",
    Z: "zombie",
  };
  const desc = stateFlag ?? labelByCode[lead];
  return desc ? `${state} (${desc})` : state;
}

export interface ProcessHierarchy {
  projectName: string | null;
  workspaceName: string | null;
  workspaceId: string | null;
  sessionTitle: string;
  sessionKind: AgentProcessGroup["kind"];
  isLingering: boolean;
  isUnknown?: boolean;
}

export interface ProcessDetailTarget extends ProcessHierarchy {
  proc: ProcessItem;
  unitPorts?: readonly string[];
}

function buildProcessCrumbs(target: ProcessHierarchy): BreadcrumbItem[] {
  const crumbs: BreadcrumbItem[] = [];
  if (target.isLingering) {
    crumbs.push({ icon: "AlertTriangle", label: "Residual", tone: "warning" });
  } else if (target.isUnknown) {
    crumbs.push({ icon: "HelpCircle", label: "Unknown session" });
  }
  if (target.projectName) {
    crumbs.push({ icon: "FolderGit2", label: target.projectName });
  }
  if (target.workspaceName) {
    crumbs.push({ icon: "Layers", label: target.workspaceName });
  }
  if (target.sessionTitle && target.sessionTitle !== target.workspaceName) {
    crumbs.push({ icon: tabIconName(target.sessionKind), label: target.sessionTitle });
  }
  return crumbs;
}

function CommandBox({
  label,
  infoTooltip,
  text,
  copied,
  copyTooltip,
  colors,
  onCopy,
  onCollapse,
  trailingHeader,
}: {
  label: string;
  infoTooltip?: string;
  text: string;
  copied: boolean;
  copyTooltip: string;
  colors: ThemeColors;
  onCopy: () => void;
  onCollapse?: () => void;
  trailingHeader?: ReactNode;
}) {
  const body = (
    <Text
      selectable
      style={{
        color: colors.foreground,
        fontSize: 12,
        fontFamily: MONO_FONT,
      }}
    >
      {text}
    </Text>
  );

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
        padding: 10,
        gap: 6,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
          {onCollapse ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Collapse commands"
              onPress={onCollapse}
            >
              <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                {label}
              </Text>
            </Pressable>
          ) : (
            <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
              {label}
            </Text>
          )}
          {infoTooltip ? <InfoTooltip tooltip={infoTooltip} colors={colors} /> : null}
          <HoverIconButton
            icon={copied ? "Check" : "Copy"}
            tooltip={copyTooltip}
            colors={colors}
            onPress={onCopy}
          />
        </View>
        {trailingHeader ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {trailingHeader}
          </View>
        ) : null}
      </View>
      {onCollapse ? (
        <Pressable
          onPress={() => {
            if (hasTextSelectionWeb()) return;
            onCollapse();
          }}
        >
          {body}
        </Pressable>
      ) : (
        body
      )}
    </View>
  );
}

export interface InvestigateConfirmTarget {
  key: string;
  targets: ProcessRef[];
  workspaceId: string | null;
  sessionTitle: string;
  targetLabel: string;
}

export function processInvestigateKey(pid: number): string {
  return `pid:${pid}`;
}

export function buildProcessInvestigateTarget(
  proc: Pick<ProcessItem, "pid" | "startedAtMs" | "command">,
  hierarchy: Pick<ProcessHierarchy, "workspaceId" | "sessionTitle">,
): InvestigateConfirmTarget {
  return {
    key: processInvestigateKey(proc.pid),
    targets: [{ pid: proc.pid, startedAtMs: proc.startedAtMs }],
    workspaceId: hierarchy.workspaceId,
    sessionTitle: hierarchy.sessionTitle,
    targetLabel: proc.command,
  };
}

function HoverIconButton({
  icon,
  tooltip,
  colors,
  onPress,
}: {
  icon: string;
  tooltip: string;
  align?: "left" | "right";
  colors: ThemeColors;
  onPress: () => void;
}) {
  return (
    <NativeTooltip title={tooltip}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tooltip}
        onPress={onPress}
      >
        {({ pressed }) => (
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: 5,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface2,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.72 : 1,
            }}
          >
            <Icon name={icon} size={12} color={colors.foregroundMuted} />
          </View>
        )}
      </Pressable>
    </NativeTooltip>
  );
}

export function ProcessDetailsView({
  target,
  capabilities,
  stopping,
  investigating,
  backLabel = "Back",
  colors,
  onBack,
  onInvestigate,
  onWhitelist,
  onEditWhitelist,
  onStop,
}: {
  target: ProcessDetailTarget;
  capabilities: PlatformCapabilities | null;
  stopping: boolean;
  investigating: boolean;
  backLabel?: string;
  colors: ThemeColors;
  onBack: () => void;
  onInvestigate: (target: InvestigateConfirmTarget) => void;
  onWhitelist: (target: ProcessDetailTarget) => void;
  onEditWhitelist: () => void;
  onStop: (target: ProcessDetailTarget) => void;
}) {
  const [copiedKind, setCopiedKind] = useState<"command" | "inspect" | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useToast();

  const stopVerb = capabilities?.gracefulStop === false ? "End" : "Kill";
  const isZombie = target.proc.stateFlag === "zombie";
  const fullCommand = target.proc.fullCommand || target.proc.command || "";
  const inspectCommand = buildInspectProcessCommand(target.proc.pid, capabilities?.platform);

  useEffect(() => {
    setCopiedKind(null);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [target.proc.pid, target.proc.startedAtMs]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  async function handleCopy(kind: "command" | "inspect", text: string, label: string) {
    try {
      await copyText(text);
      setCopiedKind(kind);
      toast.show(`Copied ${label}`, { variant: "success" });
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedKind((prev) => (prev === kind ? null : prev));
      }, 1500);
    } catch {
      toast.error(`Could not copy ${label}.`);
    }
  }

  return (
    <View style={{ gap: 14 }}>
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
          label={backLabel}
          colors={colors}
          onPress={onBack}
        />
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            color: colors.foreground,
            fontSize: 12.5,
            fontWeight: "600",
          }}
        >
          Process Details
        </Text>
      </View>

      <HierarchyBreadcrumb colors={colors} crumbs={buildProcessCrumbs(target)} />

      <View testID="hogwatcher-detail-commands" style={{ gap: 8 }}>
        <CommandBox
          label="Command"
          infoTooltip="Command that started this process."
          text={fullCommand}
          copied={copiedKind === "command"}
          copyTooltip="Copy process command"
          colors={colors}
          onCopy={() => void handleCopy("command", fullCommand, "process command")}
        />

        <CommandBox
          label="Inspect"
          infoTooltip="Run this in a shell to see process details"
          text={inspectCommand}
          copied={copiedKind === "inspect"}
          copyTooltip="Copy shell inspect command"
          colors={colors}
          onCopy={() => void handleCopy("inspect", inspectCommand, "inspect command")}
        />
      </View>

      <View>
        <DetailRow label="PID" value={String(target.proc.pid)} mono colors={colors} />
        <DetailRow label="PPID (parent)" value={String(target.proc.ppid)} mono colors={colors} />
        <DetailRow label="RAM" value={formatMemory(target.proc.rssKb)} colors={colors} />
        <DetailRow label="CPU" value={formatCpu(target.proc.cpuPercent)} colors={colors} />
        <DetailRow label="Uptime" value={target.proc.elapsed} mono colors={colors} />
        {capabilities?.state !== false && target.proc.state ? (
          <DetailRow
            label="State"
            value={formatProcessState(target.proc.state, target.proc.stateFlag)}
            tone={target.proc.stateFlag ? "warning" : "default"}
            mono
            colors={colors}
          />
        ) : null}
        {target.proc.stale && target.proc.staleLabel ? (
          <DetailRow
            label="Flag"
            value={target.proc.staleLabel}
            tone="warning"
            colors={colors}
          />
        ) : null}
        {capabilities?.ports !== false && target.proc.listeningPorts.length > 0 ? (
          <DetailRow
            label="Ports"
            value={target.proc.listeningPorts.map(normalizePortNumber).join(", ")}
            mono
            colors={colors}
          />
        ) : null}
        {capabilities?.outputAge !== false && target.proc.lastOutputAgoSeconds !== null ? (
          <DetailRow
            label="Last log output"
            value={formatOutputAge(target.proc.lastOutputAgoSeconds)}
            colors={colors}
          />
        ) : null}
        <View testID="hogwatcher-detail-attribution">
          <DetailRow
            label="Tracked via"
            value={attributionLabel(target.proc.attribution)}
            colors={colors}
          />
          {target.proc.detached ? (
            <DetailRow label="Detached" value="Yes" tone="warning" colors={colors} />
          ) : null}
          {target.proc.matchedExemptPattern ? (
            <DetailRow
              label="Allowlisted"
              value={target.proc.matchedExemptPattern}
              mono
              colors={colors}
            />
          ) : null}
        </View>
      </View>

      <View
        testID="hogwatcher-detail-actions"
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingTop: 4,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {target.proc.matchedExemptPattern ? (
            <QuietButton
              label="Allowlist"
              size="md"
              colors={colors}
              onPress={onEditWhitelist}
            />
          ) : target.isLingering || target.proc.stale ? (
            <QuietButton
              label="Allowlist"
              size="md"
              colors={colors}
              onPress={() => onWhitelist(target)}
            />
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <ExplainButton
            targetLabel={target.proc.command}
            size="md"
            disabled={investigating}
            colors={colors}
            onPress={() => onInvestigate(buildProcessInvestigateTarget(target.proc, target))}
          />
          {!isZombie ? (
            <InlineStopButton
              stopVerb={stopVerb}
              targetLabel={target.proc.command}
              iconOnly={false}
              size="md"
              tone={target.isLingering ? "danger" : "default"}
              disabled={stopping}
              colors={colors}
              onConfirm={() => onStop(target)}
            />
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function ProcessDetailsModal({
  target,
  capabilities,
  stopping,
  investigating,
  colors,
  onClose,
  onInvestigate,
  onStop,
  onWhitelist,
  onEditWhitelist,
}: {
  target: ProcessDetailTarget | null;
  capabilities: PlatformCapabilities | null;
  stopping: boolean;
  investigating: boolean;
  colors: ThemeColors;
  onClose: () => void;
  onInvestigate: (next: InvestigateConfirmTarget) => void;
  onStop: (target: ProcessDetailTarget) => void;
  onWhitelist: (target: ProcessDetailTarget) => void;
  onEditWhitelist: () => void;
}) {
  const [copiedKind, setCopiedKind] = useState<"command" | "inspect" | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useToast();
  const stopVerb = capabilities?.gracefulStop === false ? "End" : "Kill";
  const isZombie = target?.proc.stateFlag === "zombie";
  const fullCommand = target?.proc.fullCommand || target?.proc.command || "";
  const inspectCommand = target
    ? buildInspectProcessCommand(target.proc.pid, capabilities?.platform)
    : "";

  useEffect(() => {
    setCopiedKind(null);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [target?.proc.pid, target?.proc.startedAtMs]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  async function handleCopy(kind: "command" | "inspect", text: string, label: string) {
    try {
      await copyText(text);
      setCopiedKind(kind);
      toast.show(`Copied ${label}`, { variant: "success" });
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedKind((prev) => (prev === kind ? null : prev));
      }, 1500);
    } catch {
      toast.error(`Could not copy ${label}.`);
    }
  }

  return (
    <Modal
      title="Process Details"
      icon={<Icon name="Terminal" size={18} color={colors.foreground} />}
      open={target !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Modal.Content scrollable>
        {target ? (
          <View style={{ gap: 14 }}>
            <HierarchyBreadcrumb colors={colors} crumbs={buildProcessCrumbs(target)} />

            <View style={{ gap: 8 }}>
              <CommandBox
                label="Command"
                infoTooltip="Command that started this process."
                text={fullCommand}
                copied={copiedKind === "command"}
                copyTooltip="Copy process command"
                colors={colors}
                onCopy={() => void handleCopy("command", fullCommand, "process command")}
              />

              <CommandBox
                label="Inspect"
                infoTooltip="Run this in a shell to see process details"
                text={inspectCommand}
                copied={copiedKind === "inspect"}
                copyTooltip="Copy shell inspect command"
                colors={colors}
                onCopy={() => void handleCopy("inspect", inspectCommand, "inspect command")}
              />
            </View>

            <View>
              <DetailRow label="PID" value={String(target.proc.pid)} mono colors={colors} />
              <DetailRow label="PPID (parent)" value={String(target.proc.ppid)} mono colors={colors} />
              <DetailRow label="RAM" value={formatMemory(target.proc.rssKb)} colors={colors} />
              <DetailRow label="CPU" value={formatCpu(target.proc.cpuPercent)} colors={colors} />
              <DetailRow label="Uptime" value={target.proc.elapsed} mono colors={colors} />
              {capabilities?.state !== false && target.proc.state ? (
                <DetailRow
                  label="State"
                  value={formatProcessState(target.proc.state, target.proc.stateFlag)}
                  tone={target.proc.stateFlag ? "warning" : "default"}
                  mono
                  colors={colors}
                />
              ) : null}
              {target.proc.stale && target.proc.staleLabel ? (
                <DetailRow
                  label="Flag"
                  value={target.proc.staleLabel}
                  tone="warning"
                  colors={colors}
                />
              ) : null}
              {capabilities?.ports !== false && target.proc.listeningPorts.length > 0 ? (
                <DetailRow
                  label="Ports"
                  value={target.proc.listeningPorts.map(normalizePortNumber).join(", ")}
                  mono
                  colors={colors}
                />
              ) : null}
              {capabilities?.outputAge !== false && target.proc.lastOutputAgoSeconds !== null ? (
                <DetailRow
                  label="Last log output"
                  value={formatOutputAge(target.proc.lastOutputAgoSeconds)}
                  colors={colors}
                />
              ) : null}
              <DetailRow
                label="Tracked via"
                value={attributionLabel(target.proc.attribution)}
                colors={colors}
              />
              {target.proc.detached ? (
                <DetailRow label="Detached" value="Yes" tone="warning" colors={colors} />
              ) : null}
              {target.proc.matchedExemptPattern ? (
                <DetailRow
                  label="Allowlisted"
                  value={target.proc.matchedExemptPattern}
                  mono
                  colors={colors}
                />
              ) : null}
            </View>

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                paddingTop: 4,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                {target.proc.matchedExemptPattern ? (
                  <QuietButton
                    label="Allowlist"
                    size="md"
                    colors={colors}
                    onPress={onEditWhitelist}
                  />
                ) : target.isLingering || target.proc.stale ? (
                  <QuietButton
                    label="Allowlist"
                    size="md"
                    colors={colors}
                    onPress={() => onWhitelist(target)}
                  />
                ) : null}
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <ExplainButton
                  targetLabel={target.proc.command}
                  size="md"
                  disabled={investigating}
                  colors={colors}
                  onPress={() => onInvestigate(buildProcessInvestigateTarget(target.proc, target))}
                />
                {!isZombie ? (
                  <InlineStopButton
                    stopVerb={stopVerb}
                    targetLabel={target.proc.command}
                    iconOnly={false}
                    size="md"
                    tone={target.isLingering ? "danger" : "default"}
                    disabled={stopping}
                    colors={colors}
                    onConfirm={() => onStop(target)}
                  />
                ) : null}
              </View>
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

export function InvestigateConfirmModal({
  target,
  selectedProvider,
  modelPickerOpen,
  loadingOptions,
  investigating,
  investigatorOptions,
  colors,
  onSelectProvider,
  onTogglePicker,
  onClose,
  onConfirm,
}: {
  target: InvestigateConfirmTarget | null;
  selectedProvider: string;
  modelPickerOpen: boolean;
  loadingOptions: boolean;
  investigating: boolean;
  investigatorOptions: { defaultProvider: string; options: InvestigatorOption[] };
  colors: ThemeColors;
  onSelectProvider: (value: string) => void;
  onTogglePicker: () => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const defaultEntry = investigatorOptions.options.find(
    (o) => o.value === investigatorOptions.defaultProvider,
  );
  const defaultLabel = investigatorOptions.defaultProvider
    ? `Plugin default (${defaultEntry?.label ?? investigatorOptions.defaultProvider})`
    : "Plugin default (auto)";

  const selectedLabel =
    selectedProvider === investigatorOptions.defaultProvider
      ? defaultLabel
      : investigatorOptions.options.find((o) => o.value === selectedProvider)?.label ??
        selectedProvider;

  return (
    <Modal
      title="Explain with agent?"
      icon={<Icon name="Sparkles" size={18} color={colors.foreground} />}
      open={target !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Modal.Content scrollable>
        {target ? (
          <View style={{ gap: 14 }}>
            <Text style={{ color: colors.foreground, fontSize: 13 }}>
              Inspects{" "}
              <Text style={{ fontWeight: "600", fontFamily: MONO_FONT }}>{target.targetLabel}</Text>{" "}
              read-only and recommends keep or stop. Sends process metadata to the selected model.
            </Text>

            <View style={{ gap: 6 }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontWeight: "500" }}>
                Agent model
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Select agent model"
                onPress={onTogglePicker}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      borderRadius: 7,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface1,
                      opacity: pressed ? 0.78 : 1,
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={{ color: colors.foreground, fontSize: 12, flex: 1 }}
                    >
                      {loadingOptions && investigatorOptions.options.length === 0
                        ? "Loading models..."
                        : selectedLabel}
                    </Text>
                    <Icon
                      name={modelPickerOpen ? "ChevronUp" : "ChevronDown"}
                      size={14}
                      color={colors.foregroundMuted}
                    />
                  </View>
                )}
              </Pressable>

              {modelPickerOpen ? (
                <View
                  style={{
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.surface2,
                    shadowColor: "#000000",
                    shadowOpacity: 0.35,
                    shadowRadius: 12,
                    shadowOffset: { width: 0, height: 6 },
                    elevation: 8,
                    maxHeight: 200,
                    overflow: "hidden",
                  }}
                >
                  <ScrollView style={{ maxHeight: 200 }}>
                    {[
                      { value: investigatorOptions.defaultProvider, label: defaultLabel },
                      ...investigatorOptions.options.filter(
                        (o) => o.value !== investigatorOptions.defaultProvider,
                      ),
                    ].map((option, idx) => {
                      const isSelected = selectedProvider === option.value;
                      return (
                        <HoverMenuRow
                          key={option.value || "__default__"}
                          active={isSelected}
                          hoverColor={colors.surface1}
                          borderTop={idx > 0}
                          borderColor={colors.border}
                          paddingLeft={10}
                          paddingRight={10}
                          paddingVertical={8}
                          onPress={() => onSelectProvider(option.value)}
                        >
                          <Text
                            numberOfLines={1}
                            style={{
                              color: colors.foreground,
                              fontSize: 12,
                              fontWeight: isSelected ? "600" : "400",
                              flex: 1,
                            }}
                          >
                            {option.label}
                          </Text>
                          {isSelected ? (
                            <Icon name="Check" size={13} color={colors.foreground} />
                          ) : null}
                        </HoverMenuRow>
                      );
                    })}
                  </ScrollView>
                </View>
              ) : null}
            </View>

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 8,
                paddingTop: 4,
              }}
            >
              <QuietButton label="Cancel" disabled={investigating} colors={colors} onPress={onClose} />
              <QuietButton
                label={investigating ? "Starting..." : "Start agent"}
                disabled={investigating}
                colors={colors}
                onPress={onConfirm}
              />
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

export function StopIdleConfirmModal({
  open,
  idleProcesses,
  gracefulStop,
  busy,
  colors,
  onClose,
  onConfirm,
}: {
  open: boolean;
  idleProcesses: readonly ProcessItem[];
  gracefulStop: boolean;
  busy: boolean;
  colors: ThemeColors;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const preview = idleProcesses.slice(0, 5);
  const extra = Math.max(0, idleProcesses.length - preview.length);
  const verb = gracefulStop ? "Sends SIGTERM to" : "Ends";

  return (
    <Modal
      title={gracefulStop ? "Stop idle processes?" : "End idle processes?"}
      icon={<Icon name="AlertTriangle" size={18} color={colors.statusWarning} />}
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Modal.Content scrollable>
        <View style={{ gap: 12 }}>
          <Text style={{ color: colors.foreground, fontSize: 13 }}>
            {verb} {pluralize(idleProcesses.length, "idle process", "idle processes")} in active
            workspaces.
          </Text>

          {preview.length > 0 ? (
            <View
              style={{
                borderRadius: 7,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface1,
                paddingHorizontal: 10,
                paddingVertical: 8,
                gap: 4,
              }}
            >
              {preview.map((p) => (
                <Text
                  key={p.pid}
                  numberOfLines={1}
                  style={{ color: colors.foregroundMuted, fontSize: 11, fontFamily: MONO_FONT }}
                >
                  {p.command}
                </Text>
              ))}
              {extra > 0 ? (
                <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                  +{extra} more
                </Text>
              ) : null}
            </View>
          ) : null}

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: 8,
            }}
          >
            <QuietButton label="Cancel" colors={colors} onPress={onClose} />
            <QuietButton
              label={`${gracefulStop ? "Kill" : "End"} ${idleProcesses.length} idle`}
              tone="danger"
              disabled={busy}
              colors={colors}
              onPress={onConfirm}
            />
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

export function WhitelistProcessModal({
  target,
  saving,
  savedPattern,
  colors,
  onClose,
  onConfirm,
  onOpenSettings,
}: {
  target: ProcessDetailTarget | null;
  saving: boolean;
  savedPattern: string | null;
  colors: ThemeColors;
  onClose: () => void;
  onConfirm: (pattern: string) => void;
  onOpenSettings: () => void;
}) {
  const choices = useMemo(
    () => (target ? buildWhitelistChoices(target.proc, target.unitPorts) : []),
    [target],
  );
  const targetKey = target ? `${target.proc.pid}:${target.proc.startedAtMs}` : "";
  const [selection, setSelection] = useState<{ key: string; id: string } | null>(null);

  const selectedId = selection?.key === targetKey ? selection.id : (choices[0]?.id ?? "");
  const activeChoice = choices.find((c) => c.id === selectedId) ?? choices[0] ?? null;

  return (
    <Modal
      title="Allowlist Process"
      icon={<Icon name="ShieldCheck" size={18} color={colors.foreground} />}
      open={target !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Modal.Content scrollable>
        {target ? (
          savedPattern ? (
            <View style={{ gap: 14 }}>
              <View
                style={{
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface1,
                  padding: 12,
                  gap: 6,
                }}
              >
                <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
                  Added to allowlist
                </Text>
                <Text
                  selectable
                  style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO_FONT }}
                >
                  {savedPattern}
                </Text>
              </View>

              <Pressable
                accessibilityRole="link"
                onPress={onOpenSettings}
                style={{ alignSelf: "flex-start" }}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      opacity: pressed ? 0.72 : 1,
                    }}
                  >
                    <Icon name="Settings" size={13} color={colors.accent} />
                    <Text
                      style={{
                        color: colors.accent,
                        fontSize: 12,
                        fontWeight: "600",
                      }}
                    >
                      Edit Allowlist in Settings
                    </Text>
                  </View>
                )}
              </Pressable>

              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  gap: 8,
                }}
              >
                <QuietButton label="Done" colors={colors} onPress={onClose} />
              </View>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                Choose what to never flag as idle or residual:
              </Text>

              <View style={{ gap: 8 }}>
                {choices.map((choice) => {
                  const selected = choice.id === activeChoice?.id;
                  return (
                    <Pressable
                      key={choice.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      onPress={() => setSelection({ key: targetKey, id: choice.id })}
                    >
                      {({ pressed }) => (
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "flex-start",
                            gap: 10,
                            padding: 10,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: selected ? colors.accent : colors.border,
                            backgroundColor: selected ? colors.surface2 : colors.surface1,
                            opacity: pressed ? 0.8 : 1,
                          }}
                        >
                          <View
                            style={{
                              width: 15,
                              height: 15,
                              borderRadius: 8,
                              borderWidth: 1.5,
                              borderColor: selected ? colors.accent : colors.foregroundMuted,
                              alignItems: "center",
                              justifyContent: "center",
                              marginTop: 2,
                            }}
                          >
                            {selected ? (
                              <View
                                style={{
                                  width: 7,
                                  height: 7,
                                  borderRadius: 4,
                                  backgroundColor: colors.accent,
                                }}
                              />
                            ) : null}
                          </View>
                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <Text
                              style={{
                                color: colors.foreground,
                                fontSize: 13,
                                fontWeight: "600",
                              }}
                            >
                              {choice.title}
                            </Text>
                            <Text
                              style={{
                                color: colors.foregroundMuted,
                                fontSize: 11,
                                fontFamily: MONO_FONT,
                              }}
                            >
                              {choice.pattern}
                            </Text>
                            {choice.hint ? (
                              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                                {choice.hint}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                      )}
                    </Pressable>
                  );
                })}
              </View>

              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  gap: 8,
                  paddingTop: 2,
                }}
              >
                <QuietButton label="Cancel" colors={colors} onPress={onClose} />
                <QuietButton
                  label={saving ? "Saving..." : "Add rule"}
                  disabled={saving || !activeChoice}
                  colors={colors}
                  onPress={() => {
                    if (activeChoice) onConfirm(activeChoice.pattern);
                  }}
                />
              </View>
            </View>
          )
        ) : null}
      </Modal.Content>
    </Modal>
  );
}
