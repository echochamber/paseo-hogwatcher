import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { roundCpu } from "../../shared/format";
import type {
  AgentProcessGroup,
  ProcessItem,
  ProcessSnapshot,
  WorkspaceProcessGroup,
} from "../../shared/process-monitor";
import { safeRealpath } from "../platform/paths";
import type { ProcessExtraDetails, ProcessInspector } from "../platform/types";
import {
  type AgentMeta,
  type StickyAttributionRecord,
  type WorkspaceMeta,
  attributeProcesses,
  sameProcessIdentity,
} from "./attribution";
import { ProcessActivityTracker } from "./idle";
import { compileCommandPatterns, findMatchingPattern, matchesAnyPattern } from "./patterns";

export interface ProcessLookupEntry {
  item: ProcessItem;
  cwd: string | null;
  workspaceId: string | null;
  sessionTitle: string | null;
}

export interface SnapshotBundle {
  completedAtMs: number;
  data: ProcessSnapshot;
  processByPid: Map<number, ProcessLookupEntry>;
}

export interface SnapshotSettings {
  ignorePatterns: string;
  allowStalePatterns: string;
  staleIdleMinutes: number;
}

const SNAPSHOT_CACHE_TTL_MS = 2500;
const DETAILS_CACHE_TTL_MS = 15_000;
const AGENT_REFRESH_CACHE_TTL_MS = 60_000;
const MAX_TRACKED_ENDED_IDS = 2000;
const MAX_CACHED_RESOLVED_AGENTS = 500;

interface CachedProcessDetails {
  startedAtMs: number;
  fetchedAtMs: number;
  details: ProcessExtraDetails;
}

interface CachedResolvedAgent {
  meta: AgentMeta | null;
  fetchedAtMs: number;
}

function addBoundedId(set: Set<string>, id: string): void {
  if (set.has(id)) {
    set.delete(id);
  } else if (set.size >= MAX_TRACKED_ENDED_IDS) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(id);
}

function setBoundedResolvedAgent(
  cache: Map<string, CachedResolvedAgent>,
  id: string,
  entry: CachedResolvedAgent,
): void {
  if (cache.has(id)) {
    cache.delete(id);
  } else if (cache.size >= MAX_CACHED_RESOLVED_AGENTS) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(id, entry);
}

async function listAllPages<T>(
  fetchPage: (cursor?: string) => Promise<{
    entries: T[];
    pageInfo: { hasMore: boolean; nextCursor: string | null };
  }>,
  maxPages = 10,
): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  for (let page = 0; page < maxPages; page += 1) {
    const res = await fetchPage(cursor);
    all.push(...res.entries);
    const nextCursor = res.pageInfo.nextCursor;
    if (!res.pageInfo.hasMore || !nextCursor || seen.has(nextCursor)) break;
    seen.add(nextCursor);
    cursor = nextCursor;
  }
  return all;
}

export async function listAllWorkspaces(
  paseo: PluginHandlerContext["paseo"],
): Promise<Map<string, WorkspaceMeta>> {
  const entries = await listAllPages((cursor) =>
    paseo.workspaces.list({
      filter: { includeInternal: true, includeBackground: true },
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
    }),
  );

  const map = new Map<string, WorkspaceMeta>();
  await Promise.all(
    entries.map(async (ws) => {
      const directory = ws.workspaceDirectory ?? "";
      const realDirectory = directory ? await safeRealpath(directory) : "";
      map.set(ws.id, {
        id: ws.id,
        name: ws.name || ws.id.slice(0, 8),
        projectName: ws.projectDisplayName || null,
        directory,
        realDirectory,
        archived: ws.archivingAt !== null,
      });
    }),
  );
  return map;
}

async function listAllAgents(
  paseo: PluginHandlerContext["paseo"],
): Promise<Map<string, AgentMeta>> {
  const entries = await listAllPages((cursor) =>
    paseo.agents.list({
      filter: { includeArchived: false, includeInternal: true, includeBackground: true },
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
    }),
  );

  const map = new Map<string, AgentMeta>();
  for (const entry of entries) {
    const a = entry.agent;
    map.set(a.id, {
      id: a.id,
      workspaceId: a.workspaceId ?? null,
      title: a.title || `Session ${a.id.slice(0, 8)}`,
      status: a.status,
      archivedAt: a.archivedAt ?? null,
    });
  }
  return map;
}

