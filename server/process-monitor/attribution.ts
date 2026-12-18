import type { AttributionSource } from "../../shared/process-monitor";
import { isInsideDir, normalizeExecutableName, normalizePathForCompare } from "../platform/paths";
import type { ObservedProcess } from "../platform/types";
import { type CommandMatcher, matchesAnyPattern } from "./patterns";

export interface WorkspaceMeta {
  id: string;
  name: string;
  projectName: string | null;
  directory: string;
  realDirectory: string;
  archived: boolean;
}

export interface AgentMeta {
  id: string;
  workspaceId: string | null;
  title: string;
  status: string;
  archivedAt: string | null;
}

export interface AttributedProcess {
  proc: ObservedProcess;
  agentId: string | null;
  workspaceId: string | null;
  /** Set when cwd matches a directory shared by 2+ active workspaces in the same project. */
  sharedProjectName?: string | null;
  attribution: AttributionSource;
  detached: boolean;
  isDirectAgentRoot: boolean;
}

const IGNORED_SYSTEM_BASENAMES = new Set([
  "paseo",
  "electron",
  "electron helper",
  "paseo helper",
  "paseo helper (renderer)",
  "paseo helper (gpu)",
  "paseo helper (plugin)",
  "mdworker",
  "mdworker_shared",
  "spotlight",
  "gitstatusd",
  "fseventsd",
]);

export function isIgnoredSystemCommand(executable: string, commandLine: string): boolean {
  const base = normalizeExecutableName(executable);
  if (IGNORED_SYSTEM_BASENAMES.has(base)) return true;
  if (base.startsWith("paseo helper") || base.startsWith("gitstatusd")) return true;
  const lowerCmd = commandLine.toLowerCase();
  if (lowerCmd.includes("paseo helper")) return true;
  if (lowerCmd.includes(".app/contents/frameworks/") && lowerCmd.includes("helper")) return true;
  if (
    lowerCmd.includes("paseo") &&
    (lowerCmd.includes("terminal-worker") ||
      lowerCmd.includes("plugin-process") ||
      lowerCmd.includes("@getpaseo/server"))
  ) {
    return true;
  }
  return false;
}

/** Excludes this plugin subprocess, its ancestor chain up to the daemon, and its own descendants. */
export function getExcludedPids(procs: ReadonlyMap<number, ObservedProcess>): Set<number> {
  const excluded = new Set<number>([process.pid]);

  let cursor = process.pid;
  for (let depth = 0; depth < 16; depth += 1) {
    const entry = procs.get(cursor);
    if (!entry || entry.ppid <= 1 || entry.ppid === cursor) break;
    excluded.add(entry.ppid);
    cursor = entry.ppid;
  }

  // Also exclude all direct/transitive children of this plugin process (e.g. ps, lsof, PowerShell helper).
  const queue = [process.pid];
  while (queue.length > 0) {
    const parent = queue.shift()!;
    for (const proc of procs.values()) {
      if (proc.ppid === parent && !excluded.has(proc.pid)) {
        excluded.add(proc.pid);
        queue.push(proc.pid);
      }
    }
  }

  return excluded;
}

export interface StickyAttributionRecord {
  pid: number;
  startedAtMs: number;
  agentId: string | null;
  workspaceId: string | null;
  attribution: AttributionSource;
}

export function sameProcessIdentity(aStartedAtMs: number, bStartedAtMs: number): boolean {
  if (aStartedAtMs === 0 || bStartedAtMs === 0) return aStartedAtMs === bStartedAtMs;
  // Allow 5s tolerance for 1s-rounded `etime` on macOS.
  return Math.abs(aStartedAtMs - bStartedAtMs) <= 5000;
}

export type CwdWorkspaceMatch =
  | { kind: "workspace"; workspace: WorkspaceMeta }
  | { kind: "shared_project"; sharedWorkspaceId: string; projectName: string | null };

export function isInsideWorkspaceDir(
  cwd: string,
  ws: Pick<WorkspaceMeta, "directory" | "realDirectory">,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!ws.directory) return false;
  if (isInsideDir(cwd, ws.directory, platform)) return true;
  return (
    ws.realDirectory !== ws.directory && isInsideDir(cwd, ws.realDirectory, platform)
  );
}

export function matchWorkspaceByCwd(
  cwd: string,
  workspaces: readonly WorkspaceMeta[],
  platform: NodeJS.Platform = process.platform,
): CwdWorkspaceMatch | null {
  let matchedDirKey: string | null = null;
  let bestLen = -1;
  const matchedWorkspaces: WorkspaceMeta[] = [];

  for (const ws of workspaces) {
    if (!isInsideWorkspaceDir(cwd, ws, platform)) continue;
    const insideDir = isInsideDir(cwd, ws.directory, platform);

    const matchedPath = insideDir ? ws.directory : ws.realDirectory;
    const matchLen = normalizePathForCompare(matchedPath, platform).length;
    const dirKey = normalizePathForCompare(ws.realDirectory || ws.directory, platform);
    if (dirKey === matchedDirKey) {
      // Collect every workspace sharing the deepest matched directory.
      bestLen = Math.max(bestLen, matchLen);
      matchedWorkspaces.push(ws);
    } else if (matchLen > bestLen) {
      bestLen = matchLen;
      matchedDirKey = dirKey;
      matchedWorkspaces.length = 0;
      matchedWorkspaces.push(ws);
    }
  }

  if (matchedWorkspaces.length === 0) return null;
  if (matchedWorkspaces.length === 1) {
    return { kind: "workspace", workspace: matchedWorkspaces[0]! };
  }
  const projectName = matchedWorkspaces.find((w) => w.projectName)?.projectName ?? null;
  return {
    kind: "shared_project",
    sharedWorkspaceId: `shared:${projectName ?? matchedDirKey}`,
    projectName,
  };
}

