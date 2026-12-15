import { Platform } from "react-native";

export function hasTextSelectionWeb(): boolean {
  if (Platform.OS !== "web") return false;
  const g = globalThis as { getSelection?: () => { toString?: () => string } | null };
  const selected = g.getSelection?.()?.toString?.() ?? "";
  return selected.length > 0;
}

export function listenOutsideDismissWeb(
  getContainer: () => unknown,
  onDismiss: () => void,
): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") {
    return () => {};
  }

  const handlePointerDown = (event: Event) => {
    const node = getContainer() as {
      contains?: (target: EventTarget | null) => boolean;
    } | null;
    if (node?.contains && event.target && node.contains(event.target)) {
      return;
    }
    onDismiss();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      onDismiss();
    }
  };

  document.addEventListener("pointerdown", handlePointerDown, true);
  document.addEventListener("keydown", handleKeyDown, true);
  return () => {
    document.removeEventListener("pointerdown", handlePointerDown, true);
    document.removeEventListener("keydown", handleKeyDown, true);
  };
}
