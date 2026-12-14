import { Platform } from "react-native";

interface HtmlTitleTarget {
  setAttribute?: (name: string, value: string) => void;
  removeAttribute?: (name: string) => void;
}

/** Attaches a native HTML `title` hover tooltip on web/desktop; no-op on native mobile. */
export function attachNativeHoverTitle(node: unknown, title: string | undefined): void {
  if (Platform.OS !== "web" || !node || typeof node !== "object") return;
  const el = node as HtmlTitleTarget;
  if (typeof el.setAttribute !== "function") return;
  if (title) {
    el.setAttribute("title", title);
  } else if (typeof el.removeAttribute === "function") {
    el.removeAttribute("title");
  }
}

/** True when the user currently has a non-empty text selection on web/desktop. */
export function hasTextSelectionWeb(): boolean {
  if (Platform.OS !== "web") return false;
  const g = globalThis as { getSelection?: () => { toString?: () => string } | null };
  const selected = g.getSelection?.()?.toString?.() ?? "";
  return selected.length > 0;
}
