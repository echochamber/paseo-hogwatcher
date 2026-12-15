import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { providerPrefix, splitPatternLines } from "../../shared/format";
import {
  DEFAULT_HOGWATCHER_SETTINGS,
  type HogwatcherSettingsValues,
  type SelectOption,
  hogwatcherSettings,
} from "../../shared/process-monitor";
import { MONO_FONT } from "../ui/mono";
import { QuietButton, type ThemeColors, pluralize } from "./components";
import { useInvestigatorOptions } from "./use-snapshot";

const IDLE_THRESHOLD_OPTIONS: readonly SelectOption[] = [
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "120", label: "2 hours" },
  { value: "240", label: "4 hours" },
  { value: "480", label: "8 hours" },
  { value: "0", label: "Off" },
];

export const BADGE_MEMORY_OPTIONS: readonly SelectOption[] = [
  { value: "0", label: "Always" },
  { value: "10", label: "10 MB+" },
  { value: "50", label: "50 MB+" },
  { value: "100", label: "100 MB+" },
  { value: "250", label: "250 MB+" },
  { value: "500", label: "500 MB+" },
  { value: "-1", label: "Off" },
];

export const BADGE_CPU_OPTIONS: readonly SelectOption[] = [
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

function formatCount(
  count: number,
  singular: string,
  plural: string,
  emptyLabel: string,
): string {
  return count === 0 ? emptyLabel : pluralize(count, singular, plural);
}

function formatInstructionsSummary(raw: string): string {
  const lines = splitPatternLines(raw);
  if (lines.length === 0) return "None";
  if (lines.length > 1) return pluralize(lines.length, "line", "lines");
  const single = lines[0]!;
  return single.length > 52 ? `${single.slice(0, 51)}...` : single;
}

type InvestigatorCatalog = NonNullable<ReturnType<typeof useInvestigatorOptions>["data"]>;

function findModelEntry(catalog: InvestigatorCatalog, provider: string) {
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
}

function resolveProviderOptions(
  catalog: InvestigatorCatalog,
  entry: ReturnType<typeof findModelEntry>,
  provider: string,
) {
  const providerKey = entry?.provider ?? providerPrefix(provider);
  const dynamicModes = providerKey ? catalog.modesByProvider[providerKey] : undefined;
  const modes =
    dynamicModes && dynamicModes.length > 0 ? dynamicModes : FALLBACK_MODE_OPTIONS;
  const defaultModeLabel = providerKey ? catalog.defaultModeByProvider[providerKey] : undefined;
  const dynamicThinking = entry?.thinkingOptions;
  const thinking =
    dynamicThinking && dynamicThinking.length > 0
      ? dynamicThinking
      : FALLBACK_THINKING_OPTIONS;
  const defaultThinkingLabel = entry?.defaultThinkingLabel;
  return { modes, defaultModeLabel, thinking, defaultThinkingLabel };
}

function SettingsValueActionRow({
  label,
  hint,
  valueText,
  disabled,
  colors,
  onPress,
}: {
  label: string;
  hint: string;
  valueText: string;
  disabled: boolean;
  colors: ThemeColors;
  onPress: () => void;
}) {
  return (
    <SettingsRow label={label} hint={hint}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text
          numberOfLines={1}
          style={{
            color: colors.foregroundMuted,
            fontSize: 12,
            fontVariant: ["tabular-nums"],
            maxWidth: 160,
          }}
        >
          {valueText}
        </Text>
        <QuietButton
          label="Edit"
          size="md"
          disabled={disabled}
          colors={colors}
          onPress={onPress}
        />
      </View>
    </SettingsRow>
  );
}

export function BadgeThresholdSelects({
  values,
  disabled,
  showHints = true,
  dividerColor,
  onChange,
}: {
  values: Pick<
    HogwatcherSettingsValues,
    "workspaceBadgeMinMemoryMb" | "workspaceBadgeMinCpuPercent"
  >;
  disabled: boolean;
  showHints?: boolean;
  dividerColor?: string;
  onChange: (
    patch: Partial<
      Pick<
        HogwatcherSettingsValues,
        "workspaceBadgeMinMemoryMb" | "workspaceBadgeMinCpuPercent"
      >
    >,
  ) => void;
}) {
  return (
    <>
      <SettingsSelect
        label="RAM threshold"
        hint={showHints ? "Minimum RAM before showing a workspace badge." : undefined}
        value={String(values.workspaceBadgeMinMemoryMb)}
        options={BADGE_MEMORY_OPTIONS}
        disabled={disabled}
        onValueChange={(next) => {
          const n = Number(next);
          onChange({
            workspaceBadgeMinMemoryMb: Number.isFinite(n)
              ? n
              : DEFAULT_HOGWATCHER_SETTINGS.workspaceBadgeMinMemoryMb,
          });
        }}
      />
      <View
        style={
          dividerColor ? { borderTopWidth: 1, borderTopColor: dividerColor } : undefined
        }
      >
        <SettingsSelect
          label="CPU threshold"
          hint={showHints ? "Minimum CPU before showing a workspace badge." : undefined}
          value={String(values.workspaceBadgeMinCpuPercent)}
          options={BADGE_CPU_OPTIONS}
          disabled={disabled}
          onValueChange={(next) => {
            const n = Number(next);
            onChange({
              workspaceBadgeMinCpuPercent: Number.isFinite(n)
                ? n
                : DEFAULT_HOGWATCHER_SETTINGS.workspaceBadgeMinCpuPercent,
            });
          }}
        />
      </View>
    </>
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

  const effectiveModelEntry = useMemo(
    () => findModelEntry(catalog, values.provider),
    [catalog, values.provider],
  );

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

  const resolvedOptions = useMemo(
    () => resolveProviderOptions(catalog, effectiveModelEntry, values.provider),
    [catalog, effectiveModelEntry, values.provider],
  );

  const modeOptions = useMemo<SelectOption[]>(() => {
    const defaultLabel = resolvedOptions.defaultModeLabel
      ? `Default (${resolvedOptions.defaultModeLabel})`
      : "Default";
    const base: SelectOption[] = [{ value: "", label: defaultLabel }, ...resolvedOptions.modes];
    if (values.modeId && !base.some((o) => o.value === values.modeId)) {
      base.push({ value: values.modeId, label: values.modeId });
    }
    return base;
  }, [resolvedOptions.modes, resolvedOptions.defaultModeLabel, values.modeId]);

  const thinkingOptions = useMemo<SelectOption[]>(() => {
    const defaultLabel = resolvedOptions.defaultThinkingLabel
      ? `Default (${resolvedOptions.defaultThinkingLabel})`
      : "Default";
    const base: SelectOption[] = [{ value: "", label: defaultLabel }, ...resolvedOptions.thinking];
    if (values.thinkingOptionId && !base.some((o) => o.value === values.thinkingOptionId)) {
      base.push({ value: values.thinkingOptionId, label: values.thinkingOptionId });
    }
    return base;
  }, [resolvedOptions.thinking, resolvedOptions.defaultThinkingLabel, values.thinkingOptionId]);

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
    const nextEntry = findModelEntry(catalog, next);
    const { modes: validModes, thinking: validThinking } = resolveProviderOptions(
      catalog,
      nextEntry,
      next,
    );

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
      ? "Allowlisted processes"
      : editingField === "ignorePatterns"
        ? "Hidden processes"
        : "Extra instructions";
  const modalDescription = isPatternModal
    ? "One substring or /regex/ per line. Optional port:<n> (e.g. my-app port:4317)."
    : "Appended to the prompt whenever you click Explain on a process.";
  const modalPlaceholder = isPatternModal
    ? "my-dev-server port:3000\ncloud_sql_proxy"
    : "Check if any open PR or local dev server relies on this process.";

  return (
    <View style={{ gap: 20 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
        }}
      >
        <QuietButton
          label="Reset defaults"
          tone="danger"
          size="md"
          disabled={settings.saving}
          colors={colors}
          onPress={() => setConfirmResetOpen(true)}
        />
      </View>

      <SettingsSection title="Monitoring">
        <SettingsCard>
          <SettingsSelect
            label="Idle threshold"
            hint="Flag quiet processes after this long without CPU activity."
            value={String(values.staleIdleMinutes)}
            options={IDLE_THRESHOLD_OPTIONS}
            disabled={settings.saving}
            onValueChange={(next) => {
              const n = Number(next);
              void savePatch({ staleIdleMinutes: Number.isFinite(n) ? n : 60 });
            }}
          />
          <SettingsValueActionRow
            label="Allowlisted processes"
            hint="Stay visible in totals, skipped by warnings and bulk stop."
            valueText={formatCount(
              splitPatternLines(values.allowStalePatterns).length,
              "rule",
              "rules",
              "None",
            )}
            disabled={settings.saving}
            colors={colors}
            onPress={() => openModalEditor("allowStalePatterns")}
          />
          <SettingsValueActionRow
            label="Hidden processes"
            hint="Omitted from lists, totals, and sidebar badges."
            valueText={formatCount(
              splitPatternLines(values.ignorePatterns).length,
              "rule",
              "rules",
              "None",
            )}
            disabled={settings.saving}
            colors={colors}
            onPress={() => openModalEditor("ignorePatterns")}
          />
          <SettingsSwitch
            label="Show usage on workspace rows"
            hint="Show CPU and RAM badges in the sidebar; lingering warnings stay visible."
            value={values.showWorkspaceMemoryBadge}
            disabled={settings.saving}
            onValueChange={(next) => void savePatch({ showWorkspaceMemoryBadge: next })}
          />
          {values.showWorkspaceMemoryBadge ? (
            <BadgeThresholdSelects
              values={values}
              disabled={settings.saving}
              onChange={(patch) => void savePatch(patch)}
            />
          ) : null}
          <SettingsSwitch
            label="Expose process tool to agents"
            hint="Let agents read CPU, RAM, and lingering processes for their workspace."
            value={values.enableAgentTool}
            disabled={settings.saving}
            onValueChange={(next) => void savePatch({ enableAgentTool: next })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Explain agent">
        <SettingsCard>
          <SettingsSelect
            label="Model"
            hint="Model used when you click Explain on a process."
            value={values.provider}
            options={modelOptions}
            disabled={settings.saving}
            onValueChange={handleModelChange}
          />
          <SettingsSelect
            label="Mode"
            hint="Permission mode for the Explain session."
            value={values.modeId}
            options={modeOptions}
            disabled={settings.saving}
            onValueChange={(next) => void savePatch({ modeId: next })}
          />
          <SettingsSelect
            label="Thinking"
            hint="Reasoning effort for process explanations."
            value={values.thinkingOptionId}
            options={thinkingOptions}
            disabled={settings.saving}
            onValueChange={(next) => void savePatch({ thinkingOptionId: next })}
          />
          <SettingsValueActionRow
            label="Extra instructions"
            hint="Appended to the Explain agent prompt."
            valueText={formatInstructionsSummary(values.extraInstructions)}
            disabled={settings.saving}
            colors={colors}
            onPress={() => openModalEditor("extraInstructions")}
          />
        </SettingsCard>
      </SettingsSection>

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
            <Text testID="hogwatcher-allowlist-syntax" style={{ color: colors.foregroundMuted, fontSize: 12 }}>{modalDescription}</Text>
            <View testID="hogwatcher-allowlist-input">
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
            </View>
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
                  ? formatCount(splitPatternLines(modalDraft).length, "rule", "rules", "No rules")
                  : formatCount(splitPatternLines(modalDraft).length, "line", "lines", "Empty")}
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
              Resets Hogwatcher settings and custom rules to defaults. This cannot be undone.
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
