import type { PluginClientContext } from "@getpaseo/plugin/client";
import { registerProcessMonitor } from "./client/process-monitor";

export default function contribute(client: PluginClientContext) {
  return registerProcessMonitor(client);
}
