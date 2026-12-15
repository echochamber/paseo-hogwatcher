import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, createContext, useContext, useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, Text, View } from "react-native";
import type { SortMode } from "../../shared/format";
import type { ProcessItem } from "../../shared/process-monitor";
import { tabKindIcon } from "../../shared/process-monitor/scope";
import { MONO_FONT } from "../ui/mono";
import { listenOutsideDismissWeb } from "../web";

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
              testID={`hogwatcher-crumb-${idx}`}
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
              testID={`hogwatcher-crumb-${idx}`}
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

const TOOLTIP_DELAY_MS = 300;
const FALLBACK_TOOLTIP_COLORS = {
  surface2: "#222b36",
  border: "#364150",
  foreground: "#eef2f6",
};

const TooltipThemeContext = createContext<ThemeColors | null>(null);
export const TooltipThemeProvider = TooltipThemeContext.Provider;

interface WebDomNode {
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  getBoundingClientRect?: () => {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  };
}

export function NativeTooltip({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  const ref = useRef<View>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const themeColors = useContext(TooltipThemeContext);
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean } | null>(null);

  useEffect(() => {
    if (Platform.OS !== "web" || !title) {
      setPos(null);
      return;
    }
    const node = ref.current as unknown as WebDomNode | null;
    if (!node?.addEventListener) return;

    const clearTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const show = () => {
      clearTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const rect = node.getBoundingClientRect?.();
        if (!rect) return;
        const win = globalThis as { innerWidth?: number; innerHeight?: number };
        const vw = win.innerWidth ?? 1200;
        const vh = win.innerHeight ?? 800;
        const estHalfW = Math.min(140, Math.max(32, Math.ceil(title.length * 3.6) + 12));
        const centerX = rect.left + rect.width / 2;
        const clampedX = Math.max(estHalfW + 8, Math.min(vw - estHalfW - 8, centerX));
        const above = rect.bottom + 72 > vh && rect.top > 48;
        setPos({
          left: clampedX,
          top: above ? rect.top - 6 : rect.bottom + 6,
          above,
        });
      }, TOOLTIP_DELAY_MS);
    };

    const hide = () => {
      clearTimer();
      setPos(null);
    };

    node.addEventListener("mouseenter", show);
    node.addEventListener("mouseleave", hide);
    node.addEventListener("mousedown", hide);
    return () => {
      clearTimer();
      setPos(null);
      node.removeEventListener?.("mouseenter", show);
      node.removeEventListener?.("mouseleave", hide);
      node.removeEventListener?.("mousedown", hide);
    };
  }, [title]);

  if (Platform.OS !== "web" || !title) {
    return <>{children}</>;
  }

  const surfaceBg = themeColors?.surface2 ?? FALLBACK_TOOLTIP_COLORS.surface2;
  const borderCol = themeColors?.border ?? FALLBACK_TOOLTIP_COLORS.border;
  const textCol = themeColors?.foreground ?? FALLBACK_TOOLTIP_COLORS.foreground;

  return (
    <View ref={ref}>
      {children}
      {pos ? (
        <View
          pointerEvents="none"
          style={
            {
              position: "fixed",
              left: pos.left,
              top: pos.top,
              transform: pos.above
                ? [{ translateX: "-50%" }, { translateY: "-100%" }]
                : [{ translateX: "-50%" }],
              maxWidth: 280,
              paddingVertical: 4,
              paddingHorizontal: 10,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: borderCol,
              backgroundColor: surfaceBg,
              shadowColor: "#000000",
              shadowOpacity: 0.38,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 4 },
              zIndex: 99999,
            } as unknown as Record<string, unknown>
          }
        >
          <Text
            numberOfLines={2}
            style={{
              color: textCol,
              fontSize: 12,
              fontWeight: "500",
              textAlign: "center",
            }}
          >
            {title}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function QuietIconButton({
  icon,
  label,
  tooltip,
  tone = "default",
  variant = "bordered",
  disabled = false,
  hidden = false,
  colors,
  onPress,
}: {
  icon: string;
  label: string;
  tooltip?: string;
  tone?: "default" | "danger";
  variant?: "bordered" | "ghost";
  disabled?: boolean;
  hidden?: boolean;
  colors: ThemeColors;
  onPress?: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const isDanger = tone === "danger";
  const isGhost = variant === "ghost";
  const box = (pressed: boolean) => (
    <View
      style={{
        paddingVertical: 4,
        paddingHorizontal: 5,
        borderRadius: 6,
        borderWidth: isGhost ? 0 : 1,
        borderColor: isDanger ? colors.statusDanger : colors.border,
        backgroundColor: isGhost
          ? hovered || pressed
            ? colors.surface2
            : "transparent"
          : colors.surface2,
        opacity: hidden ? 0 : disabled ? 0.35 : pressed ? 0.72 : isGhost && !hovered ? 0.72 : 1,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon
        name={icon}
        size={13}
        color={
          isDanger
            ? colors.statusDanger
            : hovered
              ? colors.foreground
              : colors.foregroundMuted
        }
      />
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
    <NativeTooltip title={tooltip ?? (label || undefined)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        onPress={onPress}
      >
        {({ pressed }) => box(pressed)}
      </Pressable>
    </NativeTooltip>
  );
}

export function QuietButton({
  label,
  accessibilityLabel,
  tooltip,
  icon,
  iconPosition = "right",
  tone = "default",
  armedTone,
  size = "sm",
  iconOnly = false,
  confirm = false,
  disabled = false,
  hidden = false,
  colors,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  tooltip?: string;
  icon?: string;
  iconPosition?: "left" | "right";
  tone?: "default" | "action" | "danger";
  armedTone?: "default" | "action" | "danger";
  size?: "sm" | "md";
  iconOnly?: boolean;
  confirm?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  colors: ThemeColors;
  onPress?: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [armed, setArmed] = useState(false);
  const containerRef = useRef<View>(null);
  const expandAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (disabled && armed) setArmed(false);
  }, [disabled, armed]);

  useEffect(() => {
    if (!iconOnly) return;
    Animated.timing(expandAnim, {
      toValue: armed ? 1 : 0,
      duration: armed ? 320 : 260,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [armed, iconOnly, expandAnim]);

  useEffect(() => {
    if (!armed) return;
    return listenOutsideDismissWeb(
      () => containerRef.current,
      () => setArmed(false),
    );
  }, [armed]);

  const isDanger = tone === "danger";
  const activePillTone = armed ? (armedTone ?? tone) : tone;
  const pillIsDanger = activePillTone === "danger";
  const pillIsAction = activePillTone === "action";
  const isMedium = size === "md";
  const textColor = pillIsAction
    ? colors.surface0
    : pillIsDanger
      ? colors.statusDanger
      : colors.foreground;
  const pillIconColor = pillIsAction
    ? colors.surface0
    : pillIsDanger
      ? colors.statusDanger
      : colors.foregroundMuted;
  const pillBorderColor = pillIsAction
    ? colors.foreground
    : pillIsDanger
      ? colors.statusDanger
      : colors.border;
  const pillBackgroundColor = pillIsAction ? colors.foreground : colors.surface2;

  const renderPill = (pressed: boolean, elevated = false) => (
    <View
      style={{
        flexDirection: "row",
        gap: isMedium ? 5 : 4,
        paddingVertical: isMedium ? 8 : 4,
        paddingHorizontal: isMedium ? 12 : icon ? 7 : 9,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: pillBorderColor,
        backgroundColor: pillBackgroundColor,
        opacity: hidden ? 0 : disabled ? 0.4 : pressed ? 0.72 : 1,
        alignItems: "center",
        justifyContent: "center",
        ...(elevated
          ? {
              shadowColor: "#000000",
              shadowOpacity: 0.35,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 2 },
            }
          : {}),
      }}
    >
      {icon && iconPosition === "left" ? (
        <Icon name={icon} size={isMedium ? 13 : 11} color={pillIconColor} />
      ) : null}
      <Text
        numberOfLines={1}
        style={{
          color: textColor,
          fontSize: isMedium ? 12 : 11,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
      {icon && iconPosition === "right" ? (
        <Icon name={icon} size={isMedium ? 13 : 11} color={pillIconColor} />
      ) : null}
    </View>
  );

  const renderGhostIcon = (pressed: boolean) => (
    <View
      style={{
        paddingVertical: 4,
        paddingHorizontal: 5,
        borderRadius: 6,
        backgroundColor: hovered || pressed ? colors.surface2 : "transparent",
        opacity: hidden ? 0 : disabled ? 0.35 : pressed ? 0.72 : !hovered ? 0.72 : 1,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {icon ? (
        <Icon
          name={icon}
          size={13}
          color={
            isDanger
              ? colors.statusDanger
              : hovered
                ? colors.foreground
                : colors.foregroundMuted
          }
        />
      ) : null}
    </View>
  );

  if (hidden || !onPress) {
    return (
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {iconOnly ? renderGhostIcon(false) : renderPill(false)}
      </View>
    );
  }

  const handlePress = () => {
    if (confirm && !armed) {
      setArmed(true);
      return;
    }
    setArmed(false);
    onPress();
  };

  if (iconOnly) {
    const displayLabel = confirm ? `${label}?` : label;
    const targetLabelWidth = Math.max(28, Math.ceil(displayLabel.length * 7.2) + 4);
    const labelMaxWidth = expandAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [0, targetLabelWidth],
    });
    const labelMarginRight = expandAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 5],
    });
    const padHorizontal = expandAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [5, 10],
    });
    const padVertical = expandAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [4, 9],
    });
    const marginVertical = expandAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [0, -5],
    });

    return (
      <View ref={containerRef} style={{ flexShrink: 0 }}>
        <NativeTooltip title={disabled || armed ? undefined : tooltip ?? label}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              armed ? `Confirm ${label}` : (accessibilityLabel ?? tooltip ?? label)
            }
            disabled={disabled}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onPress={handlePress}
          >
            {({ pressed }) => (
              <Animated.View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  paddingVertical: padVertical,
                  marginVertical,
                  paddingHorizontal: padHorizontal,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: armed ? pillBorderColor : "transparent",
                  backgroundColor: armed
                    ? pillBackgroundColor
                    : hovered || pressed
                      ? colors.surface2
                      : "transparent",
                  opacity: hidden
                    ? 0
                    : disabled
                      ? 0.35
                      : pressed
                        ? 0.72
                        : !armed && !hovered
                          ? 0.72
                          : 1,
                }}
              >
                <Animated.View
                  style={{
                    overflow: "hidden",
                    maxWidth: labelMaxWidth,
                    marginRight: labelMarginRight,
                    opacity: expandAnim,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: textColor,
                      fontSize: 11,
                      fontWeight: "600",
                    }}
                  >
                    {displayLabel}
                  </Text>
                </Animated.View>
                {icon ? (
                  <Icon
                    name={icon}
                    size={13}
                    color={
                      armed
                        ? pillIconColor
                        : isDanger
                          ? colors.statusDanger
                          : hovered
                            ? colors.foreground
                            : colors.foregroundMuted
                    }
                  />
                ) : null}
              </Animated.View>
            )}
          </Pressable>
        </NativeTooltip>
      </View>
    );
  }

  return (
    <NativeTooltip title={disabled ? undefined : tooltip}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? tooltip ?? label}
        disabled={disabled}
        onPress={handlePress}
      >
        {({ pressed }) => renderPill(pressed)}
      </Pressable>
    </NativeTooltip>
  );
}

