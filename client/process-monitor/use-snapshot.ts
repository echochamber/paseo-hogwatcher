import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { formatCpu, formatMemory } from "../../shared/format";
import { type ProcessSnapshot, processSnapshotRpc } from "../../shared/process-monitor";

export { formatCpu, formatMemory } from "../../shared/format";

const QUERY_KEY = ["hogwatcher-process-monitor-snapshot"] as const;
const WORKSPACE_BADGE_VISIBILITY_INTERVAL_MS = 3 * 60 * 1000;
const WORKSPACE_BADGE_LATCH_MAX = 500;

export interface FooterSnapshotSummary {
  trailingText: string;
  hasLingering: boolean;
}

export type WorkspaceBadgeSummary =
  | { kind: "none" }
  | { kind: "lingering"; count: number }
  | { kind: "usage"; memoryLabel: string | null; cpuLabel: string | null };

const NONE_BADGE: WorkspaceBadgeSummary = { kind: "none" };
const EMPTY_FOOTER: FooterSnapshotSummary = { trailingText: "", hasLingering: false };

interface BadgeVisibilityLatch {
  settingsKey: string;
  checkedAtMs: number;
  showMemory: boolean;
  showCpu: boolean;
}

const badgeVisibilityByWorkspace = new Map<string, BadgeVisibilityLatch>();

function evaluateLatchedVisibility(params: {
  workspaceId: string;
  settingsKey: string;
  wantsMemory: boolean;
  wantsCpu: boolean;
  nowMs: number;
}): { showMemory: boolean; showCpu: boolean } {
  const { workspaceId, settingsKey, wantsMemory, wantsCpu, nowMs } = params;
  const prev = badgeVisibilityByWorkspace.get(workspaceId);
  if (
    prev &&
    prev.settingsKey === settingsKey &&
    nowMs - prev.checkedAtMs < WORKSPACE_BADGE_VISIBILITY_INTERVAL_MS
  ) {
    return { showMemory: prev.showMemory, showCpu: prev.showCpu };
  }

  if (badgeVisibilityByWorkspace.has(workspaceId)) {
    badgeVisibilityByWorkspace.delete(workspaceId);
  } else if (badgeVisibilityByWorkspace.size >= WORKSPACE_BADGE_LATCH_MAX) {
    const oldest = badgeVisibilityByWorkspace.keys().next().value;
    if (oldest !== undefined) badgeVisibilityByWorkspace.delete(oldest);
  }
  badgeVisibilityByWorkspace.set(workspaceId, {
    settingsKey,
    checkedAtMs: nowMs,
    showMemory: wantsMemory,
    showCpu: wantsCpu,
  });
  return { showMemory: wantsMemory, showCpu: wantsCpu };
}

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
  options: {
    showUsage: boolean;
    minMemoryMb: number;
    minCpuPercent: number;
  },
): WorkspaceBadgeSummary {
  const { showUsage, minMemoryMb, minCpuPercent } = options;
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
      if (!showUsage) return NONE_BADGE;

      const ws = data.activeWorkspaces.find((w) => w.workspaceId === workspaceId);
      const rssMb = ws ? ws.rssKb / 1024 : 0;
      const cpuPercent = ws ? ws.cpuPercent : 0;
      const wantsMemory = Boolean(ws) && minMemoryMb >= 0 && rssMb >= minMemoryMb;
      const wantsCpu = Boolean(ws) && minCpuPercent >= 0 && cpuPercent >= minCpuPercent;
      const settingsKey = `${minMemoryMb}:${minCpuPercent}`;
      const { showMemory, showCpu } = evaluateLatchedVisibility({
        workspaceId,
        settingsKey,
        wantsMemory,
        wantsCpu,
        nowMs: Date.now(),
      });

      if (!ws || (!showMemory && !showCpu)) return NONE_BADGE;
      return {
        kind: "usage",
        memoryLabel: showMemory ? formatMemory(ws.rssKb) : null,
        cpuLabel: showCpu ? formatCpu(ws.cpuPercent) : null,
      };
    },
    [workspaceId, showUsage, minMemoryMb, minCpuPercent],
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
