import type { ProcessRef } from "../../shared/process-monitor";
import type { ProcessInspector } from "../platform/types";
import { sameProcessIdentity } from "./attribution";
import type { SnapshotBundle } from "./snapshot";

export interface StopProcessesResult {
  stopped: number[];
  stillRunning: number[];
  failed: Array<{ pid: number; error: string }>;
}

/**
 * Re-verifies every target against a fresh server-side snapshot (PID + start time) before signaling.
 * Bulk scopes (`residual`, `idle`) are computed strictly on the server from verified items only.
 */
export async function executeStop(params: {
  scope: "pids" | "residual" | "idle";
  targets?: readonly ProcessRef[];
  snapshot: SnapshotBundle;
  inspector: ProcessInspector;
}): Promise<StopProcessesResult> {
  const { scope, targets, snapshot, inspector } = params;
  const stopped: number[] = [];
  const stillRunning: number[] = [];
  const failed: Array<{ pid: number; error: string }> = [];

  const resolvedTargets: ProcessRef[] = [];

  if (scope === "residual") {
    for (const session of snapshot.data.lingeringSessions) {
      if (session.unknown) continue;
      for (const proc of session.processes) {
        if (!proc.bulkStoppable) continue;
        resolvedTargets.push({ pid: proc.pid, startedAtMs: proc.startedAtMs });
      }
    }
  } else if (scope === "idle") {
    for (const ws of snapshot.data.activeWorkspaces) {
      for (const tab of ws.tabs) {
        for (const proc of tab.processes) {
          if (!proc.stale || !proc.bulkStoppable) continue;
          resolvedTargets.push({ pid: proc.pid, startedAtMs: proc.startedAtMs });
        }
      }
    }
  } else {
    for (const target of targets ?? []) {
      resolvedTargets.push(target);
    }
  }

  // Order targets top-down (parents before children) so supervisors (--watch, nodemon, pnpm)
  // receive SIGTERM before their children and cannot respawn them.
  const targetPidSet = new Set(resolvedTargets.map((t) => t.pid));
  const depthCache = new Map<number, number>();
  const getDepth = (pid: number): number => {
    const cached = depthCache.get(pid);
    if (cached !== undefined) return cached;
    let depth = 0;
    let cursor = snapshot.processByPid.get(pid)?.item.ppid ?? 0;
    const seen = new Set<number>([pid]);
    for (let steps = 0; steps < 32 && cursor > 1 && !seen.has(cursor); steps += 1) {
      seen.add(cursor);
      if (targetPidSet.has(cursor)) {
        depth += 1;
      }
      cursor = snapshot.processByPid.get(cursor)?.item.ppid ?? 0;
    }
    depthCache.set(pid, depth);
    return depth;
  };
  resolvedTargets.sort((a, b) => getDepth(a.pid) - getDepth(b.pid));

  const seenPids = new Set<number>();
  for (const ref of resolvedTargets) {
    if (seenPids.has(ref.pid)) continue;
    seenPids.add(ref.pid);

    const live = snapshot.processByPid.get(ref.pid);
    if (!live) {
      failed.push({ pid: ref.pid, error: "Process is no longer running or not attributed to Paseo." });
      continue;
    }
    if (!sameProcessIdentity(live.item.startedAtMs, ref.startedAtMs)) {
      failed.push({ pid: ref.pid, error: "PID was reused by a different process; skipped for safety." });
      continue;
    }

    const res = await inspector.stopProcess(
      { pid: live.item.pid, startedAtMs: live.item.startedAtMs },
      live.item.stateFlag,
    );
    if (res.outcome === "stopped" || res.outcome === "gone") {
      stopped.push(ref.pid);
    } else if (res.outcome === "still_running") {
      stillRunning.push(ref.pid);
    } else {
      failed.push({ pid: ref.pid, error: res.error ?? "Could not stop process." });
    }
  }

  return { stopped, stillRunning, failed };
}
