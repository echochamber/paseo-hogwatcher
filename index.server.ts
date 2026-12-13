import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerProcessMonitor } from "./server/process-monitor";

export default function contribute(server: PluginServerContext) {
  const { dispose } = registerProcessMonitor(server);
  return dispose;
}
