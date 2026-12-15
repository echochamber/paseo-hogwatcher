import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ProcessItem } from "../../shared/process-monitor";
import { tabKindIcon } from "../../shared/process-monitor/scope";
import { MONO_FONT } from "../ui/mono";

export type ThemeColors = PluginSidebarItemProps["theme"]["colors"];
export { tabKindIcon as tabIconName };

export function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function attributionLabel(source: ProcessItem["attribution"]): string {
  if (source === "env") return "Session environment";
  if (source === "ppid") return "Parent process tree";
  return "Workspace folder";
}

export function InfoTooltip({
  tooltip,
  placement = "below",
  minWidth = 215,
  maxWidth = 290,
  colors,
}: {
  tooltip: string;
  placement?: "below" | "above";
  minWidth?: number;
  maxWidth?: number;
  colors: ThemeColors;
}) {
  const [open, setOpen] = useState(false);

  return (
    <View style={{ position: "relative", zIndex: open ? 40 : 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tooltip}
        onHoverIn={() => setOpen(true)}
        onHoverOut={() => setOpen(false)}
        onPress={() => setOpen((prev) => !prev)}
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
            minWidth,
            maxWidth,
            paddingHorizontal: 9,
            paddingVertical: 6,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            zIndex: 50,
          }}
        >
          <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{tooltip}</Text>
        </View>
      ) : null}
    </View>
  );
}

export interface BreadcrumbItem {
  icon: string;
  label: string;
  tone?: "warning";
}

function BreadcrumbLeaf({
  crumb,
  isLast,
  inProbe = false,
  colors,
}: {
  crumb: BreadcrumbItem;
  isLast: boolean;
  inProbe?: boolean;
  colors: ThemeColors;
}) {
  const textColor =
    crumb.tone === "warning"
      ? colors.statusWarning
      : isLast
        ? colors.foreground
        : colors.foregroundMuted;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        minWidth: 0,
        ...(inProbe ? {} : { flexShrink: 1 }),
      }}
    >
      <Icon
        name={crumb.icon}
        size={12}
        color={crumb.tone === "warning" ? colors.statusWarning : colors.foregroundMuted}
      />
      <Text
        numberOfLines={1}
        style={{
          color: textColor,
          fontSize: 12,
          fontWeight: isLast ? "600" : "500",
          ...(inProbe ? {} : { flexShrink: 1 }),
        }}
      >
        {crumb.label}
      </Text>
    </View>
  );
}

