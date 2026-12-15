import { useCallback, useState } from "react";
import {
  FIXTURE_AGENTS,
  FIXTURE_INVESTIGATOR_OPTIONS,
  FIXTURE_SETTINGS,
  FIXTURE_SNAPSHOT,
  FIXTURE_WORKSPACES,
} from "./fixture";

export const PASEO_DARK_THEME = {
  colors: {
    surface0: "#0d1117",
    surface1: "#131922",
    surface2: "#1b232f",
    border: "#26303d",
    foreground: "#e6edf3",
    foregroundMuted: "#8b949e",
    accent: "#58a6ff",
    statusWarning: "#d99b43",
    statusDanger: "#e26d6d",
  },
};

export function useRpc(contract: { name: string }) {
  return useCallback(
    async (_input?: unknown) => {
      if (contract.name === "process-monitor.snapshot") {
        return FIXTURE_SNAPSHOT;
      }
      if (contract.name === "process-monitor.investigator-options") {
        return FIXTURE_INVESTIGATOR_OPTIONS;
      }
      if (contract.name === "process-monitor.kill") {
        return { stopped: [], stillRunning: [], failed: [] };
      }
      if (contract.name === "process-monitor.investigate") {
        return { agentId: "agent-explain" };
      }
      return {};
    },
    [contract.name],
  );
}

export function useSettings(_definition: unknown) {
  const [values, setValues] = useState(FIXTURE_SETTINGS);
  return {
    status: "ready" as const,
    values,
    revision: 1,
    saving: false,
    saveError: null as string | null,
    error: null as string | null,
    save: async (next: typeof FIXTURE_SETTINGS) => {
      setValues(next);
      return true;
    },
    reset: async () => {
      setValues(FIXTURE_SETTINGS);
      return true;
    },
  };
}

export function useWorkspaces() {
  return FIXTURE_WORKSPACES;
}

export function useAgent<T>(
  agentId: string,
  selector: (agent: { id: string; provider: string; title: string }) => T,
): T | undefined {
  const agent = FIXTURE_AGENTS[agentId];
  if (!agent) return undefined;
  return selector(agent);
}