export function attributeProcesses(params: {
  observed: readonly ObservedProcess[];
  workspaces: ReadonlyMap<string, WorkspaceMeta>;
  agents: ReadonlyMap<string, AgentMeta>;
  stickyByPid: Map<number, StickyAttributionRecord>;
  ignoreMatchers: readonly CommandMatcher[];
  platform?: NodeJS.Platform;
}): AttributedProcess[] {
  const {
    observed,
    agents,
    stickyByPid,
    ignoreMatchers,
  } = params;

  const procsByPid = new Map<number, ObservedProcess>();
  for (const p of observed) procsByPid.set(p.pid, p);

  for (const [pid, record] of stickyByPid) {
    const live = procsByPid.get(pid);
    if (!live || !sameProcessIdentity(live.startedAtMs, record.startedAtMs)) {
      stickyByPid.delete(pid);
    }
  }

  const excluded = getExcludedPids(procsByPid);

  const preliminary: Array<{
    proc: ObservedProcess;
    agentId: string | null;
    workspaceId: string | null;
    attribution: AttributionSource;
  }> = [];

  for (const proc of observed) {
    if (excluded.has(proc.pid) || isIgnoredSystemCommand(proc.executable, proc.commandLine)) {
      continue;
    }
    if (matchesAnyPattern(ignoreMatchers, proc.commandLine, proc.displayCommand)) {
      continue;
    }

    let agentId = proc.paseoEnv?.agentId ?? null;
    let workspaceId = proc.paseoEnv?.workspaceId ?? null;
    let attribution: AttributionSource | null = agentId || workspaceId ? "env" : null;

    // Sticky attribution survives parent death and hidden environments.
    if (!attribution) {
      const sticky = stickyByPid.get(proc.pid);
      if (sticky && sameProcessIdentity(proc.startedAtMs, sticky.startedAtMs)) {
        agentId = sticky.agentId;
        workspaceId = sticky.workspaceId;
        attribution = sticky.attribution;
      }
    }

    // Walk up parent tree for env-scrubbed children (`env -i`).
    if (!attribution) {
      let cursorPid = proc.ppid;
      for (let depth = 0; depth < 24 && cursorPid > 1; depth += 1) {
        if (excluded.has(cursorPid)) break;
        const parentProc = procsByPid.get(cursorPid);
        if (!parentProc) break;
        if (parentProc.paseoEnv && (parentProc.paseoEnv.agentId || parentProc.paseoEnv.workspaceId)) {
          agentId = parentProc.paseoEnv.agentId;
          workspaceId = parentProc.paseoEnv.workspaceId;
          attribution = "ppid";
          break;
        }
        const parentSticky = stickyByPid.get(cursorPid);
        if (parentSticky && sameProcessIdentity(parentProc.startedAtMs, parentSticky.startedAtMs)) {
          agentId = parentSticky.agentId;
          workspaceId = parentSticky.workspaceId;
          attribution = "ppid";
          break;
        }
        if (parentProc.ppid === cursorPid) break;
        cursorPid = parentProc.ppid;
      }
    }

    if (!attribution) continue;

    if (!workspaceId && agentId) {
      workspaceId = agents.get(agentId)?.workspaceId ?? null;
    }

    if (attribution === "env" || attribution === "ppid") {
      stickyByPid.set(proc.pid, {
        pid: proc.pid,
        startedAtMs: proc.startedAtMs,
        agentId,
        workspaceId,
        attribution,
      });
    }

    preliminary.push({
      proc,
      agentId,
      workspaceId,
      attribution,
    });
  }

  const agentByPid = new Map<number, string>();
  for (const item of preliminary) {
    if (item.agentId) agentByPid.set(item.proc.pid, item.agentId);
  }

  const detachedCache = new Map<number, boolean>();
  const isDetachedProcess = (pid: number): boolean => {
    const cached = detachedCache.get(pid);
    if (cached !== undefined) return cached;

    const visited: number[] = [];
    const seen = new Set<number>();
    let cursor = pid;
    let detached = false;
    for (let depth = 0; depth < 24; depth += 1) {
      if (excluded.has(cursor) || seen.has(cursor)) break;
      const cachedCursor = detachedCache.get(cursor);
      if (cachedCursor !== undefined) {
        detached = cachedCursor;
        break;
      }
      const entry = procsByPid.get(cursor);
      if (!entry) break;
      seen.add(cursor);
      visited.push(cursor);
      if (entry.orphaned) {
        detached = true;
        break;
      }
      if (entry.ppid <= 1 || entry.ppid === cursor) break;
      cursor = entry.ppid;
    }

    for (const v of visited) {
      detachedCache.set(v, detached);
    }
    return detached;
  };

  return preliminary.map((item) => {
    const parentSameAgent =
      item.agentId !== null && agentByPid.get(item.proc.ppid) === item.agentId;
    const isDirectAgentRoot = item.agentId !== null && !parentSameAgent;
    return {
      ...item,
      detached: isDetachedProcess(item.proc.pid),
      isDirectAgentRoot,
    };
  });
}
