import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { formatCpu, formatMemory } from "../../shared/format";
import { type ProcessSnapshot, processSnapshotRpc } from "../../shared/process-monitor";

export { formatCpu, formatMemory } from "../../shared/format";

const QUERY_KEY = ["hogwatcher-process-monitor-snapshot"] as const;
const WORKSPACE_MEMORY_BADGE_MIN_KB = 10 * 1024;
const WORKSPACE_CPU_BADGE_MIN_PERCENT = 1;

export interface FooterSnapshotSummary {
  trailingText: string;
  hasLingering: boolean;
}

export type WorkspaceBadgeSummary =
  | { kind: "none" }
  | { kind: "lingering"; count: number }
  | { kind: "usage"; memoryLabel: string | null; cpuLabel: string };

const NONE_BADGE: WorkspaceBadgeSummary = { kind: "none" };
const EMPTY_FOOTER: FooterSnapshotSummary = { trailingText: "", hasLingering: false };

function selectFooterSummary(data: ProcessSnapshot): FooterSnapshotSummary {
  if (!data.capabilities.supported) return EMPTY_FOOTER;
  const lingering = data.lingeringProcessCount;
  const trailingText =
    lingering > 0
      ? `${formatMemory(data.totalRssKb)} (${lingering} lingering)`
      : formatMemory(data.totalRssKb);
  return { trailingText, hasLingering: lingering > 0 };
}

export function useProcessSnapshot(fastPolling: boolean) {
  const fetchSnapshot = useRpc(processSnapshotRpc);
  return useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => fetchSnapshot({ forceRefresh: false }),
    refetchInterval: fastPolling ? 4000 : 15000,
    staleTime: 2500,
  });
}

export function useFooterSnapshotSummary(): FooterSnapshotSummary {
  const fetchSnapshot = useRpc(processSnapshotRpc);
  const { data } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => fetchSnapshot({ forceRefresh: false }),
    refetchInterval: 15000,
    staleTime: 2500,
    select: selectFooterSummary,
  });
  return data ?? EMPTY_FOOTER;
}

export function useWorkspaceBadgeSummary(
  workspaceId: string,
  showMemory: boolean,
): WorkspaceBadgeSummary {
  const fetchSnapshot = useRpc(processSnapshotRpc);
  const select = useCallback(
    (data: ProcessSnapshot): WorkspaceBadgeSummary => {
      if (!data.capabilities.supported) return NONE_BADGE;
      let lingering = 0;
      for (const session of data.lingeringSessions) {
        if (session.workspaceId === workspaceId) {
          lingering += session.processes.length;
        }
      }
      if (lingering > 0) {
        return { kind: "lingering", count: lingering };
      }
      if (!showMemory) return NONE_BADGE;
      const ws = data.activeWorkspaces.find((w) => w.workspaceId === workspaceId);
      if (!ws) return NONE_BADGE;
      const showMem = ws.rssKb >= WORKSPACE_MEMORY_BADGE_MIN_KB;
      const showCpuOnly = !showMem && ws.cpuPercent >= WORKSPACE_CPU_BADGE_MIN_PERCENT;
      if (!showMem && !showCpuOnly) return NONE_BADGE;
      return {
        kind: "usage",
        memoryLabel: showMem ? formatMemory(ws.rssKb) : null,
        cpuLabel: formatCpu(ws.cpuPercent),
      };
    },
    [workspaceId, showMemory],
  );

  const { data } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => fetchSnapshot({ forceRefresh: false }),
    refetchInterval: 15000,
    staleTime: 2500,
    select,
  });
  return data ?? NONE_BADGE;
}

export function useForceRefreshProcessSnapshot() {
  const fetchSnapshot = useRpc(processSnapshotRpc);
  const queryClient = useQueryClient();
  return async () => {
    const data = await fetchSnapshot({ forceRefresh: true });
    queryClient.setQueryData(QUERY_KEY, data);
    return data;
  };
}
