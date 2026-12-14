import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type InvestigatorOption,
  type SelectOption,
  hogwatcherSettings,
  processInvestigatorOptionsRpc,
} from "../../shared/process-monitor";
import { MONO_FONT } from "../ui/mono";

const IDLE_THRESHOLD_OPTIONS: readonly SelectOption[] = [
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "120", label: "2 hours" },
  { value: "240", label: "4 hours" },
  { value: "480", label: "8 hours" },
  { value: "0", label: "Off" },
];

const BADGE_MEMORY_OPTIONS: readonly SelectOption[] = [
  { value: "0", label: "Always" },
  { value: "10", label: "10 MB+" },
  { value: "50", label: "50 MB+" },
  { value: "100", label: "100 MB+" },
  { value: "250", label: "250 MB+" },
  { value: "500", label: "500 MB+" },
  { value: "-1", label: "Off" },
];

const BADGE_CPU_OPTIONS: readonly SelectOption[] = [
  { value: "0", label: "Always" },
  { value: "5", label: "5%+" },
  { value: "10", label: "10%+" },
  { value: "25", label: "25%+" },
  { value: "50", label: "50%+" },
  { value: "100", label: "100%+" },
  { value: "-1", label: "Off" },
];

const FALLBACK_MODE_OPTIONS: readonly SelectOption[] = [
  { value: "plan", label: "Plan" },
  { value: "read-only", label: "Read-only" },
];

const FALLBACK_THINKING_OPTIONS: readonly SelectOption[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

function countNonEmptyLines(raw: string): number {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0).length;
}

function formatLineCount(count: number, emptyLabel = "No patterns"): string {
  if (count === 0) return emptyLabel;
  return count === 1 ? "1 line" : `${count} lines`;
}

function formatInstructionsSummary(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "None";
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > 1) return `${lines.length} lines`;
  const single = lines[0]!;
  return single.length > 52 ? `${single.slice(0, 51)}...` : single;
}

function InfoTooltip({
  tooltip,
  open,
  onOpenChange,
  placement = "below",
  colors,
}: {
  tooltip: string;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  placement?: "below" | "above";
  colors: PluginSurfaceProps["theme"]["colors"];
}) {
  return (
    <View style={{ position: "relative" }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tooltip}
        onHoverIn={() => onOpenChange(true)}
        onHoverOut={() => onOpenChange(false)}
        onPress={() => onOpenChange(!open)}
        style={{ padding: 2 }}
      >
        <Icon name="Info" size={12} color={colors.foregroundMuted} />
      </Pressable>
      {open ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            ...(placement === "above" ? { bottom: 20 } : { top: 20 }),
            left: 0,
            minWidth: 230,
            maxWidth: 290,
            paddingHorizontal: 9,
            paddingVertical: 6,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            zIndex: 40,
          }}
        >
          <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{tooltip}</Text>
        </View>
      ) : null}
    </View>
  );
}

function SettingsActionWithTip({
  label,
  hint,
  tooltip,
  actionLabel,
  disabled,
  colors,
  onPress,
}: {
  label: string;
  hint: string;
  tooltip: string;
  actionLabel: string;
  disabled?: boolean;
  colors: PluginSurfaceProps["theme"]["colors"];
  onPress: () => void;
}) {
  const [tipOpen, setTipOpen] = useState(false);

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        zIndex: tipOpen ? 20 : 1,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "500" }}>
            {label}
          </Text>
          <InfoTooltip
            tooltip={tooltip}
            open={tipOpen}
            onOpenChange={setTipOpen}
            colors={colors}
          />
        </View>
        <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{hint}</Text>
      </View>

      <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}>
        {({ pressed }) => (
          <View
            style={{
              paddingVertical: 5,
              paddingHorizontal: 12,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface2,
              opacity: disabled ? 0.45 : pressed ? 0.72 : 1,
            }}
          >
            <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>
              {actionLabel}
            </Text>
          </View>
        )}
      </Pressable>
    </View>
  );
}

