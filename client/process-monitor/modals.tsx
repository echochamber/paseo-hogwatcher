import { Icon, Modal, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  buildInspectProcessCommand,
  formatCpu,
  formatMemory,
  formatOutputAge,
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
  HierarchyBreadcrumb,
  QuietButton,
  type ThemeColors,
  attributionLabel,
  pluralize,
  tabIconName,
} from "./components";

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
}

export interface InvestigateConfirmTarget {
  key: string;
  targets: ProcessRef[];
  workspaceId: string | null;
  sessionTitle: string;
  targetLabel: string;
}

function HoverIconButton({
  icon,
  tooltip,
  align = "right",
  colors,
  onPress,
}: {
  icon: string;
  tooltip: string;
  align?: "left" | "right";
  colors: ThemeColors;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <View style={{ position: "relative", zIndex: hovered ? 40 : 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tooltip}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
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

      {hovered ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            bottom: "100%",
            ...(align === "right" ? { right: 0 } : { left: 0 }),
            marginBottom: 6,
            minWidth: Math.ceil(tooltip.length * 6.5) + 18,
            paddingHorizontal: 8,
            paddingVertical: 5,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            zIndex: 50,
          }}
        >
          <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 11 }}>
            {tooltip}
          </Text>
        </View>
      ) : null}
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
  const [commandExpanded, setCommandExpanded] = useState(false);
  const [copiedKind, setCopiedKind] = useState<"command" | "inspect" | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useToast();
  const stopVerb = capabilities?.gracefulStop === false ? "End" : "Stop";
  const isZombie = target?.proc.stateFlag === "zombie";
  const fullCommand = target?.proc.fullCommand || target?.proc.command || "";
  const inspectCommand = target
    ? buildInspectProcessCommand(target.proc.pid, capabilities?.platform)
    : "";

  useEffect(() => {
    setCommandExpanded(false);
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
            <HierarchyBreadcrumb
              colors={colors}
              crumbs={(() => {
                const crumbs: BreadcrumbItem[] = [];
                if (target.isLingering) {
                  crumbs.push({
                    icon: "AlertTriangle",
                    label: "Residual",
                    tone: "warning",
                  });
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
                  crumbs.push({
                    icon: tabIconName(target.sessionKind),
                    label: target.sessionTitle,
                  });
                }
                return crumbs;
              })()}
            />

            {commandExpanded ? (
              <View style={{ gap: 8 }}>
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
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Collapse commands"
                      onPress={() => setCommandExpanded(false)}
                      style={{ flex: 1 }}
                    >
                      <Text
                        style={{
                          color: colors.foregroundMuted,
                          fontSize: 11,
                          fontWeight: "600",
                        }}
                      >
                        Command
                      </Text>
                    </Pressable>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <HoverIconButton
                        icon={copiedKind === "command" ? "Check" : "Copy"}
                        tooltip="Copy process command"
                        colors={colors}
                        onPress={() => void handleCopy("command", fullCommand, "process command")}
                      />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Collapse commands"
                        onPress={() => setCommandExpanded(false)}
                        style={{ padding: 2 }}
                      >
                        <Icon name="ChevronUp" size={14} color={colors.foregroundMuted} />
                      </Pressable>
                    </View>
                  </View>
                  <Pressable
                    onPress={() => {
                      if (hasTextSelectionWeb()) return;
                      setCommandExpanded(false);
                    }}
                  >
                    <Text
                      selectable
                      style={{
                        color: colors.foreground,
                        fontSize: 12,
                        fontFamily: MONO_FONT,
                      }}
                    >
                      {fullCommand}
                    </Text>
                  </Pressable>
                </View>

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
                    <Text
                      style={{
                        color: colors.foregroundMuted,
                        fontSize: 11,
                        fontWeight: "600",
                      }}
                    >
                      Inspect in terminal
                    </Text>
                    <HoverIconButton
                      icon={copiedKind === "inspect" ? "Check" : "Copy"}
                      tooltip="Copy terminal inspect command"
                      colors={colors}
                      onPress={() => void handleCopy("inspect", inspectCommand, "terminal command")}
                    />
                  </View>
                  <Text
                    selectable
                    style={{
                      color: colors.foreground,
                      fontSize: 12,
                      fontFamily: MONO_FONT,
                    }}
                  >
                    {inspectCommand}
                  </Text>
                </View>
              </View>
            ) : (
              <View
                style={{
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface1,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  padding: 10,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Expand commands"
                  onPress={() => setCommandExpanded(true)}
                  style={{ flex: 1 }}
                >
                  {({ pressed }) => (
                    <Text
                      numberOfLines={2}
                      style={{
                        color: colors.foreground,
                        fontSize: 12,
                        fontFamily: MONO_FONT,
                        opacity: pressed ? 0.78 : 1,
                      }}
                    >
                      {target.proc.command}
                    </Text>
                  )}
                </Pressable>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <HoverIconButton
                    icon={copiedKind === "command" ? "Check" : "Copy"}
                    tooltip="Copy process command"
                    colors={colors}
                    onPress={() => void handleCopy("command", fullCommand, "process command")}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Expand commands"
                    onPress={() => setCommandExpanded(true)}
                    style={{ padding: 2 }}
                  >
                    <Icon name="ChevronDown" size={14} color={colors.foregroundMuted} />
                  </Pressable>
                </View>
              </View>
            )}

            <View>
              <DetailRow label="PID" value={String(target.proc.pid)} mono colors={colors} />
              <DetailRow label="Parent PID" value={String(target.proc.ppid)} mono colors={colors} />
              <DetailRow label="Memory" value={formatMemory(target.proc.rssKb)} colors={colors} />
              <DetailRow label="CPU" value={formatCpu(target.proc.cpuPercent)} colors={colors} />
              <DetailRow label="Uptime" value={target.proc.elapsed} mono colors={colors} />
              {capabilities?.state !== false && target.proc.state ? (
                <DetailRow
                  label="State"
                  value={
                    target.proc.stateFlag
                      ? `${target.proc.state} (${target.proc.stateFlag})`
                      : target.proc.state
                  }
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
                  label="Listening ports"
                  value={target.proc.listeningPorts.map((p) => p.replace(/^:/, "")).join(", ")}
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
                  label="Whitelisted"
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
                    label="Edit Whitelist"
                    colors={colors}
                    onPress={onEditWhitelist}
                  />
                ) : target.isLingering || target.proc.stale ? (
                  <QuietButton
                    label="Whitelist Process"
                    colors={colors}
                    onPress={() => onWhitelist(target)}
                  />
                ) : null}
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <QuietButton
                  label="Investigate"
                  disabled={investigating}
                  colors={colors}
                  onPress={() =>
                    onInvestigate({
                      key: `pid:${target.proc.pid}`,
                      targets: [{ pid: target.proc.pid, startedAtMs: target.proc.startedAtMs }],
                      workspaceId: target.workspaceId,
                      sessionTitle: target.sessionTitle,
                      targetLabel: target.proc.command,
                    })
                  }
                />
                {!isZombie ? (
                  <QuietButton
                    label={stopVerb}
                    tone={target.isLingering ? "danger" : "default"}
                    disabled={stopping}
                    colors={colors}
                    onPress={() => onStop(target)}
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
      title="Investigate with agent?"
      icon={<Icon name="Search" size={18} color={colors.foreground} />}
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
                    backgroundColor: colors.surface1,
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
                        <Pressable
                          key={option.value || "__default__"}
                          accessibilityRole="button"
                          onPress={() => onSelectProvider(option.value)}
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
                                borderTopWidth: idx > 0 ? 1 : 0,
                                borderTopColor: colors.border,
                                backgroundColor:
                                  isSelected || pressed ? colors.surface2 : "transparent",
                              }}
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
                            </View>
                          )}
                        </Pressable>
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
              label={`${gracefulStop ? "Stop" : "End"} ${idleProcesses.length} idle`}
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
  const choices = target ? buildWhitelistChoices(target.proc) : [];
  const [selectedId, setSelectedId] = useState<string>("");

  useEffect(() => {
    setSelectedId(choices[0]?.id ?? "");
  }, [target?.proc.pid, target?.proc.startedAtMs]);

  const activeChoice = choices.find((c) => c.id === selectedId) ?? choices[0] ?? null;

  return (
    <Modal
      title="Whitelist Process"
      icon={<Icon name="ShieldCheck" size={18} color={colors.foreground} />}
      open={target !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Modal.Content>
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
                  Added to whitelist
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
                      Edit Whitelist in Settings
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
                      onPress={() => setSelectedId(choice.id)}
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