export function ExplainButton({
  targetLabel,
  label = "Explain",
  plural = false,
  iconOnly = false,
  confirm,
  size = "sm",
  disabled = false,
  hidden = false,
  colors,
  onPress,
}: {
  targetLabel?: string;
  label?: string;
  plural?: boolean;
  iconOnly?: boolean;
  confirm?: boolean;
  size?: "sm" | "md";
  disabled?: boolean;
  hidden?: boolean;
  colors: ThemeColors;
  onPress?: () => void;
}) {
  const tooltip = plural
    ? "Ask an agent what these processes are and whether they are safe to stop"
    : "Ask an agent what this process is and whether it is safe to stop";
  const a11y = targetLabel ? `Explain ${targetLabel} with agent` : "Explain with agent";

  return (
    <QuietButton
      icon="Sparkles"
      label={label}
      tooltip={hidden ? undefined : tooltip}
      accessibilityLabel={a11y}
      armedTone="action"
      iconOnly={iconOnly}
      confirm={confirm ?? iconOnly}
      size={size}
      disabled={disabled}
      hidden={hidden}
      colors={colors}
      onPress={onPress}
    />
  );
}

export function HoverMenuRow({
  active = false,
  disabled = false,
  hoverColor,
  borderTop = false,
  borderColor,
  paddingLeft = 11,
  paddingRight = 11,
  paddingVertical = 7,
  onPress,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  hoverColor: string;
  borderTop?: boolean;
  borderColor?: string;
  paddingLeft?: number;
  paddingRight?: number;
  paddingVertical?: number;
  onPress: () => void;
  children: React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
    >
      {({ pressed }) => (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            paddingLeft,
            paddingRight,
            paddingVertical,
            borderTopWidth: borderTop ? 1 : 0,
            borderTopColor: borderColor,
            backgroundColor:
              !disabled && (active || hovered || pressed) ? hoverColor : "transparent",
            opacity: disabled ? 0.4 : 1,
          }}
        >
          {children}
        </View>
      )}
    </Pressable>
  );
}

