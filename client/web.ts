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
