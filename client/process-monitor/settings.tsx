import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { splitPatternLines } from "../../shared/format";
import {
  DEFAULT_HOGWATCHER_SETTINGS,
  type HogwatcherSettingsValues,
  type SelectOption,
  hogwatcherSettings,
} from "../../shared/process-monitor";
import { MONO_FONT } from "../ui/mono";
import { QuietButton } from "./components";
import { useInvestigatorOptions } from "./use-snapshot";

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

function formatLineCount(count: number, emptyLabel = "No patterns"): string {
  if (count === 0) return emptyLabel;
  return count === 1 ? "1 line" : `${count} lines`;
}

function formatInstructionsSummary(raw: string): string {
  const lines = splitPatternLines(raw);
  if (lines.length === 0) return "None";
  if (lines.length > 1) return `${lines.length} lines`;
  const single = lines[0]!;
  return single.length > 52 ? `${single.slice(0, 51)}...` : single;
}

function providerPrefix(spec: string): string {
  const idx = spec.indexOf("/");
  return idx === -1 ? spec : spec.slice(0, idx);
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

const EMPTY_INVESTIGATOR_CATALOG: NonNullable<
  ReturnType<typeof useInvestigatorOptions>["data"]
> = {
  defaultProvider: "",
  autoModelLabel: null,
  options: [],
  modesByProvider: {},
  defaultModeByProvider: {},
};

export function HogwatcherSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(hogwatcherSettings);
  const optionsQuery = useInvestigatorOptions();
  const toast = useToast();

  const [editingField, setEditingField] = useState<ModalEditorField | null>(null);
  const [modalDraft, setModalDraft] = useState("");
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const readyValues = settings.status === "ready" ? settings.values : null;
  const values = readyValues ?? DEFAULT_HOGWATCHER_SETTINGS;

  const allowStalePatternsRef = useRef(values.allowStalePatterns);
  allowStalePatternsRef.current = values.allowStalePatterns;

  const saveError = settings.status === "ready" ? settings.saveError : null;
  useEffect(() => {
    if (saveError) toast.error(saveError);
  }, [saveError, toast]);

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

  const catalog = optionsQuery.data ?? EMPTY_INVESTIGATOR_CATALOG;

  const effectiveModelEntry = useMemo(() => {
    if (values.provider) {
      return catalog.options.find((o) => o.value === values.provider) ?? null;
    }
    if (catalog.autoModelLabel) {
      return (
        catalog.options.find((o) => o.label === catalog.autoModelLabel) ??
        catalog.options[0] ??
        null
      );
    }
    return catalog.options[0] ?? null;
  }, [catalog.options, catalog.autoModelLabel, values.provider]);

  const modelOptions = useMemo<SelectOption[]>(() => {
    const autoLabel = catalog.autoModelLabel ? `Auto (${catalog.autoModelLabel})` : "Auto";
    const base: SelectOption[] = [{ value: "", label: autoLabel }];
    for (const opt of catalog.options) {
      base.push({ value: opt.value, label: opt.label });
    }
    if (values.provider && !base.some((o) => o.value === values.provider)) {
      base.push({ value: values.provider, label: values.provider });
    }
    return base;
  }, [catalog.options, catalog.autoModelLabel, values.provider]);

  const modeOptions = useMemo<SelectOption[]>(() => {
    const providerKey = effectiveModelEntry?.provider ?? providerPrefix(values.provider);
    const dynamicModes = providerKey ? catalog.modesByProvider[providerKey] : undefined;
    const defaultModeLabel = providerKey ? catalog.defaultModeByProvider[providerKey] : undefined;
    const list = dynamicModes && dynamicModes.length > 0 ? dynamicModes : FALLBACK_MODE_OPTIONS;
    const defaultLabel = defaultModeLabel ? `Default (${defaultModeLabel})` : "Default";
    const base: SelectOption[] = [{ value: "", label: defaultLabel }, ...list];
    if (values.modeId && !base.some((o) => o.value === values.modeId)) {
      base.push({ value: values.modeId, label: values.modeId });
    }
    return base;
  }, [
    catalog.modesByProvider,
    catalog.defaultModeByProvider,
    effectiveModelEntry,
    values.provider,
    values.modeId,
  ]);

  const thinkingOptions = useMemo<SelectOption[]>(() => {
    const dynamicThinking = effectiveModelEntry?.thinkingOptions;
    const defaultThinkingLabel = effectiveModelEntry?.defaultThinkingLabel;
    const list =
      dynamicThinking && dynamicThinking.length > 0 ? dynamicThinking : FALLBACK_THINKING_OPTIONS;
    const defaultLabel = defaultThinkingLabel ? `Default (${defaultThinkingLabel})` : "Default";
    const base: SelectOption[] = [{ value: "", label: defaultLabel }, ...list];
    if (values.thinkingOptionId && !base.some((o) => o.value === values.thinkingOptionId)) {
      base.push({ value: values.thinkingOptionId, label: values.thinkingOptionId });
    }
    return base;
  }, [effectiveModelEntry, values.thinkingOptionId]);

  if (settings.status === "loading" || (optionsQuery.isLoading && !optionsQuery.data)) {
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

  async function savePatch(patch: Partial<HogwatcherSettingsValues>, showToast = false) {
    if (settings.status !== "ready") return false;
    const merged: HogwatcherSettingsValues = {
      ...settings.values,
      ...patch,
    };
    const ok = await settings.save(
      {
        ...merged,
        provider: merged.provider.trim(),
        modeId: merged.modeId.trim(),
        thinkingOptionId: merged.thinkingOptionId.trim(),
        extraInstructions: merged.extraInstructions.trim(),
        ignorePatterns: splitPatternLines(merged.ignorePatterns).join("\n"),
        allowStalePatterns: splitPatternLines(merged.allowStalePatterns).join("\n"),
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
    setModalDraft(values[field]);
  }

  async function handleSaveModal() {
    if (!editingField) return;
    const ok = await savePatch({ [editingField]: modalDraft }, true);
    if (ok) setEditingField(null);
  }

  async function handleConfirmReset() {
    setConfirmResetOpen(false);
    const ok = await settings.reset();
    if (ok) toast.show("Reset to defaults", { variant: "success" });
  }

  function handleModelChange(next: string) {
    const nextEntry = next
      ? catalog.options.find((o) => o.value === next) ?? null
      : catalog.autoModelLabel
        ? catalog.options.find((o) => o.label === catalog.autoModelLabel) ??
          catalog.options[0] ??
          null
        : catalog.options[0] ?? null;
    const nextProviderKey = nextEntry?.provider ?? providerPrefix(next);
    const validModes =
      nextProviderKey && catalog.modesByProvider[nextProviderKey]?.length
        ? catalog.modesByProvider[nextProviderKey]!
        : FALLBACK_MODE_OPTIONS;
    const validThinking =
      nextEntry?.thinkingOptions && nextEntry.thinkingOptions.length > 0
        ? nextEntry.thinkingOptions
        : FALLBACK_THINKING_OPTIONS;

    const patch: Partial<HogwatcherSettingsValues> = { provider: next };
    if (values.modeId && !validModes.some((m) => m.value === values.modeId)) {
      patch.modeId = "";
    }
    if (values.thinkingOptionId && !validThinking.some((t) => t.value === values.thinkingOptionId)) {
      patch.thinkingOptionId = "";
    }
    void savePatch(patch);
  }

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
    ? "my-dev-server port:3000\ncloud_sql_proxy"
    : "Check if any open PR or local dev server relies on this process.";

  return (
    <View style={{ gap: 20 }}>
      <SettingsSection title="Monitoring">
        <SettingsCard>
          <SettingsSelect
            label="Idle threshold"
            value={String(values.staleIdleMinutes)}
            options={IDLE_THRESHOLD_OPTIONS}
            disabled={settings.saving}
            onValueChange={(next) => {
              const n = Number(next);
              void savePatch({ staleIdleMinutes: Number.isFinite(n) ? n : 60 });
            }}
          />
          <SettingsAction
            label="Never flag as idle or residual"
            hint={`${formatLineCount(splitPatternLines(values.allowStalePatterns).length)} · Kept visible for CPU and memory, never flagged or bulk-stopped.`}
            actionLabel="Edit"
            disabled={settings.saving}
            onPress={() => openModalEditor("allowStalePatterns")}
          />
          <SettingsAction
            label="Hide completely"
            hint={`${formatLineCount(splitPatternLines(values.ignorePatterns).length)} · Excluded from lists, totals, and workspace badges.`}
            actionLabel="Edit"
            disabled={settings.saving}
            onPress={() => openModalEditor("ignorePatterns")}
          />
          <SettingsSwitch
            label="Show usage on workspace rows"
            hint="Lingering warnings stay visible. Visibility updates every 3 minutes to keep sidebar height stable."
            value={values.showWorkspaceMemoryBadge}
            disabled={settings.saving}
            onValueChange={(next) => void savePatch({ showWorkspaceMemoryBadge: next })}
          />
          {values.showWorkspaceMemoryBadge ? (
            <>
              <SettingsSelect
                label="Memory threshold"
                value={String(values.workspaceBadgeMinMemoryMb)}
                options={BADGE_MEMORY_OPTIONS}
                disabled={settings.saving}
                onValueChange={(next) => {
                  const n = Number(next);
                  void savePatch({ workspaceBadgeMinMemoryMb: Number.isFinite(n) ? n : 50 });
                }}
              />
              <SettingsSelect
                label="CPU threshold"
                value={String(values.workspaceBadgeMinCpuPercent)}
                options={BADGE_CPU_OPTIONS}
                disabled={settings.saving}
                onValueChange={(next) => {
                  const n = Number(next);
                  void savePatch({ workspaceBadgeMinCpuPercent: Number.isFinite(n) ? n : 10 });
                }}
              />
            </>
          ) : null}
          <SettingsSwitch
            label="Expose process tool to agents"
            hint="Adds hogwatcher_processes to interactive agents for read-only, workspace-scoped lookup."
            value={values.enableAgentTool}
            disabled={settings.saving}
            onValueChange={(next) => void savePatch({ enableAgentTool: next })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Investigator agent">
        <SettingsCard>
          <SettingsSelect
            label="Model"
            value={values.provider}
            options={modelOptions}
            disabled={settings.saving}
            onValueChange={handleModelChange}
          />
          <SettingsSelect
            label="Mode"
            value={values.modeId}
            options={modeOptions}
            disabled={settings.saving}
            onValueChange={(next) => void savePatch({ modeId: next })}
          />
          <SettingsSelect
            label="Thinking"
            value={values.thinkingOptionId}
            options={thinkingOptions}
            disabled={settings.saving}
            onValueChange={(next) => void savePatch({ thinkingOptionId: next })}
          />
          <SettingsAction
            label="Extra instructions"
            hint={formatInstructionsSummary(values.extraInstructions)}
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
                  ? formatLineCount(splitPatternLines(modalDraft).length)
                  : formatLineCount(splitPatternLines(modalDraft).length, "Empty")}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <QuietButton
                  label="Cancel"
                  size="md"
                  disabled={settings.saving}
                  colors={colors}
                  onPress={() => setEditingField(null)}
                />
                <QuietButton
                  label={settings.saving ? "Saving..." : "Save"}
                  size="md"
                  disabled={settings.saving}
                  colors={colors}
                  onPress={() => void handleSaveModal()}
                />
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
              <QuietButton
                label="Cancel"
                size="md"
                colors={colors}
                onPress={() => setConfirmResetOpen(false)}
              />
              <QuietButton
                label="Reset settings"
                tone="danger"
                size="md"
                disabled={settings.saving}
                colors={colors}
                onPress={() => void handleConfirmReset()}
              />
            </View>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
