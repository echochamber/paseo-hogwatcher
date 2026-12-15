import * as LucideIcons from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { Pressable, ScrollView as RNScrollView, Text, TextInput as RNTextInput, View } from "react-native";
import { PASEO_DARK_THEME } from "./mock-paseo-client";

const colors = PASEO_DARK_THEME.colors;
export const ModalOverlayContext = createContext(false);

export function Icon({
  name,
  size = 14,
  color = colors.foreground,
}: {
  name: string;
  size?: number;
  color?: string;
}) {
  const Component = (LucideIcons as unknown as Record<string, React.ComponentType<Record<string, unknown>>>)[name];
  if (!Component) {
    return (
      <span
        style={{
          display: "inline-block",
          width: size,
          height: size,
          borderRadius: 3,
          backgroundColor: color,
          opacity: 0.4,
        }}
      />
    );
  }
  return <Component size={size} color={color} strokeWidth={2} />;
}

export function ProviderIcon({
  provider,
  size = 12,
  color = colors.foregroundMuted,
}: {
  provider: string;
  size?: number;
  color?: string;
}) {
  if (provider === "claude") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth="2.1"
        strokeLinecap="round"
        style={{ flexShrink: 0 }}
      >
        <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" />
      </svg>
    );
  }
  if (provider === "antigravity") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ flexShrink: 0 }}
      >
        <path d="M12 4 4 20h3.6l1.7-3.6h5.4L16.4 20H20L12 4Z" />
      </svg>
    );
  }
  return <Icon name="Bot" size={size} color={color} />;
}

function ModalContent({
  children,
  style,
}: {
  children: ReactNode;
  scrollable?: boolean;
  style?: Record<string, unknown>;
  contentContainerStyle?: Record<string, unknown>;
}) {
  return <View style={{ padding: 14, ...(style ?? {}) }}>{children}</View>;
}

export function Modal({
  title,
  icon,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  icon?: ReactNode;
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  size?: string;
  children: ReactNode;
}) {
  const asOverlay = useContext(ModalOverlayContext);
  if (!open) return null;
  const dialog = (
    <View
      testID="hogwatcher-modal-root"
      style={{
        width: asOverlay ? "100%" : 520,
        backgroundColor: "#10151c",
        borderWidth: 1,
        borderColor: asOverlay ? "#303d4d" : colors.border,
        borderRadius: 12,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 16,
          paddingVertical: 13,
          borderBottomWidth: 1,
          borderBottomColor: "#222b36",
          backgroundColor: colors.surface1,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
          {icon}
          <Text style={{ color: "#f0f6fc", fontSize: 16, fontWeight: "600" }}>{title}</Text>
        </View>
        <Pressable onPress={() => onOpenChange?.(false)}>
          <Icon name="X" size={16} color={colors.foregroundMuted} />
        </Pressable>
      </View>
      {children}
    </View>
  );
  if (!asOverlay) return dialog;
  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: "rgba(8, 12, 17, 0.56)",
        alignItems: "center",
        justifyContent: "flex-start",
        paddingHorizontal: 20,
        paddingTop: 100,
        zIndex: 50,
      }}
    >
      {dialog}
    </View>
  );
}
Modal.Content = ModalContent;

export function ScrollView({
  children,
  style,
  contentContainerStyle,
}: {
  children: ReactNode;
  style?: Record<string, unknown>;
  contentContainerStyle?: Record<string, unknown>;
}) {
  return (
    <RNScrollView style={style as never} contentContainerStyle={contentContainerStyle as never}>
      {children}
    </RNScrollView>
  );
}

export function TextInput(props: Record<string, unknown>) {
  return <RNTextInput {...(props as never)} />;
}