export function InlineStopButton({
  stopVerb,
  targetLabel,
  count = 1,
  iconOnly = true,
  idleLabel,
  size = "sm",
  tone = "default",
  disabled = false,
  colors,
  onConfirm,
}: {
  stopVerb: string;
  targetLabel: string;
  count?: number;
  iconOnly?: boolean;
  idleLabel?: string;
  size?: "sm" | "md";
  tone?: "default" | "danger";
  variant?: "bordered" | "ghost";
  disabled?: boolean;
  colors: ThemeColors;
  onArmedChange?: (armed: boolean) => void;
  onConfirm: () => void;
}) {
  const label = iconOnly
    ? count > 1
      ? `${stopVerb} ${count}`
      : stopVerb
    : (idleLabel ?? stopVerb);

  return (
    <QuietButton
      icon="X"
      label={label}
      tooltip={`${stopVerb} ${targetLabel}`}
      accessibilityLabel={`${stopVerb} ${targetLabel}`}
      size={size}
      tone={tone}
      armedTone="danger"
      iconOnly={iconOnly}
      confirm={iconOnly}
      disabled={disabled}
      colors={colors}
      onPress={onConfirm}
    />
  );
}

export function QuietNavLink({
  label,
  icon = "ArrowUpRight",
  colors,
  onPress,
}: {
  label: string;
  icon?: string;
  colors: ThemeColors;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <NativeTooltip title={`Open ${label.toLowerCase()}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${label.toLowerCase()}`}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        onPress={onPress}
      >
        {({ pressed }) => (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 3,
              paddingVertical: 4,
              paddingHorizontal: 6,
              borderRadius: 6,
              backgroundColor: hovered ? colors.surface2 : "transparent",
              opacity: pressed ? 0.72 : 1,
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
              name={icon}
              size={12}
              color={hovered ? colors.foreground : colors.foregroundMuted}
            />
          </View>
        )}
      </Pressable>
    </NativeTooltip>
  );
}

