import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { formatCpu, formatMemory } from "../../shared/format";
import {
  type ProcessSnapshot,
  processInvestigatorOptionsRpc,
  processSnapshotRpc,
} from "../../shared/process-monitor";

const QUERY_KEY = ["hogwatcher-process-monitor-snapshot"] as const;
const INVESTIGATOR_OPTIONS_KEY = ["hogwatcher-investigator-options"] as const;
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

interface RawBadgeEvaluation {
  supported: boolean;
  lingeringCount: number;
  hasWorkspace: boolean;
  wantsMemory: boolean;
  wantsCpu: boolean;
  memoryLabel: string | null;
  cpuLabel: string | null;
}

const UNSUPPORTED_RAW_BADGE: RawBadgeEvaluation = {
  supported: false,
  lingeringCount: 0,
  hasWorkspace: false,
  wantsMemory: false,
  wantsCpu: false,
  memoryLabel: null,
  cpuLabel: null,
};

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

export function useInvestigatorOptions(enabled = true) {
  const fetchOptions = useRpc(processInvestigatorOptionsRpc);
  return useQuery({
    queryKey: INVESTIGATOR_OPTIONS_KEY,
    queryFn: () => fetchOptions({}),
    enabled,
    staleTime: 60_000,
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
    (data: ProcessSnapshot): RawBadgeEvaluation => {
      if (!data.capabilities.supported) return UNSUPPORTED_RAW_BADGE;
      let lingering = 0;
      for (const session of data.lingeringSessions) {
        if (session.workspaceId === workspaceId) {
          lingering += session.processes.length;
        }
      }
      if (lingering > 0) {
        return {
          supported: true,
          lingeringCount: lingering,
          hasWorkspace: false,
          wantsMemory: false,
          wantsCpu: false,
          memoryLabel: null,
          cpuLabel: null,
        };
      }

      const ws = data.activeWorkspaces.find((w) => w.workspaceId === workspaceId);
      if (!ws || !showUsage) {
        return {
          supported: true,
          lingeringCount: 0,
          hasWorkspace: Boolean(ws),
          wantsMemory: false,
          wantsCpu: false,
          memoryLabel: null,
          cpuLabel: null,
        };
      }

      const rssMb = ws.rssKb / 1024;
      const wantsMemory = minMemoryMb >= 0 && rssMb >= minMemoryMb;
      const wantsCpu = minCpuPercent >= 0 && ws.cpuPercent >= minCpuPercent;
      return {
        supported: true,
        lingeringCount: 0,
        hasWorkspace: true,
        wantsMemory,
        wantsCpu,
        memoryLabel: formatMemory(ws.rssKb),
        cpuLabel: formatCpu(ws.cpuPercent),
      };
    },
    [workspaceId, showUsage, minMemoryMb, minCpuPercent],
  );

  const { data: raw } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => fetchSnapshot({ forceRefresh: false }),
    refetchInterval: 15000,
    staleTime: 2500,
    select,
  });

  const settingsKey = `${minMemoryMb}:${minCpuPercent}`;
  const [latched, setLatched] = useState<{ showMemory: boolean; showCpu: boolean }>(() => {
    const existing = badgeVisibilityByWorkspace.get(workspaceId);
    if (
      existing &&
      existing.settingsKey === settingsKey &&
      Date.now() - existing.checkedAtMs < WORKSPACE_BADGE_VISIBILITY_INTERVAL_MS
    ) {
      return { showMemory: existing.showMemory, showCpu: existing.showCpu };
    }
    return { showMemory: false, showCpu: false };
  });

  useEffect(() => {
    if (!raw || !raw.supported || !raw.hasWorkspace || !showUsage || raw.lingeringCount > 0) {
      if (raw && !raw.hasWorkspace && raw.lingeringCount === 0) {
        badgeVisibilityByWorkspace.delete(workspaceId);
      }
      return;
    }

    const nowMs = Date.now();
    const prev = badgeVisibilityByWorkspace.get(workspaceId);
    if (
      prev &&
      prev.settingsKey === settingsKey &&
      nowMs - prev.checkedAtMs < WORKSPACE_BADGE_VISIBILITY_INTERVAL_MS
    ) {
      setLatched((curr) =>
        curr.showMemory === prev.showMemory && curr.showCpu === prev.showCpu
          ? curr
          : { showMemory: prev.showMemory, showCpu: prev.showCpu },
      );
      return;
    }

    if (badgeVisibilityByWorkspace.has(workspaceId)) {
      badgeVisibilityByWorkspace.delete(workspaceId);
    } else if (badgeVisibilityByWorkspace.size >= WORKSPACE_BADGE_LATCH_MAX) {
      const oldest = badgeVisibilityByWorkspace.keys().next().value;
      if (oldest !== undefined) badgeVisibilityByWorkspace.delete(oldest);
    }
    const nextEntry: BadgeVisibilityLatch = {
      settingsKey,
      checkedAtMs: nowMs,
      showMemory: raw.wantsMemory,
      showCpu: raw.wantsCpu,
    };
    badgeVisibilityByWorkspace.set(workspaceId, nextEntry);
    setLatched((curr) =>
      curr.showMemory === nextEntry.showMemory && curr.showCpu === nextEntry.showCpu
        ? curr
        : { showMemory: nextEntry.showMemory, showCpu: nextEntry.showCpu },
    );
  }, [
    workspaceId,
    settingsKey,
    showUsage,
    raw?.supported,
    raw?.hasWorkspace,
    raw?.lingeringCount,
    raw?.wantsMemory,
    raw?.wantsCpu,
  ]);

  if (!raw || !raw.supported) return NONE_BADGE;
  if (raw.lingeringCount > 0) {
    return { kind: "lingering", count: raw.lingeringCount };
  }
  if (!showUsage || !raw.hasWorkspace || (!latched.showMemory && !latched.showCpu)) {
    return NONE_BADGE;
  }
  return {
    kind: "usage",
    memoryLabel: latched.showMemory ? raw.memoryLabel : null,
    cpuLabel: latched.showCpu ? raw.cpuLabel : null,
  };
}

export function useForceRefreshProcessSnapshot() {
  const fetchSnapshot = useRpc(processSnapshotRpc);
  const queryClient = useQueryClient();
  return useCallback(async () => {
    const data = await fetchSnapshot({ forceRefresh: true });
    queryClient.setQueryData(QUERY_KEY, data);
    return data;
  }, [fetchSnapshot, queryClient]);
}
