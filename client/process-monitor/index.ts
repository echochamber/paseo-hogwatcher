import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  createProcessMonitorFooterItem,
  createProcessMonitorScreen,
  requestProcessMonitorModal,
  WorkspaceProcessBadge,
} from "./dialog";
import { HogwatcherSettingsScreen } from "./settings";

export function registerProcessMonitor(client: PluginClientContext) {
  const cleanups: Array<() => void> = [];

  cleanups.push(
    client.addScreen({
      id: "processes",
      title: "Session Processes",
      Component: createProcessMonitorScreen(client),
    }),
  );

  cleanups.push(
    client.addSidebarFooterItem({
      id: "process-monitor-footer",
      title: "Processes",
      Component: createProcessMonitorFooterItem(client),
    }),
  );

  if (typeof client.addWorkspaceRowBadgeItem === "function") {
    cleanups.push(
      client.addWorkspaceRowBadgeItem({
        id: "process-monitor-badge",
        title: "Process usage & lingering",
        icon: "Activity",
        Component: WorkspaceProcessBadge,
      }),
    );
  }

  cleanups.push(
    client.addSettingsScreen({
      id: "hogwatcher",
      title: "Hogwatcher",
      icon: "Activity",
      Component: HogwatcherSettingsScreen,
    }),
  );

  cleanups.push(
    client.addAction({
      id: "process.monitor",
      title: "Session Processes (CPU & memory)",
      icon: "Activity",
      context: "global",
      run({ openScreen }) {
        if (!requestProcessMonitorModal()) {
          openScreen({ screenId: "processes" });
        }
      },
    }),
  );

  cleanups.push(
    client.addKeybinding({
      action: "process.monitor",
      combo: "Mod+Alt+Shift+P",
    }),
  );

  cleanups.push(
    client.addCommandCenterItem({
      id: "process-monitor",
      action: "process.monitor",
      keywords: ["hogwatcher", "process", "cpu", "memory", "ram", "lingering", "residual", "kill"],
    }),
  );

  return () => {
    for (let i = cleanups.length - 1; i >= 0; i -= 1) {
      cleanups[i]!();
    }
  };
}