export function StatBlock({
  label,
  value,
  minWidth,
  colors,
}: {
  label: string;
  value: string;
  minWidth?: number;
  colors: ThemeColors;
}) {
  return (
    <View style={{ gap: 2, ...(minWidth ? { minWidth } : {}) }}>
      <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
        {label}
      </Text>
      <Text
        numberOfLines={1}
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
  time,
  memory,
  cpu,
  sortMode = "memory",
  header = false,
  compact = false,
  hideSecondaryAction = false,
  secondaryAction,
  action,
  fullAction,
  colors,
}: {
  time?: string;
  memory: string;
  cpu: string;
  sortMode?: SortMode;
  header?: boolean;
  compact?: boolean;
  hideSecondaryAction?: boolean;
  secondaryAction?: React.ReactNode;
  action?: React.ReactNode;
  fullAction?: React.ReactNode;
  colors: ThemeColors;
}) {
  const isCpuPrimary = sortMode === "cpu";
  const isTimePrimary = sortMode === "time";
  const primary = isCpuPrimary ? cpu : memory;
  const secondaryRaw = isCpuPrimary ? memory : cpu;

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 6 : 8, flexShrink: 0 }}>
      {header ? (
        <Text
          numberOfLines={1}
          style={{
            minWidth: compact ? 54 : 108,
            textAlign: "right",
            color: colors.foregroundMuted,
            fontSize: 11,
            fontWeight: "500",
          }}
        >
          {compact
            ? isTimePrimary && time
              ? time
              : primary
            : time
              ? `${time} / ${memory} / ${cpu}`
              : isCpuPrimary
                ? `${cpu} / ${memory}`
                : `${memory} / ${cpu}`}
        </Text>
      ) : (
        <>
          {!compact && time ? (
            <Text
              numberOfLines={1}
              style={{
                minWidth: 44,
                textAlign: "right",
                color: isTimePrimary ? colors.foreground : colors.foregroundMuted,
                fontSize: 12,
                fontWeight: isTimePrimary ? "600" : "400",
                fontVariant: ["tabular-nums"],
              }}
            >
              {time}
            </Text>
          ) : null}
          <View
            style={{
              minWidth: compact ? 54 : 58,
              minHeight: compact ? undefined : 28,
              justifyContent: "center",
              alignItems: "flex-end",
              gap: 1,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                textAlign: "right",
                color: isTimePrimary ? colors.foregroundMuted : colors.foreground,
                fontSize: 12,
                fontWeight: isTimePrimary ? "500" : "600",
                fontVariant: ["tabular-nums"],
              }}
            >
              {primary}
            </Text>
            {!compact && secondaryRaw ? (
              <Text
                numberOfLines={1}
                style={{
                  textAlign: "right",
                  color: colors.foregroundMuted,
                  fontSize: 10.5,
                  fontWeight: "400",
                  fontVariant: ["tabular-nums"],
                }}
              >
                {secondaryRaw}
              </Text>
            ) : null}
          </View>
        </>
      )}

      <View
        testID={secondaryAction && action ? "hogwatcher-inline-actions" : undefined}
        style={{
          minWidth: 50,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 2,
          flexShrink: 0,
        }}
      >
        {fullAction ? (
          fullAction
        ) : (
          <>
            {hideSecondaryAction
              ? null
              : (secondaryAction ?? <ExplainButton iconOnly hidden colors={colors} />)}
            {action ?? <QuietIconButton icon="X" label="" variant="ghost" hidden colors={colors} />}
          </>
        )}
      </View>
    </View>
  );
}