export function SidebarRow({
  icon,
  label,
  trailing,
  onPress,
}: {
  icon?: ReactNode | string;
  label: string;
  trailing?: ReactNode;
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {typeof icon === "string" ? (
          <Icon name={icon} size={14} color={colors.foregroundMuted} />
        ) : (
          icon
        )}
        <Text style={{ color: colors.foreground, fontSize: 12.5, fontWeight: "500" }}>{label}</Text>
      </View>
      {trailing}
    </Pressable>
  );
}

export function WorkspaceRowBadge({
  icon,
  label,
  tone = "muted",
  onPress,
}: {
  icon?: string;
  label: string;
  tone?: "default" | "muted" | "warning" | "danger";
  onPress?: () => void;
}) {
  const isWarn = tone === "warning";
  return (
    <Pressable
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 99,
        borderWidth: 1,
        borderColor: isWarn ? "rgba(217, 155, 67, 0.45)" : colors.border,
        backgroundColor: isWarn ? "rgba(217, 155, 67, 0.14)" : colors.surface2,
      }}
    >
      {icon ? (
        <Icon
          name={icon}
          size={10}
          color={isWarn ? colors.statusWarning : colors.foregroundMuted}
        />
      ) : null}
      <Text
        style={{
          fontSize: 10.5,
          fontWeight: "600",
          fontVariant: ["tabular-nums"],
          color: isWarn ? colors.statusWarning : colors.foregroundMuted,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text
        style={{
          fontSize: 11,
          fontWeight: "600",
          textTransform: "uppercase",
          letterSpacing: 0.6,
          color: colors.foregroundMuted,
          paddingHorizontal: 2,
        }}
      >
        {title}
      </Text>
      {children}
    </View>
  );
}

export function SettingsCard({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
        overflow: "hidden",
      }}
    >
      {children}
    </View>
  );
}

export function SettingsRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        paddingHorizontal: 13,
        paddingVertical: 11,
        borderBottomWidth: 1,
        borderBottomColor: "#1e2733",
      }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: "#f0f6fc", fontSize: 12.5, fontWeight: "500" }}>{label}</Text>
        {hint ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 11, marginTop: 2 }}>{hint}</Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export function SettingsSelect({
  label,
  hint,
  value,
  options,
}: {
  label: string;
  hint?: string;
  value: string;
  options: readonly { value: string; label: string }[];
  disabled?: boolean;
  onValueChange?: (next: string) => void;
}) {
  const current = options.find((o) => o.value === value)?.label ?? value;
  return (
    <SettingsRow label={label} hint={hint}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 9,
          paddingVertical: 5,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface2,
        }}
      >
        <Text style={{ color: colors.foreground, fontSize: 11.5 }}>{current}</Text>
        <Icon name="ChevronDown" size={11} color={colors.foregroundMuted} />
      </View>
    </SettingsRow>
  );
}

export function SettingsSwitch({
  label,
  hint,
  value,
}: {
  label: string;
  hint?: string;
  value: boolean;
  disabled?: boolean;
  onValueChange?: (next: boolean) => void;
}) {
  return (
    <SettingsRow label={label} hint={hint}>
      <View
        style={{
          width: 34,
          height: 19,
          borderRadius: 99,
          backgroundColor: value ? "#2f81f7" : colors.surface2,
          padding: 2,
          alignItems: value ? "flex-end" : "flex-start",
        }}
      >
        <View style={{ width: 15, height: 15, borderRadius: 99, backgroundColor: "#f0f6fc" }} />
      </View>
    </SettingsRow>
  );
}

export function SettingsAction({
  label,
  actionLabel,
  onPress,
}: {
  label: string;
  actionLabel: string;
  onPress?: () => void;
}) {
  return (
    <SettingsRow label={label}>
      <Pressable onPress={onPress}>
        <Text style={{ color: colors.accent, fontSize: 12, fontWeight: "600" }}>{actionLabel}</Text>
      </Pressable>
    </SettingsRow>
  );
}

export async function copyText(_text: string) {
  return true;
}

export function useToast() {
  return {
    show: () => {},
    error: () => {},
  };
}