export function HierarchyBreadcrumb({
  crumbs,
  colors,
}: {
  crumbs: BreadcrumbItem[];
  colors: ThemeColors;
}) {
  const [containerWidth, setContainerWidth] = useState(0);
  const [inlineWidth, setInlineWidth] = useState(0);

  if (crumbs.length === 0) return null;

  const estimatedChars = crumbs.reduce((sum, c) => sum + c.label.length + 5, 0);
  const shouldStack =
    crumbs.length > 1 &&
    (containerWidth > 0 && inlineWidth > 0
      ? inlineWidth > containerWidth
      : estimatedChars > 38);

  return (
    <View
      style={{ position: "relative", minWidth: 0 }}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && w !== containerWidth) setContainerWidth(w);
      }}
    >
      {/* Hidden unconstrained probe to measure natural single-line width before deciding whether to stack. */}
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: 9999,
          flexDirection: "row",
          opacity: 0,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            flexWrap: "nowrap",
            alignItems: "center",
            gap: 6,
          }}
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== inlineWidth) setInlineWidth(w);
          }}
        >
          {crumbs.map((crumb, idx) => (
            <View
              key={`probe-${crumb.label}-${idx}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}
            >
              {idx > 0 ? <Icon name="ChevronRight" size={12} color={colors.foregroundMuted} /> : null}
              <BreadcrumbLeaf crumb={crumb} isLast={idx === crumbs.length - 1} inProbe colors={colors} />
            </View>
          ))}
        </View>
      </View>

      {shouldStack ? (
        <View style={{ gap: 4, minWidth: 0 }}>
          {crumbs.map((crumb, idx) => (
            <View
              key={`stack-${crumb.label}-${idx}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                paddingLeft: idx * 12,
                minWidth: 0,
              }}
            >
              <BreadcrumbLeaf crumb={crumb} isLast={idx === crumbs.length - 1} colors={colors} />
            </View>
          ))}
        </View>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
          {crumbs.map((crumb, idx) => (
            <View
              key={`inline-${crumb.label}-${idx}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0, flexShrink: 1 }}
            >
              {idx > 0 ? <Icon name="ChevronRight" size={12} color={colors.foregroundMuted} /> : null}
              <BreadcrumbLeaf crumb={crumb} isLast={idx === crumbs.length - 1} colors={colors} />
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

export function DetailRow({
  label,
  value,
  tone = "default",
  mono = false,
  colors,
}: {
  label: string;
  value: string;
  tone?: "default" | "warning";
  mono?: boolean;
  colors: ThemeColors;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        paddingVertical: 7,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
      }}
    >
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      <Text
        selectable
        numberOfLines={1}
        style={{
          color: tone === "warning" ? colors.statusWarning : colors.foreground,
          fontSize: 12,
          fontWeight: "500",
          fontFamily: mono ? MONO_FONT : undefined,
          fontVariant: ["tabular-nums"],
          flexShrink: 1,
          textAlign: "right",
        }}
      >
        {value}
      </Text>
    </View>
  );
}

export function QuietIconButton({
  icon,
  label,
  disabled = false,
  hidden = false,
  colors,
  onPress,
}: {
  icon: string;
  label: string;
  disabled?: boolean;
  hidden?: boolean;
  colors: ThemeColors;
  onPress?: () => void;
}) {
  const box = (pressed: boolean) => (
    <View
      style={{
        paddingVertical: 4,
        paddingHorizontal: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface2,
        opacity: hidden ? 0 : disabled ? 0.4 : pressed ? 0.72 : 1,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon name={icon} size={12} color={colors.foregroundMuted} />
    </View>
  );

  if (hidden || !onPress) {
    return (
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {box(false)}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
    >
      {({ pressed }) => box(pressed)}
    </Pressable>
  );
}

export function QuietButton({
  label,
  tone = "default",
  size = "sm",
  disabled = false,
  hidden = false,
  colors,
  onPress,
}: {
  label: string;
  tone?: "default" | "danger";
  size?: "sm" | "md";
  disabled?: boolean;
  hidden?: boolean;
  colors: ThemeColors;
  onPress?: () => void;
}) {
  const isDanger = tone === "danger";
  const isMedium = size === "md";
  const box = (pressed: boolean) => (
    <View
      style={{
        paddingVertical: isMedium ? 5 : 4,
        paddingHorizontal: isMedium ? 12 : 9,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: isDanger ? colors.statusDanger : colors.border,
        backgroundColor: colors.surface2,
        opacity: hidden ? 0 : disabled ? 0.4 : pressed ? 0.72 : 1,
        alignItems: "center",
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          color: isDanger ? colors.statusDanger : colors.foreground,
          fontSize: isMedium ? 12 : 11,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </View>
  );

  if (hidden || !onPress) {
    return (
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {box(false)}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
    >
      {({ pressed }) => box(pressed)}
    </Pressable>
  );
}

export function StatBlock({
  label,
  value,
  colors,
}: {
  label: string;
  value: string;
  colors: ThemeColors;
}) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
        {label}
      </Text>
      <Text
        style={{
          color: colors.foreground,
          fontSize: 15,
          fontWeight: "600",
          fontVariant: ["tabular-nums"],
        }}
      >
        {value}
      </Text>
    </View>
  );
}

export function MetricColumns({
  memory,
  cpu,
  header = false,
  compact = false,
  secondaryAction,
  action,
  colors,
}: {
  memory: string;
  cpu: string;
  header?: boolean;
  compact?: boolean;
  secondaryAction?: React.ReactNode;
  action?: React.ReactNode;
  colors: ThemeColors;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 6 : 10, flexShrink: 0 }}>
      <Text
        numberOfLines={1}
        style={{
          minWidth: compact ? 50 : 60,
          textAlign: "right",
          color: header ? colors.foregroundMuted : colors.foreground,
          fontSize: header ? 11 : 12,
          fontWeight: header ? "500" : "600",
          fontVariant: ["tabular-nums"],
        }}
      >
        {memory}
      </Text>
      {!compact ? (
        <Text
          numberOfLines={1}
          style={{
            minWidth: 42,
            textAlign: "right",
            color: colors.foregroundMuted,
            fontSize: header ? 11 : 12,
            fontWeight: header ? "500" : "400",
            fontVariant: ["tabular-nums"],
          }}
        >
          {cpu}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
        {secondaryAction ?? <QuietIconButton icon="Search" label="" hidden colors={colors} />}
        {action ?? <QuietButton label="Open" hidden colors={colors} />}
      </View>
    </View>
  );
}
