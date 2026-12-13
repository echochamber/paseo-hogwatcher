import { Platform } from "react-native";

export const MONO_FONT: string | undefined = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace',
});