function SettingsSwitchRow({
  label,
  hint,
  tooltip,
  tooltipPlacement = "below",
  value,
  disabled,
  colors,
  onValueChange,
}: {
  label: string;
  hint?: ReactNode;
  tooltip?: string;
  tooltipPlacement?: "below" | "above";
  value: boolean;
  disabled?: boolean;
  colors: PluginSurfaceProps["theme"]["colors"];
  onValueChange: (next: boolean) => void;
}) {
  const [tipOpen, setTipOpen] = useState(false);

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        zIndex: tipOpen ? 20 : 1,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "500" }}>
            {label}
          </Text>
          {tooltip ? (
            <InfoTooltip
              tooltip={tooltip}
              open={tipOpen}
              onOpenChange={setTipOpen}
              placement={tooltipPlacement}
              colors={colors}
            />
          ) : null}
        </View>
        {typeof hint === "string" ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{hint}</Text>
        ) : (
          hint
        )}
      </View>

      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={label}
        accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
        disabled={disabled}
        onPress={() => onValueChange(!value)}
      >
        {({ pressed }) => (
          <View
            style={{
              width: 36,
              height: 20,
              borderRadius: 10,
              borderWidth: value ? 0 : 1,
              borderColor: colors.border,
              backgroundColor: value ? colors.accent : colors.surface2,
              paddingHorizontal: 2,
              justifyContent: "center",
              alignItems: value ? "flex-end" : "flex-start",
              opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
            }}
          >
            <View
              style={{
                width: 16,
                height: 16,
                borderRadius: 8,
                backgroundColor: value ? colors.accentForeground : colors.foregroundMuted,
              }}
            />
          </View>
        )}
      </Pressable>
    </View>
  );
}

type ModalEditorField = "allowStalePatterns" | "ignorePatterns" | "extraInstructions";

let pendingOpenWhitelistEditor = false;
const whitelistEditorListeners: Array<() => void> = [];

/**
 * Signals the Hogwatcher settings screen to open the whitelist (`allowStalePatterns`) editor modal
 * immediately upon mounting (or right away if already mounted).
 */
export function requestOpenWhitelistEditor(): void {
  pendingOpenWhitelistEditor = true;
  for (const listener of whitelistEditorListeners) {
    listener();
  }
}

