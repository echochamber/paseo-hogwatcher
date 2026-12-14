import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import {
  DEFAULT_EXEMPT_PATTERNS,
  hogwatcherSettings,
  processInvestigateRpc,
  processInvestigatorOptionsRpc,
  processKillRpc,
  processSnapshotRpc,
} from "../../shared/process-monitor";
import { createProcessInspector } from "../platform";
import { createHogwatcherAgentTool } from "./agent-tool";
import { fetchInvestigatorOptions, spawnInvestigatorAgent } from "./investigate";
import { SnapshotService } from "./snapshot";
import { executeStop } from "./stop";

export function registerProcessMonitor(server: PluginServerContext) {
  const inspector = createProcessInspector();
  const settings = server.registerSettings(hogwatcherSettings);

  async function readCurrentSettings() {
    const state = await settings.read();
    if (state.status === "ready") return state.values;
    return {
      provider: "",
      modeId: "",
      thinkingOptionId: "medium",
      extraInstructions: "",
      ignorePatterns: "",
      allowStalePatterns: DEFAULT_EXEMPT_PATTERNS,
      staleIdleMinutes: 60,
      showWorkspaceMemoryBadge: true,
      workspaceBadgeMinMemoryMb: 50,
      workspaceBadgeMinCpuPercent: 10,
      enableAgentTool: false,
    };
  }

  const snapshots = new SnapshotService(inspector, readCurrentSettings);
  const agentTool = createHogwatcherAgentTool(snapshots);

  const unsubSettings = settings.subscribe(() => {
    snapshots.invalidate();
  });

  const removeArchiveHook = server.addHook("agent.archive.after", async ({ agent }) => {
    snapshots.markAgentEnded(agent.id);
  });

  const removeCloseHook = server.addHook("agent.close.after", async ({ agent }) => {
    snapshots.markAgentEnded(agent.id);
  });

  const removeWsArchiveHook = server.addHook("workspace.archive.after", async ({ workspace }) => {
    snapshots.markWorkspaceArchived(workspace.id);
  });

  const removeOpenHook = server.addHook("agent.open.before", async ({ request }) => {
    const maybeAgentId =
      "agentId" in request && typeof request.agentId === "string" ? request.agentId : null;
    if (maybeAgentId) {
      snapshots.markAgentActive(maybeAgentId);
    }
    if (request.purpose === "history" || request.background) return;
    const current = await readCurrentSettings();
    if (!current.enableAgentTool) return;
    return {
      ...request,
      tools: [...request.tools, agentTool],
    };
  });

  server.handle(processSnapshotRpc, async ({ forceRefresh }, { paseo }) => {
    const { data } = await snapshots.getSnapshot(paseo, Boolean(forceRefresh));
    return data;
  });

  server.handle(processKillRpc, async ({ scope, targets }, { paseo }) => {
    const snapshot = await snapshots.getSnapshot(paseo, true);
    const result = await executeStop({ scope, targets, snapshot, inspector });
    snapshots.invalidate();
    return result;
  });

  server.handle(processInvestigatorOptionsRpc, async (_input, { paseo }) => {
    const current = await readCurrentSettings();
    return fetchInvestigatorOptions(paseo, current.provider);
  });

  server.handle(
    processInvestigateRpc,
    async ({ targets, workspaceId, sessionTitle, provider: requestedProvider }, { paseo }) => {
      const snapshot = await snapshots.getSnapshot(paseo, false);
      const current = await readCurrentSettings();
      return spawnInvestigatorAgent({
        targets,
        workspaceId,
        sessionTitle,
        requestedProvider,
        config: current,
        snapshot,
        paseo,
      });
    },
  );

  return {
    async getSnapshot(paseo: PluginHandlerContext["paseo"], forceRefresh = false) {
      const { data } = await snapshots.getSnapshot(paseo, forceRefresh);
      return data;
    },
    async dispose() {
      unsubSettings();
      removeArchiveHook();
      removeCloseHook();
      removeWsArchiveHook();
      removeOpenHook();
      await inspector.dispose();
    },
  };
}
