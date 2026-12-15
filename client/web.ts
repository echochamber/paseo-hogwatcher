import { Platform } from "react-native";

export function hasTextSelectionWeb(): boolean {
  if (Platform.OS !== "web") return false;
  const g = globalThis as { getSelection?: () => { toString?: () => string } | null };
  const selected = g.getSelection?.()?.toString?.() ?? "";
  return selected.length > 0;
}