function addProcessToGroup(
  map: Map<string, AgentProcessGroup>,
  key: string,
  create: () => AgentProcessGroup,
  row: ProcessItem,
): AgentProcessGroup {
  let group = map.get(key);
  if (!group) {
    group = create();
    map.set(key, group);
  }
  group.cpuPercent = roundCpu(group.cpuPercent + row.cpuPercent);
  group.rssKb += row.rssKb;
  if (row.stale) group.staleCount += 1;
  group.processes.push(row);
  return group;
}

export class SnapshotService {
  private readonly stickyByPid = new Map<number, StickyAttributionRecord>();
  private readonly stableStartByPid = new Map<number, number>();
  private readonly activityTracker = new ProcessActivityTracker();
  private readonly knownEndedAgentIds = new Set<string>();
  private readonly knownArchivedWorkspaceIds = new Set<string>();
  private readonly detailsCache = new Map<number, CachedProcessDetails>();
  private readonly resolvedAgentCache = new Map<string, CachedResolvedAgent>();

  private cached: SnapshotBundle | null = null;
  private inflight: Promise<SnapshotBundle> | null = null;
  private pendingForceRefresh: Promise<SnapshotBundle> | null = null;

  constructor(
    private readonly inspector: ProcessInspector,
    private readonly readSettings: () => Promise<SnapshotSettings>,
  ) {}

  markAgentEnded(agentId: string): void {
    addBoundedId(this.knownEndedAgentIds, agentId);
    this.resolvedAgentCache.delete(agentId);
    this.invalidate();
  }

  markAgentActive(agentId: string): void {
    const hadEnded = this.knownEndedAgentIds.delete(agentId);
    const hadCached = this.resolvedAgentCache.delete(agentId);
    if (hadEnded || hadCached) {
      this.invalidate();
    }
  }

  markWorkspaceArchived(workspaceId: string): void {
    addBoundedId(this.knownArchivedWorkspaceIds, workspaceId);
    this.invalidate();
  }

  invalidate(): void {
    this.cached = null;
  }

  async getSnapshot(
    paseo: PluginHandlerContext["paseo"],
    forceRefresh: boolean,
  ): Promise<SnapshotBundle> {
    const nowMs = Date.now();
    if (!forceRefresh && this.cached && nowMs - this.cached.completedAtMs < SNAPSHOT_CACHE_TTL_MS) {
      return this.cached;
    }
    if (this.inflight) {
      if (!forceRefresh) {
        return this.inflight;
      }
      if (!this.pendingForceRefresh) {
        const queued = this.inflight
          .catch(() => undefined)
          .then(() => this.startScan(paseo, true))
          .finally(() => {
            if (this.pendingForceRefresh === queued) {
              this.pendingForceRefresh = null;
            }
          });
        this.pendingForceRefresh = queued;
      }
      return this.pendingForceRefresh;
    }

    return this.startScan(paseo, forceRefresh);
  }

  private startScan(
    paseo: PluginHandlerContext["paseo"],
    forceRefresh: boolean,
  ): Promise<SnapshotBundle> {
    const promise = this.runScan(paseo, forceRefresh).finally(() => {
      if (this.inflight === promise) {
        this.inflight = null;
      }
    });
    this.inflight = promise;
    return promise;
  }