export function HogwatcherSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(hogwatcherSettings);
  const fetchOptions = useRpc(processInvestigatorOptionsRpc);
  const fetchOptionsRef = useRef(fetchOptions);
  fetchOptionsRef.current = fetchOptions;
  const toast = useToast();

  const [provider, setProvider] = useState("");
  const [modeId, setModeId] = useState("");
  const [thinkingOptionId, setThinkingOptionId] = useState("medium");
  const [extraInstructions, setExtraInstructions] = useState("");
  const [ignorePatterns, setIgnorePatterns] = useState("");
  const [allowStalePatterns, setAllowStalePatterns] = useState("");
  const [staleIdleMinutes, setStaleIdleMinutes] = useState("60");
  const [showWorkspaceMemoryBadge, setShowWorkspaceMemoryBadge] = useState(true);
  const [badgeMinMemoryMb, setBadgeMinMemoryMb] = useState("50");
  const [badgeMinCpuPercent, setBadgeMinCpuPercent] = useState("10");
  const [enableAgentTool, setEnableAgentTool] = useState(false);

  const [editingField, setEditingField] = useState<ModalEditorField | null>(null);
  const [modalDraft, setModalDraft] = useState("");
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalog, setCatalog] = useState<{
    autoModelLabel: string | null;
    options: InvestigatorOption[];
    modesByProvider: Record<string, SelectOption[]>;
    defaultModeByProvider: Record<string, string>;
  }>({ autoModelLabel: null, options: [], modesByProvider: {}, defaultModeByProvider: {} });

  useEffect(() => {
    let active = true;
    void fetchOptionsRef
      .current({})
      .then((res) => {
        if (!active) return;
        setCatalog({
          autoModelLabel: res.autoModelLabel,
          options: res.options,
          modesByProvider: res.modesByProvider,
          defaultModeByProvider: res.defaultModeByProvider,
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCatalogLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const readyRevision = settings.status === "ready" ? settings.revision : "";
  useEffect(() => {
    if (settings.status !== "ready") return;
    setProvider(settings.values.provider);
    setModeId(settings.values.modeId);
    setThinkingOptionId(settings.values.thinkingOptionId);
    setExtraInstructions(settings.values.extraInstructions);
    setIgnorePatterns(settings.values.ignorePatterns);
    setAllowStalePatterns(settings.values.allowStalePatterns);
    if (pendingOpenWhitelistEditor) {
      pendingOpenWhitelistEditor = false;
      setEditingField("allowStalePatterns");
      setModalDraft(settings.values.allowStalePatterns);
    }
    setStaleIdleMinutes(String(settings.values.staleIdleMinutes));
    setShowWorkspaceMemoryBadge(settings.values.showWorkspaceMemoryBadge);
    setBadgeMinMemoryMb(String(settings.values.workspaceBadgeMinMemoryMb));
    setBadgeMinCpuPercent(String(settings.values.workspaceBadgeMinCpuPercent));
    setEnableAgentTool(settings.values.enableAgentTool);
  }, [settings.status, readyRevision]);

  const saveError = settings.status === "ready" ? settings.saveError : null;
  useEffect(() => {
    if (saveError) toast.error(saveError);
  }, [saveError, toast]);

  const effectiveModelEntry = useMemo(() => {
    if (provider) {
      return catalog.options.find((o) => o.value === provider) ?? null;
    }
    if (catalog.autoModelLabel) {
      return (
        catalog.options.find((o) => o.label === catalog.autoModelLabel) ??
        catalog.options[0] ??
        null
      );
    }
    return catalog.options[0] ?? null;
  }, [catalog.options, catalog.autoModelLabel, provider]);

  const modelOptions = useMemo<SelectOption[]>(() => {
    const autoLabel = catalog.autoModelLabel ? `Auto (${catalog.autoModelLabel})` : "Auto";
    const base: SelectOption[] = [{ value: "", label: autoLabel }];
    for (const opt of catalog.options) {
      base.push({ value: opt.value, label: opt.label });
    }
    if (provider && !base.some((o) => o.value === provider)) {
      base.push({ value: provider, label: provider });
    }
    return base;
  }, [catalog.options, catalog.autoModelLabel, provider]);

  const modeOptions = useMemo<SelectOption[]>(() => {
    const providerKey =
      effectiveModelEntry?.provider ??
      (provider.includes("/") ? provider.split("/")[0]! : provider);
    const dynamicModes = providerKey ? catalog.modesByProvider[providerKey] : undefined;
    const defaultModeLabel = providerKey ? catalog.defaultModeByProvider[providerKey] : undefined;
    const list = dynamicModes && dynamicModes.length > 0 ? dynamicModes : FALLBACK_MODE_OPTIONS;
    const defaultLabel = defaultModeLabel ? `Default (${defaultModeLabel})` : "Default";
    const base: SelectOption[] = [{ value: "", label: defaultLabel }, ...list];
    if (modeId && !base.some((o) => o.value === modeId)) {
      base.push({ value: modeId, label: modeId });
    }
    return base;
  }, [
    catalog.modesByProvider,
    catalog.defaultModeByProvider,
    effectiveModelEntry,
    provider,
    modeId,
  ]);

  const thinkingOptions = useMemo<SelectOption[]>(() => {
    const dynamicThinking = effectiveModelEntry?.thinkingOptions;
    const defaultThinkingLabel = effectiveModelEntry?.defaultThinkingLabel;
    const list =
      dynamicThinking && dynamicThinking.length > 0 ? dynamicThinking : FALLBACK_THINKING_OPTIONS;
    const defaultLabel = defaultThinkingLabel ? `Default (${defaultThinkingLabel})` : "Default";
    const base: SelectOption[] = [{ value: "", label: defaultLabel }, ...list];
    if (thinkingOptionId && !base.some((o) => o.value === thinkingOptionId)) {
      base.push({ value: thinkingOptionId, label: thinkingOptionId });
    }
    return base;
  }, [effectiveModelEntry, thinkingOptionId]);

  if (settings.status === "loading" || !catalogLoaded) {
    return (
      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
          Loading settings...
        </Text>
      </View>
    );
  }

  if (settings.status === "error" || settings.status === "invalid") {
    return (
      <View style={{ padding: 16, gap: 10 }}>
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{settings.error}</Text>
        <SettingsAction
          label="Reset settings"
          actionLabel="Reset"
          onPress={() => void settings.reset()}
        />
      </View>
    );
  }

  const revision = settings.revision;
  const parsedIdleMinutes = Number(staleIdleMinutes);
  const effectiveIdleMinutes = Number.isFinite(parsedIdleMinutes) ? parsedIdleMinutes : 60;
  const parsedMinMemMb = Number(badgeMinMemoryMb);
  const effectiveMinMemMb = Number.isFinite(parsedMinMemMb) ? parsedMinMemMb : 50;
  const parsedMinCpuPct = Number(badgeMinCpuPercent);
  const effectiveMinCpuPct = Number.isFinite(parsedMinCpuPct) ? parsedMinCpuPct : 10;

  async function savePatch(
    patch: Partial<{
      provider: string;
      modeId: string;
      thinkingOptionId: string;
      extraInstructions: string;
      ignorePatterns: string;
      allowStalePatterns: string;
      staleIdleMinutes: number;
      showWorkspaceMemoryBadge: boolean;
      workspaceBadgeMinMemoryMb: number;
      workspaceBadgeMinCpuPercent: number;
      enableAgentTool: boolean;
    }>,
    showToast = false,
  ) {
    const normalizeLines = (raw: string) =>
      raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .join("\n");

    const ok = await settings.save(
      {
        provider: (patch.provider ?? provider).trim(),
        modeId: (patch.modeId ?? modeId).trim(),
        thinkingOptionId: (patch.thinkingOptionId ?? thinkingOptionId).trim(),
        extraInstructions: (patch.extraInstructions ?? extraInstructions).trim(),
        ignorePatterns: normalizeLines(patch.ignorePatterns ?? ignorePatterns),
        allowStalePatterns: normalizeLines(patch.allowStalePatterns ?? allowStalePatterns),
        staleIdleMinutes: patch.staleIdleMinutes ?? effectiveIdleMinutes,
        showWorkspaceMemoryBadge: patch.showWorkspaceMemoryBadge ?? showWorkspaceMemoryBadge,
        workspaceBadgeMinMemoryMb: patch.workspaceBadgeMinMemoryMb ?? effectiveMinMemMb,
        workspaceBadgeMinCpuPercent: patch.workspaceBadgeMinCpuPercent ?? effectiveMinCpuPct,
        enableAgentTool: patch.enableAgentTool ?? enableAgentTool,
      },
      revision,
    );
    if (ok && showToast) {
      toast.show("Saved settings", { variant: "success" });
    }
    return ok;
  }

  function openModalEditor(field: ModalEditorField) {
    setEditingField(field);
    if (field === "allowStalePatterns") setModalDraft(allowStalePatterns);
    else if (field === "ignorePatterns") setModalDraft(ignorePatterns);
    else setModalDraft(extraInstructions);
  }

  async function handleSaveModal() {
    if (!editingField) return;
    if (editingField === "allowStalePatterns") {
      setAllowStalePatterns(modalDraft);
      const ok = await savePatch({ allowStalePatterns: modalDraft }, true);
      if (ok) setEditingField(null);
    } else if (editingField === "ignorePatterns") {
      setIgnorePatterns(modalDraft);
      const ok = await savePatch({ ignorePatterns: modalDraft }, true);
      if (ok) setEditingField(null);
    } else {
      setExtraInstructions(modalDraft);
      const ok = await savePatch({ extraInstructions: modalDraft }, true);
      if (ok) setEditingField(null);
    }
  }

  async function handleConfirmReset() {
    setConfirmResetOpen(false);
    const ok = await settings.reset();
    if (ok) toast.show("Reset to defaults", { variant: "success" });
  }

  const allowStalePatternsRef = useRef(allowStalePatterns);
  allowStalePatternsRef.current = allowStalePatterns;

  useEffect(() => {
    const onRequest = () => {
      if (!pendingOpenWhitelistEditor) return;
      if (settings.status !== "ready") return;
      pendingOpenWhitelistEditor = false;
      setEditingField("allowStalePatterns");
      setModalDraft(allowStalePatternsRef.current);
    };
    whitelistEditorListeners.push(onRequest);
    onRequest();
    return () => {
      const idx = whitelistEditorListeners.indexOf(onRequest);
      if (idx !== -1) whitelistEditorListeners.splice(idx, 1);
    };
  }, [settings.status]);

  const { colors } = theme;
  const isPatternModal =
    editingField === "allowStalePatterns" || editingField === "ignorePatterns";
  const modalTitle =
    editingField === "allowStalePatterns"
      ? "Never flag as idle or residual"
      : editingField === "ignorePatterns"
        ? "Hide matching processes"
        : "Extra instructions";
  const modalDescription = isPatternModal
    ? "One substring or /regex/ per line. Optional port:<n> qualifier (e.g. my-app port:4317)."
    : "Appended to the prompt whenever you start an investigator agent.";
  const modalPlaceholder = isPatternModal
    ? "secret-lease _serve\ncloud_sql_proxy"
    : "Check if any open PR or local dev server relies on this process.";

  return (
    <View style={{ gap: 20 }}>
      <SettingsSection title="Monitoring">
        <SettingsCard>
          <SettingsSelect
            label="Idle threshold"
            value={staleIdleMinutes}
            options={IDLE_THRESHOLD_OPTIONS}
            disabled={settings.saving}
            onValueChange={(next) => {
              setStaleIdleMinutes(next);
              const n = Number(next);
              void savePatch({ staleIdleMinutes: Number.isFinite(n) ? n : 60 });
            }}
          />
          <SettingsActionWithTip
            label="Never flag as idle or residual"
            hint={formatLineCount(countNonEmptyLines(allowStalePatterns))}
            tooltip="Kept visible for CPU and memory, never flagged or bulk-stopped."
            actionLabel="Edit"
            disabled={settings.saving}
            colors={colors}
            onPress={() => openModalEditor("allowStalePatterns")}
          />
          <SettingsActionWithTip
            label="Hide completely"
            hint={formatLineCount(countNonEmptyLines(ignorePatterns))}
            tooltip="Excluded from process lists, totals, and workspace badges."
            actionLabel="Edit"
            disabled={settings.saving}
            colors={colors}
            onPress={() => openModalEditor("ignorePatterns")}
          />
          <SettingsSwitchRow
            label="Show usage on workspace rows"
            hint={
              <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                  Lingering warnings stay visible
                </Text>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 6,
                    paddingVertical: 1,
                    borderRadius: 4,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.surface0,
                  }}
                >
                  <Icon name="AlertTriangle" size={11} color={colors.statusWarning} />
                  <Text style={{ color: colors.statusWarning, fontSize: 11, fontWeight: "500" }}>
                    1 lingering
                  </Text>
                </View>
              </View>
            }
            tooltip="Row visibility updates every 3 minutes to keep sidebar height stable."
            value={showWorkspaceMemoryBadge}
            disabled={settings.saving}
            colors={colors}
            onValueChange={(next) => {
              setShowWorkspaceMemoryBadge(next);
              void savePatch({ showWorkspaceMemoryBadge: next });
            }}
          />
          {showWorkspaceMemoryBadge ? (
            <>
              <SettingsSelect
                label="Memory threshold"
                value={badgeMinMemoryMb}
                options={BADGE_MEMORY_OPTIONS}
                disabled={settings.saving}
                onValueChange={(next) => {
                  setBadgeMinMemoryMb(next);
                  const n = Number(next);
                  void savePatch({ workspaceBadgeMinMemoryMb: Number.isFinite(n) ? n : 50 });
                }}
              />
              <SettingsSelect
                label="CPU threshold"
                value={badgeMinCpuPercent}
                options={BADGE_CPU_OPTIONS}
                disabled={settings.saving}
                onValueChange={(next) => {
                  setBadgeMinCpuPercent(next);
                  const n = Number(next);
                  void savePatch({ workspaceBadgeMinCpuPercent: Number.isFinite(n) ? n : 10 });
                }}
              />
            </>
          ) : null}
          <SettingsSwitchRow
            label="Expose process tool to agents"
            hint="Adds hogwatcher_processes to interactive agents"
            tooltip="Read-only lookup for CPU, memory, and residual processes (workspace-scoped by default)."
            tooltipPlacement="above"
            value={enableAgentTool}
            disabled={settings.saving}
            colors={colors}
            onValueChange={(next) => {
              setEnableAgentTool(next);
              void savePatch({ enableAgentTool: next });
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Investigator agent">
        <SettingsCard>
          <SettingsSelect
            label="Model"
            value={provider}
            options={modelOptions}
            disabled={settings.saving}
            onValueChange={(next) => {
              setProvider(next);
              void savePatch({ provider: next });
            }}
          />
          <SettingsSelect
            label="Mode"
            value={modeId}
            options={modeOptions}
            disabled={settings.saving}
            onValueChange={(next) => {
              setModeId(next);
              void savePatch({ modeId: next });
            }}
          />
          <SettingsSelect
            label="Thinking"
            value={thinkingOptionId}
            options={thinkingOptions}
            disabled={settings.saving}
            onValueChange={(next) => {
              setThinkingOptionId(next);
              void savePatch({ thinkingOptionId: next });
            }}
          />
          <SettingsAction
            label="Extra instructions"
            hint={formatInstructionsSummary(extraInstructions)}
            actionLabel="Edit"
            disabled={settings.saving}
            onPress={() => openModalEditor("extraInstructions")}
          />
        </SettingsCard>
      </SettingsSection>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-start",
          paddingHorizontal: 4,
        }}
      >
        <Pressable
          accessibilityRole="button"
          disabled={settings.saving}
          onPress={() => setConfirmResetOpen(true)}
        >
          {({ pressed }) => (
            <Text
              style={{
                color: colors.foregroundMuted,
                fontSize: 12,
                opacity: settings.saving ? 0.45 : pressed ? 0.7 : 1,
              }}
            >
              Reset defaults
            </Text>
          )}
        </Pressable>
      </View>

      <Modal
        title={modalTitle}
        icon={
          <Icon
            name={isPatternModal ? "ListFilter" : "FileText"}
            size={18}
            color={colors.foreground}
          />
        }
        open={editingField !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setEditingField(null);
        }}
      >
        <Modal.Content scrollable>
          <View style={{ gap: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{modalDescription}</Text>
            <TextInput
              multiline
              numberOfLines={8}
              value={modalDraft}
              onChangeText={setModalDraft}
              placeholder={modalPlaceholder}
              placeholderTextColor={colors.foregroundMuted}
              autoCapitalize={isPatternModal ? "none" : "sentences"}
              autoCorrect={!isPatternModal}
              style={{
                minHeight: 160,
                padding: 10,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface1,
                color: colors.foreground,
                fontSize: 12,
                fontFamily: isPatternModal ? MONO_FONT : undefined,
                textAlignVertical: "top",
              }}
            />
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingTop: 2,
              }}
            >
              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                {isPatternModal
                  ? formatLineCount(countNonEmptyLines(modalDraft))
                  : formatLineCount(countNonEmptyLines(modalDraft), "Empty")}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Pressable
                  accessibilityRole="button"
                  disabled={settings.saving}
                  onPress={() => setEditingField(null)}
                >
                  {({ pressed }) => (
                    <View
                      style={{
                        paddingVertical: 5,
                        paddingHorizontal: 11,
                        borderRadius: 6,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface2,
                        opacity: pressed ? 0.72 : 1,
                      }}
                    >
                      <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>
                        Cancel
                      </Text>
                    </View>
                  )}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={settings.saving}
                  onPress={() => void handleSaveModal()}
                >
                  {({ pressed }) => (
                    <View
                      style={{
                        paddingVertical: 5,
                        paddingHorizontal: 12,
                        borderRadius: 6,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface2,
                        opacity: settings.saving ? 0.45 : pressed ? 0.72 : 1,
                      }}
                    >
                      <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>
                        {settings.saving ? "Saving..." : "Save"}
                      </Text>
                    </View>
                  )}
                </Pressable>
              </View>
            </View>
          </View>
        </Modal.Content>
      </Modal>

      <Modal
        title="Reset settings?"
        icon={<Icon name="AlertTriangle" size={18} color={colors.statusWarning} />}
        open={confirmResetOpen}
        onOpenChange={setConfirmResetOpen}
      >
        <Modal.Content scrollable>
          <View style={{ gap: 14 }}>
            <Text style={{ color: colors.foreground, fontSize: 13 }}>
              Restores Hogwatcher settings and custom pattern lists to defaults.
            </Text>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 8,
              }}
            >
              <Pressable accessibilityRole="button" onPress={() => setConfirmResetOpen(false)}>
                {({ pressed }) => (
                  <View
                    style={{
                      paddingVertical: 5,
                      paddingHorizontal: 11,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface2,
                      opacity: pressed ? 0.72 : 1,
                    }}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>
                      Cancel
                    </Text>
                  </View>
                )}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={settings.saving}
                onPress={() => void handleConfirmReset()}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      paddingVertical: 5,
                      paddingHorizontal: 12,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: colors.statusDanger,
                      backgroundColor: colors.surface2,
                      opacity: settings.saving ? 0.45 : pressed ? 0.72 : 1,
                    }}
                  >
                    <Text
                      style={{ color: colors.statusDanger, fontSize: 12, fontWeight: "600" }}
                    >
                      Reset settings
                    </Text>
                  </View>
                )}
              </Pressable>
            </View>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