  private async runScan(
    paseo: PluginHandlerContext["paseo"],
    forceRefresh: boolean,
  ): Promise<SnapshotBundle> {
    const scanStartMs = Date.now();
    const [observed, workspaces, agents, currentSettings] = await Promise.all([
      this.inspector.listProcesses(scanStartMs),
      listAllWorkspaces(paseo),
      listAllAgents(paseo),
      this.readSettings(),
    ]);

    const capabilities = this.inspector.capabilities;
    if (!capabilities.supported) {
      const completedAtMs = Date.now();
      const empty: SnapshotBundle = {
        completedAtMs,
        data: {
          capturedAt: new Date(completedAtMs).toISOString(),
          capabilities,
          totalCpuPercent: 0,
          totalRssKb: 0,
          totalProcessCount: 0,
          lingeringProcessCount: 0,
          lingeringRssKb: 0,
          staleProcessCount: 0,
          lingeringSessions: [],
          unknownSessions: [],
          activeWorkspaces: [],
        },
        processByPid: new Map(),
      };
      this.cached = empty;
      return empty;
    }

    const ignoreMatchers = compileCommandPatterns(currentSettings.ignorePatterns);
    const exemptMatchers = compileCommandPatterns(currentSettings.allowStalePatterns);

    const livePids = new Set<number>(observed.map((p) => p.pid));
    this.activityTracker.prune(livePids);

    for (const pid of this.stableStartByPid.keys()) {
      if (!livePids.has(pid)) {
        this.stableStartByPid.delete(pid);
      }
    }
    for (const proc of observed) {
      const prevStart = this.stableStartByPid.get(proc.pid);
      if (prevStart !== undefined && sameProcessIdentity(prevStart, proc.startedAtMs)) {
        proc.startedAtMs = prevStart;
      } else {
        this.stableStartByPid.set(proc.pid, proc.startedAtMs);
      }
    }

    const attributed = attributeProcesses({
      observed,
      workspaces,
      agents,
      stickyByPid: this.stickyByPid,
      ignoreMatchers,
    });

    // Positively resolve any agentId present in process environments that wasn't in the active list.
    const missingAgentIds = new Set<string>();
    for (const item of attributed) {
      if (!item.agentId || agents.has(item.agentId)) continue;
      const cachedAgent = !forceRefresh ? this.resolvedAgentCache.get(item.agentId) : undefined;
      if (cachedAgent && scanStartMs - cachedAgent.fetchedAtMs < AGENT_REFRESH_CACHE_TTL_MS) {
        if (cachedAgent.meta) {
          agents.set(item.agentId, cachedAgent.meta);
        }
        continue;
      }
      missingAgentIds.add(item.agentId);
    }
    if (missingAgentIds.size > 0) {
      await Promise.all(
        [...missingAgentIds].slice(0, 25).map(async (id) => {
          try {
            const refreshed = await paseo.agents.ref(id).refresh();
            if (refreshed?.agent) {
              const a = refreshed.agent;
              const meta: AgentMeta = {
                id: a.id,
                workspaceId: a.workspaceId ?? null,
                title: a.title || `Session ${a.id.slice(0, 8)}`,
                status: a.status,
                archivedAt: a.archivedAt ?? null,
              };
              agents.set(a.id, meta);
              setBoundedResolvedAgent(this.resolvedAgentCache, id, {
                meta,
                fetchedAtMs: scanStartMs,
              });
            } else {
              setBoundedResolvedAgent(this.resolvedAgentCache, id, {
                meta: null,
                fetchedAtMs: scanStartMs,
              });
            }
          } catch {
            setBoundedResolvedAgent(this.resolvedAgentCache, id, {
              meta: null,
              fetchedAtMs: scanStartMs,
            });
          }
        }),
      );
    }

    for (const pid of this.detailsCache.keys()) {
      if (!livePids.has(pid)) {
        this.detailsCache.delete(pid);
      }
    }

    const staleDetailRefs: Array<{ pid: number; startedAtMs: number }> = [];
    for (const item of attributed) {
      const ref = { pid: item.proc.pid, startedAtMs: item.proc.startedAtMs };
      const cached = this.detailsCache.get(ref.pid);
      const isFresh =
        !forceRefresh &&
        cached !== undefined &&
        sameProcessIdentity(cached.startedAtMs, ref.startedAtMs) &&
        scanStartMs - cached.fetchedAtMs < DETAILS_CACHE_TTL_MS;
      if (!isFresh) {
        staleDetailRefs.push(ref);
      }
    }

    if (staleDetailRefs.length > 0) {
      const freshDetails = await this.inspector.inspectDetails(staleDetailRefs, scanStartMs);
      for (const ref of staleDetailRefs) {
        this.detailsCache.set(ref.pid, {
          startedAtMs: ref.startedAtMs,
          fetchedAtMs: scanStartMs,
          details: freshDetails.get(ref.pid) ?? {
            listeningPorts: [],
            lastOutputAgoSeconds: null,
          },
        });
      }
    }

    const extraDetailsByPid = new Map<number, ProcessExtraDetails>();
    for (const item of attributed) {
      const entry = this.detailsCache.get(item.proc.pid);
      if (entry && sameProcessIdentity(entry.startedAtMs, item.proc.startedAtMs)) {
        extraDetailsByPid.set(item.proc.pid, entry.details);
      }
    }

    // Mark parent wrappers of active TCP listeners so wrappers (e.g. fnm/pnpm/tsx) are not flagged idle,
    // and collect inherited descendant listening ports so `port:<n>` rules cover `--watch` / supervisor parents.
    const ppidByPid = new Map<number, number>();
    for (const p of observed) ppidByPid.set(p.pid, p.ppid);
    const directAgentRootPids = new Set<number>();
    for (const item of attributed) {
      if (item.isDirectAgentRoot) directAgentRootPids.add(item.proc.pid);
    }
    const pidsWithListeningDescendant = new Set<number>();
    const inheritedPortsByPid = new Map<number, Set<string>>();
    for (const [pid, details] of extraDetailsByPid) {
      if (details.listeningPorts.length === 0) continue;
      let cursor = ppidByPid.get(pid) ?? 0;
      for (let depth = 0; depth < 16 && cursor > 1; depth += 1) {
        if (directAgentRootPids.has(cursor)) break;
        pidsWithListeningDescendant.add(cursor);
        let portSet = inheritedPortsByPid.get(cursor);
        if (!portSet) {
          portSet = new Set<string>();
          inheritedPortsByPid.set(cursor, portSet);
        }
        for (const port of details.listeningPorts) portSet.add(port);
        const next = ppidByPid.get(cursor) ?? 0;
        if (next === cursor) break;
        cursor = next;
      }
    }
    const portIgnoreMatchers = ignoreMatchers.filter((m) => m.port !== null);

    const lingeringMap = new Map<string, AgentProcessGroup>();
    const unknownMap = new Map<string, AgentProcessGroup>();
    const activeTabsByWorkspace = new Map<string, Map<string, AgentProcessGroup>>();
    const sharedProjectByWsId = new Map<string, string | null>();
    const processByPid = new Map<number, ProcessLookupEntry>();

    let totalCpu = 0;
    let totalRssKb = 0;
    let includedProcessCount = 0;
    let lingeringProcessCount = 0;
    let lingeringRssKb = 0;
    let staleProcessCount = 0;

    for (const item of attributed) {
      const agent = item.agentId ? agents.get(item.agentId) : undefined;
      const ws = item.workspaceId ? workspaces.get(item.workspaceId) : undefined;

      // Live Paseo state always overrides cached lifecycle hook markers (an agent can close and reopen).
      let positivelyEndedAgent = false;
      if (item.agentId !== null) {
        if (agent !== undefined) {
          if (agent.archivedAt !== null || agent.status === "closed") {
            positivelyEndedAgent = true;
          } else {
            this.knownEndedAgentIds.delete(item.agentId);
          }
        } else if (this.knownEndedAgentIds.has(item.agentId)) {
          positivelyEndedAgent = true;
        }
      }

      let positivelyArchivedWs = false;
      if (item.workspaceId !== null) {
        if (ws !== undefined) {
          if (ws.archived) {
            positivelyArchivedWs = true;
          } else {
            this.knownArchivedWorkspaceIds.delete(item.workspaceId);
          }
        } else if (this.knownArchivedWorkspaceIds.has(item.workspaceId)) {
          positivelyArchivedWs = true;
        }
      }

      const isSharedFolder = item.sharedProjectName !== undefined && item.workspaceId !== null;
      const isUnknownAgent =
        item.agentId !== null && !agent && !this.knownEndedAgentIds.has(item.agentId);
      const isUnknownWs =
        !isSharedFolder &&
        item.agentId === null &&
        item.workspaceId !== null &&
        !ws &&
        !this.knownArchivedWorkspaceIds.has(item.workspaceId);

      const extras = extraDetailsByPid.get(item.proc.pid);
      const listeningPorts = extras?.listeningPorts ?? [];
      const lastOutputAgoSeconds = extras?.lastOutputAgoSeconds ?? null;
      const inheritedPorts = inheritedPortsByPid.get(item.proc.pid);
      const effectivePorts =
        inheritedPorts && inheritedPorts.size > 0
          ? [...new Set([...listeningPorts, ...inheritedPorts])]
          : listeningPorts;

      if (
        portIgnoreMatchers.length > 0 &&
        matchesAnyPattern(
          portIgnoreMatchers,
          item.proc.commandLine,
          item.proc.displayCommand,
          effectivePorts,
        )
      ) {
        continue;
      }

      const matchedExemptPattern = findMatchingPattern(
        exemptMatchers,
        item.proc.commandLine,
        item.proc.displayCommand,
        effectivePorts,
      );
      const isExempt = matchedExemptPattern !== null;

      const isConfirmedLingering =
        !isExempt && (item.agentId ? positivelyEndedAgent : positivelyArchivedWs);

      const fallsToWorkspace =
        !item.agentId ||
        (!isConfirmedLingering && !isUnknownAgent && !(agent && !positivelyEndedAgent));
      if (fallsToWorkspace && !isSharedFolder && (!ws || ws.archived) && isExempt) {
        continue;
      }

      const { cpuPercent, stale, staleLabel } = this.activityTracker.evaluate({
        proc: item.proc,
        nowMs: scanStartMs,
        isLingering: isConfirmedLingering || isUnknownAgent || isUnknownWs,
        isDirectAgentRoot: item.isDirectAgentRoot,
        exempt: isExempt,
        listeningPorts,
        hasListeningDescendant: pidsWithListeningDescendant.has(item.proc.pid),
        lastOutputAgoSeconds,
        staleIdleMinutes: currentSettings.staleIdleMinutes,
      });

      includedProcessCount += 1;
      totalCpu += cpuPercent;
      totalRssKb += item.proc.rssKb;
      if (stale) staleProcessCount += 1;

      // Never bulk-stop cwd-only matches, unknown sessions, exempt processes, or zombies.
      const bulkStoppable =
        item.attribution !== "cwd" &&
        !isExempt &&
        !isUnknownAgent &&
        !isUnknownWs &&
        item.proc.stateFlag !== "zombie" &&
        !item.isDirectAgentRoot;

      const processRow: ProcessItem = {
        pid: item.proc.pid,
        ppid: item.proc.ppid,
        startedAtMs: item.proc.startedAtMs,
        cpuPercent,
        rssKb: item.proc.rssKb,
        elapsed: item.proc.elapsed,
        elapsedSeconds: item.proc.elapsedSeconds,
        state: item.proc.state,
        stateFlag: item.proc.stateFlag,
        listeningPorts,
        lastOutputAgoSeconds,
        command: item.proc.displayCommand,
        fullCommand: item.proc.commandLine,
        attribution: item.attribution,
        detached: item.detached,
        stale,
        staleLabel,
        bulkStoppable,
        isDirectAgentRoot: item.isDirectAgentRoot,
        matchedExemptPattern,
      };

      processByPid.set(item.proc.pid, {
        item: processRow,
        cwd: item.proc.cwd,
        workspaceId: item.workspaceId,
        sessionTitle: agent?.title ?? ws?.name ?? null,
      });

      if (item.agentId) {
        if (isConfirmedLingering) {
          lingeringProcessCount += 1;
          lingeringRssKb += item.proc.rssKb;
          const statusLabel = agent?.archivedAt
            ? "archived"
            : agent?.status === "closed"
              ? "closed"
              : "ended";
          addProcessToGroup(
            lingeringMap,
            item.agentId,
            () => ({
              id: item.agentId!,
              kind: "agent",
              agentId: item.agentId,
              workspaceId: item.workspaceId,
              title: agent?.title ?? `Session ${item.agentId!.slice(0, 8)}`,
              subtitle: [ws?.projectName, ws?.name, statusLabel].filter(Boolean).join(" / ") || statusLabel,
              status: statusLabel,
              lingering: true,
              unknown: false,
              staleCount: 0,
              cpuPercent: 0,
              rssKb: 0,
              processes: [],
            }),
            processRow,
          );
          continue;
        }

        if (isUnknownAgent) {
          addProcessToGroup(
            unknownMap,
            item.agentId,
            () => ({
              id: `unknown:${item.agentId}`,
              kind: "agent",
              agentId: item.agentId,
              workspaceId: item.workspaceId,
              title: `Unknown session (${item.agentId!.slice(0, 8)})`,
              subtitle: "Not found on this daemon",
              status: "unknown",
              lingering: false,
              unknown: true,
              staleCount: 0,
              cpuPercent: 0,
              rssKb: 0,
              processes: [],
            }),
            processRow,
          );
          continue;
        }

        if (agent && !positivelyEndedAgent) {
          const wsId = item.workspaceId ?? agent.workspaceId ?? "unknown";
          let wsTabs = activeTabsByWorkspace.get(wsId);
          if (!wsTabs) {
            wsTabs = new Map();
            activeTabsByWorkspace.set(wsId, wsTabs);
          }
          addProcessToGroup(
            wsTabs,
            item.agentId,
            () => ({
              id: item.agentId!,
              kind: "agent",
              agentId: item.agentId,
              workspaceId: wsId,
              title: agent.title,
              subtitle: agent.status,
              status: agent.status,
              lingering: false,
              unknown: false,
              staleCount: 0,
              cpuPercent: 0,
              rssKb: 0,
              processes: [],
            }),
            processRow,
          );
          continue;
        }
        // Exempt utility from an ended session falls through to its active workspace if still open.
      }

      const wsId = item.workspaceId ?? "unknown";
      if (isSharedFolder) {
        sharedProjectByWsId.set(wsId, item.sharedProjectName ?? null);
        let wsTabs = activeTabsByWorkspace.get(wsId);
        if (!wsTabs) {
          wsTabs = new Map();
          activeTabsByWorkspace.set(wsId, wsTabs);
        }
        const groupKey = `shared-cwd:${wsId}`;
        addProcessToGroup(
          wsTabs,
          groupKey,
          () => ({
            id: groupKey,
            kind: "workspace_cwd",
            agentId: null,
            workspaceId: wsId,
            title: "Shared folder",
            subtitle: null,
            status: null,
            lingering: false,
            unknown: false,
            staleCount: 0,
            cpuPercent: 0,
            rssKb: 0,
            processes: [],
          }),
          processRow,
        );
        continue;
      }

      if (!ws || ws.archived) {
        if (positivelyArchivedWs) {
          lingeringProcessCount += 1;
          lingeringRssKb += item.proc.rssKb;
          addProcessToGroup(
            lingeringMap,
            `ws:${wsId}`,
            () => ({
              id: `ws:${wsId}`,
              kind: "terminal",
              agentId: null,
              workspaceId: wsId,
              title: ws?.name ?? `Archived workspace (${wsId.slice(0, 8)})`,
              subtitle: "archived workspace",
              status: "archived",
              lingering: true,
              unknown: false,
              staleCount: 0,
              cpuPercent: 0,
              rssKb: 0,
              processes: [],
            }),
            processRow,
          );
        } else {
          addProcessToGroup(
            unknownMap,
            `unknown-ws:${wsId}`,
            () => ({
              id: `unknown-ws:${wsId}`,
              kind: "terminal",
              agentId: null,
              workspaceId: wsId,
              title: `Unknown workspace (${wsId.slice(0, 8)})`,
              subtitle: "Not found on this daemon",
              status: "unknown",
              lingering: false,
              unknown: true,
              staleCount: 0,
              cpuPercent: 0,
              rssKb: 0,
              processes: [],
            }),
            processRow,
          );
        }
        continue;
      }

      let wsTabs = activeTabsByWorkspace.get(wsId);
      if (!wsTabs) {
        wsTabs = new Map();
        activeTabsByWorkspace.set(wsId, wsTabs);
      }
      const groupKey = item.attribution === "cwd" ? `cwd:${wsId}` : `terminal:${wsId}`;
      addProcessToGroup(
        wsTabs,
        groupKey,
        () => ({
          id: groupKey,
          kind: item.attribution === "cwd" ? "workspace_cwd" : "terminal",
          agentId: null,
          workspaceId: wsId,
          title: item.attribution === "cwd" ? "Other processes" : "Workspace terminals",
          subtitle: null,
          status: null,
          lingering: false,
          unknown: false,
          staleCount: 0,
          cpuPercent: 0,
          rssKb: 0,
          processes: [],
        }),
        processRow,
      );
    }

    const lingeringSessions = [...lingeringMap.values()]
      .map((g) => ({ ...g, processes: g.processes.sort((a, b) => b.rssKb - a.rssKb) }))
      .sort((a, b) => b.rssKb - a.rssKb);

    const unknownSessions = [...unknownMap.values()]
      .map((g) => ({ ...g, processes: g.processes.sort((a, b) => b.rssKb - a.rssKb) }))
      .sort((a, b) => b.rssKb - a.rssKb);

    const lingeringCountByWorkspace = new Map<string, number>();
    for (const session of lingeringSessions) {
      if (!session.workspaceId) continue;
      lingeringCountByWorkspace.set(
        session.workspaceId,
        (lingeringCountByWorkspace.get(session.workspaceId) ?? 0) + session.processes.length,
      );
    }

    const activeWorkspaces: WorkspaceProcessGroup[] = [];
    for (const [wsId, tabMap] of activeTabsByWorkspace) {
      const ws = workspaces.get(wsId);
      const tabs = [...tabMap.values()]
        .map((tab) => ({ ...tab, processes: tab.processes.sort((a, b) => b.rssKb - a.rssKb) }))
        .sort((a, b) => b.rssKb - a.rssKb);
      const wsCpu = roundCpu(tabs.reduce((sum, t) => sum + t.cpuPercent, 0));
      const wsRss = tabs.reduce((sum, t) => sum + t.rssKb, 0);
      const wsCount = tabs.reduce((sum, t) => sum + t.processes.length, 0);
      const wsStale = tabs.reduce((sum, t) => sum + t.staleCount, 0);
      const wsLingering = lingeringCountByWorkspace.get(wsId) ?? 0;

      const isShared = sharedProjectByWsId.has(wsId);
      activeWorkspaces.push({
        workspaceId: wsId,
        projectName: isShared ? (sharedProjectByWsId.get(wsId) ?? null) : (ws?.projectName ?? null),
        workspaceName: isShared ? "Shared folder" : (ws?.name ?? wsId.slice(0, 8)),
        cpuPercent: wsCpu,
        rssKb: wsRss,
        processCount: wsCount,
        lingeringCount: wsLingering,
        staleCount: wsStale,
        tabs,
      });
    }
    activeWorkspaces.sort((a, b) => b.rssKb - a.rssKb);

    const completedAtMs = Date.now();
    const bundle: SnapshotBundle = {
      completedAtMs,
      data: {
        capturedAt: new Date(completedAtMs).toISOString(),
        capabilities,
        totalCpuPercent: roundCpu(totalCpu),
        totalRssKb,
        totalProcessCount: includedProcessCount,
        lingeringProcessCount,
        lingeringRssKb,
        staleProcessCount,
        lingeringSessions,
        unknownSessions,
        activeWorkspaces,
      },
      processByPid,
    };

    this.cached = bundle;
    return bundle;
  }
}
