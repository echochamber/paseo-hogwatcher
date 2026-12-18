import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ProcessInspector, ObservedProcess } from "../platform/types";
import {
  attributeProcesses,
  isIgnoredSystemCommand,
  matchWorkspaceByCwd,
  type StickyAttributionRecord,
} from "./attribution";
import { createHogwatcherAgentTool, scoreReapCandidate } from "./agent-tool";
import {
  isInteractiveShell,
  isManagedToolServer,
  isTestRunnerCommand,
  ProcessActivityTracker,
} from "./idle";
import { spawnInvestigatorAgent } from "./investigate";
import { compileCommandPatterns, findMatchingPattern, matchesAnyPattern } from "./patterns";
import { SnapshotService, type SnapshotBundle } from "./snapshot";
import { executeStop } from "./stop";
import { buildScopeOptions, filterSnapshotByScope } from "../../shared/process-monitor/scope";
import {
  buildWhitelistChoices,
  formatUnitPorts,
  groupProcessUnits,
} from "../../shared/process-monitor/units";

function makeProc(overrides: Partial<ObservedProcess> = {}): ObservedProcess {
  return {
    pid: 5000,
    ppid: 1,
    startedAtMs: 1_700_000_000_000,
    orphaned: false,
    executable: "node",
    commandLine: "node worker.js",
    displayCommand: "node worker.js",
    rssKb: 50_000,
    elapsed: "01:30:00",
    elapsedSeconds: 5400,
    cpuTimeMs: 1000,
    reportedCpuPercent: 0,
    state: "S",
    stateFlag: null,
    paseoEnv: null,
    cwd: null,
    ...overrides,
  };
}

describe("pattern matching", () => {
  it("splits strictly on newlines and strips stateful g/y regex flags", () => {
    const matchers = compileCommandPatterns("/agent-helper\\s+_serve/gi\n/foo{1,3}/y");
    assert.equal(matchers.length, 2);
    // Must match consistently on every consecutive call (no lastIndex alternation).
    for (let i = 0; i < 4; i += 1) {
      assert.equal(matchesAnyPattern(matchers, "python3 agent-helper _serve", "python3"), true);
      assert.equal(matchesAnyPattern(matchers, "foo", "foo"), true);
    }
  });

  it("caches compiled pattern arrays for identical raw strings", () => {
    const first = compileCommandPatterns("tmux\nwatchman");
    const second = compileCommandPatterns("tmux\nwatchman");
    assert.strictEqual(first, second);
  });
});

describe("snapshot details caching", () => {
  it("reuses cached process details across non-forced scans and bypasses on forceRefresh", async () => {
    let inspectCalls = 0;
    const proc = makeProc({
      pid: 7777,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_1" },
    });
    const inspector: ProcessInspector = {
      capabilities: {
        platform: "darwin",
        supported: true,
        unsupportedReason: null,
        env: true,
        cwd: true,
        state: true,
        ports: true,
        outputAge: true,
        gracefulStop: true,
      },
      async listProcesses() {
        return [proc];
      },
      async inspectDetails(refs) {
        inspectCalls += 1;
        return new Map(
          refs.map((r) => [r.pid, { listeningPorts: ["3000"], lastOutputAgoSeconds: 5 }]),
        );
      },
      async stopProcess() {
        return { outcome: "stopped" };
      },
      async dispose() {},
    };

    const fakePaseo = {
      workspaces: {
        async list() {
          return {
            entries: [
              {
                id: "wks_1",
                name: "App",
                projectDisplayName: "acme",
                workspaceDirectory: "/tmp/app",
                archivingAt: null,
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
      agents: {
        async list() {
          return {
            entries: [
              {
                agent: {
                  id: "agt_1",
                  workspaceId: "wks_1",
                  title: "Fix bug",
                  status: "running",
                  archivedAt: null,
                },
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
    } as never;

    const service = new SnapshotService(inspector, async () => ({
      ignorePatterns: "",
      allowStalePatterns: "",
      staleIdleMinutes: 60,
    }));

    const first = await service.getSnapshot(fakePaseo, false);
    assert.equal(inspectCalls, 1);
    assert.deepEqual(first.processByPid.get(7777)?.item.listeningPorts, ["3000"]);

    service.invalidate();
    const second = await service.getSnapshot(fakePaseo, false);
    assert.equal(inspectCalls, 1);
    assert.deepEqual(second.processByPid.get(7777)?.item.listeningPorts, ["3000"]);

    await service.getSnapshot(fakePaseo, true);
    assert.equal(inspectCalls, 2);
  });

  it("heals knownEndedAgentIds when a previously closed agent reopens as running and exposes fullCommand", async () => {
    const longCmd =
      "/opt/homebrew/bin/node /Users/dev/.claude/plugins/marketplaces/example-mcp/dist/server/index.js --stdio --verbose";
    const proc = makeProc({
      pid: 77510,
      ppid: 58469,
      commandLine: longCmd,
      displayCommand: "node /Users/dev/.claude/plugins/marketplaces/example-mcp/dist/...",
      paseoEnv: { agentId: "agt_reopened", workspaceId: "wks_1" },
    });
    const inspector: ProcessInspector = {
      capabilities: {
        platform: "darwin",
        supported: true,
        unsupportedReason: null,
        env: true,
        cwd: true,
        state: true,
        ports: true,
        outputAge: true,
        gracefulStop: true,
      },
      async listProcesses() {
        return [proc];
      },
      async inspectDetails() {
        return new Map();
      },
      async stopProcess() {
        return { outcome: "stopped" };
      },
      async dispose() {},
    };

    const fakePaseo = {
      workspaces: {
        async list() {
          return {
            entries: [
              {
                id: "wks_1",
                name: "App",
                projectDisplayName: "acme",
                workspaceDirectory: "/tmp/app",
                archivingAt: null,
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
      agents: {
        async list() {
          return {
            entries: [
              {
                agent: {
                  id: "agt_reopened",
                  workspaceId: "wks_1",
                  title: "Audit codebase",
                  status: "running",
                  archivedAt: null,
                },
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
    } as never;

    const service = new SnapshotService(inspector, async () => ({
      ignorePatterns: "",
      allowStalePatterns: "",
      staleIdleMinutes: 60,
    }));

    // Simulate an earlier `agent.close.after` before the user reopened/resumed the same agent.
    service.markAgentEnded("agt_reopened");

    const snap = await service.getSnapshot(fakePaseo, true);
    assert.equal(snap.data.lingeringSessions.length, 0);
    assert.equal(snap.data.activeWorkspaces.length, 1);
    assert.equal(snap.processByPid.get(77510)?.item.fullCommand, longCmd);
  });

  it("excludes cwd-only external processes (no Shared folder group) and exempts listener wrappers from idle", async () => {
    const sharedBg = makeProc({
      pid: 9101,
      ppid: 1,
      paseoEnv: null,
      cwd: "/tmp/shared-repo",
      commandLine: "claude bg-spare --bg-spare",
      displayCommand: "claude bg-spare --bg-spare",
      rssKb: 200_000,
    });
    const wrapper = makeProc({
      pid: 9102,
      ppid: 1,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_a" },
      cwd: "/tmp/shared-repo",
      commandLine: "node /Users/dev/.local/state/fnm_multishells/run.js",
      displayCommand: "node fnm_multishells/run.js",
      elapsedSeconds: 10_000,
      cpuTimeMs: 10,
      rssKb: 30_000,
    });
    const serverChild = makeProc({
      pid: 9103,
      ppid: 9102,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_a" },
      cwd: "/tmp/shared-repo",
      commandLine: "node vite dev",
      displayCommand: "node vite dev",
      elapsedSeconds: 10_000,
      cpuTimeMs: 10,
      rssKb: 50_000,
    });

    const inspector: ProcessInspector = {
      capabilities: {
        platform: "darwin",
        supported: true,
        unsupportedReason: null,
        env: true,
        cwd: true,
        state: true,
        ports: true,
        outputAge: true,
        gracefulStop: true,
      },
      async listProcesses() {
        return [sharedBg, wrapper, serverChild];
      },
      async inspectDetails() {
        return new Map([
          [9103, { listeningPorts: [":5185"], lastOutputAgoSeconds: null }],
        ]);
      },
      async stopProcess() {
        return { outcome: "stopped" };
      },
      async dispose() {},
    };

    const fakePaseo = {
      workspaces: {
        async list() {
          return {
            entries: [
              {
                id: "wks_a",
                name: "Workspace A",
                projectDisplayName: "acme-core",
                workspaceDirectory: "/tmp/shared-repo",
                archivingAt: null,
              },
              {
                id: "wks_b",
                name: "Workspace B",
                projectDisplayName: "acme-core",
                workspaceDirectory: "/tmp/shared-repo",
                archivingAt: null,
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
      agents: {
        async list() {
          return {
            entries: [
              {
                agent: {
                  id: "agt_1",
                  workspaceId: "wks_a",
                  title: "Fix prompt",
                  status: "running",
                  archivedAt: null,
                },
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
    } as never;

    const service = new SnapshotService(inspector, async () => ({
      ignorePatterns: "",
      allowStalePatterns: "",
      staleIdleMinutes: 60,
    }));

    const snap = await service.getSnapshot(fakePaseo, true);
    const wsA = snap.data.activeWorkspaces.find((w) => w.workspaceId === "wks_a");
    const sharedGroup = snap.data.activeWorkspaces.find((w) => w.workspaceId === "shared:acme-core");
    assert.ok(wsA);
    assert.equal(sharedGroup, undefined);
    assert.equal(wsA.processCount, 2); // Only wrapper + serverChild, NOT sharedBg!
    assert.equal(snap.processByPid.get(9101), undefined);
    assert.equal(snap.processByPid.get(9102)?.item.stale, false); // Wrapper exempted because child listens on :5185
  });
});

describe("attribution & sticky tracking", () => {
  it("preserves attribution via sticky map after parent exits and marks direct agent root", () => {
    const sticky = new Map<number, StickyAttributionRecord>();
    const workspaces = new Map([
      [
        "wks_1",
        {
          id: "wks_1",
          name: "App",
          projectName: "acme",
          directory: "/tmp/app",
          realDirectory: "/tmp/app",
          archived: false,
        },
      ],
    ]);
    const agents = new Map([
      ["agt_1", { id: "agt_1", workspaceId: "wks_1", title: "Fix bug", status: "idle", archivedAt: null }],
    ]);

    const parent = makeProc({
      pid: 6001,
      ppid: 1,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_1" },
    });
    const child = makeProc({
      pid: 6002,
      ppid: 6001,
      paseoEnv: null, // env -i scrubbed child
      commandLine: "esbuild --service",
      displayCommand: "esbuild --service",
    });

    const first = attributeProcesses({
      observed: [parent, child],
      workspaces,
      agents,
      stickyByPid: sticky,
      ignoreMatchers: [],
      platform: "darwin",
    });
    assert.equal(first.length, 2);
    assert.equal(first.find((a) => a.proc.pid === 6001)!.isDirectAgentRoot, true);
    assert.equal(first.find((a) => a.proc.pid === 6002)!.attribution, "ppid");
    assert.equal(first.find((a) => a.proc.pid === 6002)!.isDirectAgentRoot, false);

    // Parent exits; child reparented to PID 1 should stay attributed via sticky record.
    const second = attributeProcesses({
      observed: [{ ...child, ppid: 1, orphaned: true }],
      workspaces,
      agents,
      stickyByPid: sticky,
      ignoreMatchers: [],
      platform: "darwin",
    });
    assert.equal(second.length, 1);
    assert.equal(second[0]!.agentId, "agt_1");
  });

  it("excludes cwd-only external processes and OS-managed services while attributing Paseo-env processes", () => {
    const workspaces = new Map([
      [
        "wks_1",
        {
          id: "wks_1",
          name: "App",
          projectName: "acme",
          directory: "/tmp/app",
          realDirectory: "/tmp/app",
          archived: false,
        },
      ],
    ]);

    const launchdDaemon = makeProc({
      pid: 7001,
      ppid: 1,
      paseoEnv: null,
      cwd: "/tmp/app/telemetry",
      osManagedService: true,
      commandLine: "node receiver.mjs",
      displayCommand: "node receiver.mjs",
    });
    const strayOrphan = makeProc({
      pid: 7002,
      ppid: 1,
      paseoEnv: null,
      cwd: "/tmp/app/demo",
      osManagedService: false,
      commandLine: "python3 -m http.server 8090",
      displayCommand: "python3 -m http.server",
    });
    const explicitPaseo = makeProc({
      pid: 7003,
      ppid: 1,
      paseoEnv: { agentId: null, workspaceId: "wks_1" },
      cwd: "/tmp/app",
      osManagedService: true,
      commandLine: "node tagged.js",
      displayCommand: "node tagged.js",
    });

    const attributed = attributeProcesses({
      observed: [launchdDaemon, strayOrphan, explicitPaseo],
      workspaces,
      agents: new Map(),
      stickyByPid: new Map(),
      ignoreMatchers: [],
      platform: "darwin",
    });

    const pids = attributed.map((a) => a.proc.pid).sort();
    assert.deepEqual(pids, [7003]);
    assert.equal(attributed.find((a) => a.proc.pid === 7003)!.attribution, "env");
  });
});

describe("ProcessActivityTracker", () => {
  it("requires two consecutive uninterruptible samples before flagging hung I/O", () => {
    const tracker = new ProcessActivityTracker();
    const proc = makeProc({ state: "D", stateFlag: "uninterruptible", elapsedSeconds: 120 });

    const s1 = tracker.evaluate({
      proc,
      nowMs: 1_700_000_120_000,
      isLingering: false,
      isDirectAgentRoot: false,
      exempt: false,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      staleIdleMinutes: 60,
    });
    assert.equal(s1.stale, false);

    const s2 = tracker.evaluate({
      proc,
      nowMs: 1_700_000_125_000,
      isLingering: false,
      isDirectAgentRoot: false,
      exempt: false,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      staleIdleMinutes: 60,
    });
    assert.equal(s2.stale, true);
    assert.equal(s2.staleLabel, "hung I/O");
  });

  it("exempts active TCP listeners, exempt utilities, and fresh processes redirected to old log files", () => {
    const tracker = new ProcessActivityTracker();
    const devServer = makeProc({ pid: 7001, elapsedSeconds: 10_000, cpuTimeMs: 500 });
    const listenerRes = tracker.evaluate({
      proc: devServer,
      nowMs: 1_700_010_000_000,
      isLingering: false,
      isDirectAgentRoot: false,
      exempt: false,
      listeningPorts: [":3000"],
      lastOutputAgoSeconds: 7200,
      staleIdleMinutes: 60,
    });
    assert.equal(listenerRes.stale, false);

    // Fresh process (30s old) appending to a 3h-old log file must not be flagged "no output 3h".
    const fresh = makeProc({ pid: 7002, elapsedSeconds: 30, cpuTimeMs: 10 });
    const freshRes = tracker.evaluate({
      proc: fresh,
      nowMs: 1_700_010_000_000,
      isLingering: false,
      isDirectAgentRoot: false,
      exempt: false,
      listeningPorts: [],
      lastOutputAgoSeconds: 10_800,
      staleIdleMinutes: 60,
    });
    assert.equal(freshRes.stale, false);
  });

  it("computes delta CPU% across samples", () => {
    const tracker = new ProcessActivityTracker();
    const base = makeProc({ pid: 7003, cpuTimeMs: 1000, reportedCpuPercent: null });
    tracker.evaluate({
      proc: base,
      nowMs: 1_700_000_000_000,
      isLingering: false,
      isDirectAgentRoot: false,
      exempt: false,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      staleIdleMinutes: 60,
    });
    const next = tracker.evaluate({
      proc: { ...base, cpuTimeMs: 1500 }, // 500ms CPU over 2000ms wall = 25%
      nowMs: 1_700_000_002_000,
      isLingering: false,
      isDirectAgentRoot: false,
      exempt: false,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      staleIdleMinutes: 60,
    });
    assert.equal(next.cpuPercent, 25);
  });
});

describe("executeStop safety", () => {
  it("refuses PID reuse and excludes cwd-only / non-bulkStoppable rows from bulk idle stop", async () => {
    const stoppedPids: number[] = [];
    const fakeInspector: ProcessInspector = {
      capabilities: {
        platform: "darwin",
        supported: true,
        unsupportedReason: null,
        env: true,
        cwd: true,
        state: true,
        ports: true,
        outputAge: true,
        gracefulStop: true,
      },
      async listProcesses() {
        return [];
      },
      async inspectDetails() {
        return new Map();
      },
      async stopProcess(ref) {
        stoppedPids.push(ref.pid);
        return { outcome: "stopped" };
      },
      async dispose() {},
    };

    const cwdItem = {
      pid: 8001,
      ppid: 1,
      startedAtMs: 1_700_000_000_000,
      cpuPercent: 0,
      rssKb: 10_000,
      elapsed: "03:00:00",
      elapsedSeconds: 10_800,
      state: "S",
      stateFlag: null,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      command: "vim notes.md",
      attribution: "cwd" as const,
      detached: true,
      stale: true,
      staleLabel: "idle 3h",
      bulkStoppable: false,
    };

    const envItem = {
      ...cwdItem,
      pid: 8002,
      startedAtMs: 1_700_000_500_000,
      command: "esbuild --service",
      attribution: "env" as const,
      bulkStoppable: true,
    };

    const bundle: SnapshotBundle = {
      completedAtMs: Date.now(),
      data: {
        capturedAt: new Date().toISOString(),
        capabilities: fakeInspector.capabilities,
        totalCpuPercent: 0,
        totalRssKb: 20_000,
        totalProcessCount: 2,
        lingeringProcessCount: 0,
        lingeringRssKb: 0,
        staleProcessCount: 2,
        lingeringSessions: [],
        unknownSessions: [],
        activeWorkspaces: [
          {
            workspaceId: "wks_1",
            projectName: "acme",
            workspaceName: "App",
            cpuPercent: 0,
            rssKb: 20_000,
            processCount: 2,
            lingeringCount: 0,
            staleCount: 2,
            tabs: [
              {
                id: "tab_1",
                kind: "agent",
                agentId: "agt_1",
                workspaceId: "wks_1",
                title: "Tab",
                subtitle: null,
                status: "idle",
                lingering: false,
                unknown: false,
                staleCount: 2,
                cpuPercent: 0,
                rssKb: 20_000,
                processes: [cwdItem, envItem],
              },
            ],
          },
        ],
      },
      processByPid: new Map([
        [8001, { item: cwdItem, cwd: null, workspaceId: "wks_1", sessionTitle: "Tab" }],
        [8002, { item: envItem, cwd: null, workspaceId: "wks_1", sessionTitle: "Tab" }],
      ]),
    };

    // Bulk idle stop must stop 8002 (env) and skip 8001 (cwd-only).
    const idleRes = await executeStop({ scope: "idle", snapshot: bundle, inspector: fakeInspector });
    assert.deepEqual(idleRes.stopped, [8002]);
    assert.deepEqual(stoppedPids, [8002]);

    // Explicit stop with mismatched startedAtMs (reused PID) must fail safely.
    const reuseRes = await executeStop({
      scope: "pids",
      targets: [{ pid: 8002, startedAtMs: 1_600_000_000_000 }],
      snapshot: bundle,
      inspector: fakeInspector,
    });
    assert.equal(reuseRes.stopped.length, 0);
    assert.equal(reuseRes.failed.length, 1);
    assert.match(reuseRes.failed[0]!.error, /reused/i);
  });
});

describe("snapshot scoping", () => {
  it("filters by project, workspace, and session with recalculated totals and scope options", () => {
    const mkItem = (pid: number, rssKb: number, cpuPercent: number) => ({
      pid,
      ppid: 1,
      startedAtMs: 1_700_000_000_000,
      cpuPercent,
      rssKb,
      elapsed: "00:10:00",
      elapsedSeconds: 600,
      state: "S",
      stateFlag: null,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      command: `proc-${pid}`,
      attribution: "env" as const,
      detached: false,
      stale: false,
      staleLabel: null,
      bulkStoppable: true,
    });

    const snapshot = {
      capturedAt: new Date().toISOString(),
      capabilities: {
        platform: "darwin" as const,
        supported: true,
        unsupportedReason: null,
        env: true,
        cwd: true,
        state: true,
        ports: true,
        outputAge: true,
        gracefulStop: true,
      },
      totalCpuPercent: 18,
      totalRssKb: 350_000,
      totalProcessCount: 4,
      lingeringProcessCount: 1,
      lingeringRssKb: 50_000,
      staleProcessCount: 0,
      lingeringSessions: [
        {
          id: "agt_old",
          kind: "agent" as const,
          agentId: "agt_old",
          workspaceId: "wks_1",
          title: "Old session",
          subtitle: "proj-a / WS 1 / archived",
          status: "archived",
          lingering: true,
          unknown: false,
          staleCount: 0,
          cpuPercent: 1,
          rssKb: 50_000,
          processes: [mkItem(10, 50_000, 1)],
        },
      ],
      unknownSessions: [],
      activeWorkspaces: [
        {
          workspaceId: "wks_1",
          projectName: "proj-a",
          workspaceName: "WS 1",
          cpuPercent: 12,
          rssKb: 200_000,
          processCount: 2,
          lingeringCount: 1,
          staleCount: 0,
          tabs: [
            {
              id: "agt_1",
              kind: "agent" as const,
              agentId: "agt_1",
              workspaceId: "wks_1",
              title: "Tab 1",
              subtitle: "running",
              status: "running",
              lingering: false,
              unknown: false,
              staleCount: 0,
              cpuPercent: 10,
              rssKb: 150_000,
              processes: [mkItem(11, 150_000, 10)],
            },
            {
              id: "terminal:wks_1",
              kind: "terminal" as const,
              agentId: null,
              workspaceId: "wks_1",
              title: "Workspace terminals",
              subtitle: null,
              status: null,
              lingering: false,
              unknown: false,
              staleCount: 0,
              cpuPercent: 2,
              rssKb: 50_000,
              processes: [mkItem(12, 50_000, 2)],
            },
          ],
        },
        {
          workspaceId: "wks_2",
          projectName: "proj-b",
          workspaceName: "WS 2",
          cpuPercent: 5,
          rssKb: 100_000,
          processCount: 1,
          lingeringCount: 0,
          staleCount: 0,
          tabs: [
            {
              id: "agt_2",
              kind: "agent" as const,
              agentId: "agt_2",
              workspaceId: "wks_2",
              title: "Tab 2",
              subtitle: "idle",
              status: "idle",
              lingering: false,
              unknown: false,
              staleCount: 0,
              cpuPercent: 5,
              rssKb: 100_000,
              processes: [mkItem(13, 100_000, 5)],
            },
          ],
        },
      ],
    };

    const byProject = filterSnapshotByScope(snapshot, { kind: "project", projectName: "proj-a" });
    assert.equal(byProject.activeWorkspaces.length, 1);
    assert.equal(byProject.lingeringSessions.length, 1);
    assert.equal(byProject.totalRssKb, 250_000);
    assert.equal(byProject.totalCpuPercent, 13);
    assert.equal(byProject.totalProcessCount, 3);

    const byWs = filterSnapshotByScope(snapshot, { kind: "workspace", workspaceId: "wks_2" });
    assert.equal(byWs.activeWorkspaces.length, 1);
    assert.equal(byWs.lingeringSessions.length, 0);
    assert.equal(byWs.totalRssKb, 100_000);
    assert.equal(byWs.label.primary, "WS 2");
    assert.equal(byWs.label.secondary, "proj-b");

    const bySession = filterSnapshotByScope(snapshot, {
      kind: "session",
      sessionId: "agt_1",
      workspaceId: "wks_1",
    });
    assert.equal(bySession.activeWorkspaces.length, 1);
    assert.equal(bySession.activeWorkspaces[0]!.tabs.length, 1);
    assert.equal(bySession.totalRssKb, 150_000);
    assert.equal(bySession.totalCpuPercent, 10);
    assert.equal(bySession.label.primary, "Tab 1");

    const options = buildScopeOptions(snapshot);
    assert.equal(options[0]!.scope.kind, "all");
    assert.ok(options.some((o) => o.scope.kind === "project" && o.scope.projectName === "proj-a"));
    assert.ok(options.some((o) => o.scope.kind === "workspace" && o.scope.workspaceId === "wks_1"));
    assert.ok(options.some((o) => o.scope.kind === "session" && o.scope.sessionId === "agt_1"));
    assert.ok(options.some((o) => o.isLingering && o.scope.kind === "session"));
  });
});

describe("idle false-positive guards and system command filters", () => {
  it("ignores Paseo Helper, gitstatusd variants, and macOS .app Framework helpers", () => {
    assert.equal(isIgnoredSystemCommand("(Paseo", "(Paseo Helper (Pl)"), true);
    assert.equal(
      isIgnoredSystemCommand(
        "/Users/dev/.cache/gitstatus/gitstatusd-darwin-arm64",
        "/Users/dev/.cache/gitstatus/gitstatusd-darwin-arm64 -G v1.5.4",
      ),
      true,
    );
    assert.equal(
      isIgnoredSystemCommand(
        "/Applications/Visual",
        "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)",
      ),
      true,
    );
    assert.equal(isIgnoredSystemCommand("node", "node server.js"), false);
  });

  it("distinguishes interactive prompt shells from script-running shells", () => {
    assert.equal(isInteractiveShell("-zsh", "-zsh"), true);
    assert.equal(isInteractiveShell("-/bin/zsh", "-/bin/zsh"), true);
    assert.equal(isInteractiveShell("bash", "bash -l"), true);
    assert.equal(isInteractiveShell("zsh", "zsh /Users/dev/scripts/build.zsh"), false);
    assert.equal(isInteractiveShell("bash", "bash -c 'sleep 9999'"), false);
  });

  it("exempts live interactive shells and attached MCP/LSP servers from idle flags, but flags orphaned MCP servers", () => {
    const tracker = new ProcessActivityTracker();
    const nowMs = 1_700_030_000_000;

    const shellEval = tracker.evaluate({
      proc: makeProc({
        pid: 9001,
        executable: "-zsh",
        commandLine: "-zsh",
        elapsedSeconds: 86_400,
        cpuTimeMs: 100,
      }),
      nowMs,
      isLingering: false,
      isDirectAgentRoot: false,
      exempt: false,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      staleIdleMinutes: 60,
    });
    assert.equal(shellEval.stale, false);

    assert.equal(
      isManagedToolServer("node /Users/dev/.claude/plugins/marketplaces/example-mcp/dist/index.js"),
      true,
    );
    const liveMcpEval = tracker.evaluate({
      proc: makeProc({
        pid: 9002,
        ppid: 11453,
        orphaned: false,
        executable: "node",
        commandLine: "node /Users/dev/.claude/plugins/marketplaces/example-mcp/dist/index.js",
        elapsedSeconds: 25_000,
        cpuTimeMs: 100,
      }),
      nowMs,
      isLingering: false,
      isDirectAgentRoot: false,
      exempt: false,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      staleIdleMinutes: 60,
    });
    assert.equal(liveMcpEval.stale, false);

    const orphanedMcpEval = tracker.evaluate({
      proc: makeProc({
        pid: 9003,
        ppid: 1,
        orphaned: true,
        executable: "node",
        commandLine: "node /Users/dev/.claude/plugins/marketplaces/example-mcp/dist/index.js",
        elapsedSeconds: 25_000,
        cpuTimeMs: 100,
      }),
      nowMs,
      isLingering: false,
      isDirectAgentRoot: false,
      exempt: false,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      staleIdleMinutes: 60,
    });
    assert.equal(orphanedMcpEval.stale, true);
  });
});

describe("port-qualified patterns, process-tree units, and whitelist choices", () => {
  it("matches command + port:<n> rules and returns the matched rule string", () => {
    const matchers = compileCommandPatterns(
      "acme-review-server/server/cli.mjs port:4317\nport:9999\n/vite/i port:57753",
    );
    assert.equal(
      findMatchingPattern(
        matchers,
        "node /Users/dev/Code/acme-review-server/server/cli.mjs serve",
        "node cli.mjs",
        [":4317"],
      ),
      "acme-review-server/server/cli.mjs port:4317",
    );
    assert.equal(
      findMatchingPattern(
        matchers,
        "node /Users/dev/Code/acme-review-server/server/cli.mjs serve",
        "node cli.mjs",
        [":4318"],
      ),
      null,
    );
    assert.equal(findMatchingPattern(matchers, "any-cmd", "any-cmd", [":9999"]), "port:9999");
    assert.equal(findMatchingPattern(matchers, "vite dev", "vite dev", ["57753"]), "/vite/i port:57753");
  });

  it("groups supervisor + child trees into one unit with top-down stopTargets while keeping agent roots flat", () => {
    const baseItem = {
      startedAtMs: 1_700_000_000_000,
      elapsed: "01:00:00",
      elapsedSeconds: 3600,
      state: "S",
      stateFlag: null,
      lastOutputAgoSeconds: null,
      attribution: "env" as const,
      detached: false,
      stale: false,
      staleLabel: null,
      bulkStoppable: true,
    };

    const units = groupProcessUnits(
      [
        {
          ...baseItem,
          pid: 100,
          ppid: 1,
          rssKb: 250_000,
          cpuPercent: 1.0,
          listeningPorts: [":61248"],
          command: "antigravity acp",
          isDirectAgentRoot: true,
        },
        {
          ...baseItem,
          pid: 101,
          ppid: 100,
          rssKb: 40_000,
          cpuPercent: 0.0,
          listeningPorts: [],
          command: "node mcp-server.mjs",
          isDirectAgentRoot: false,
        },
        {
          ...baseItem,
          pid: 200,
          ppid: 1,
          rssKb: 34_000,
          cpuPercent: 0.1,
          listeningPorts: [],
          command: "node --watch server/cli.mjs",
          isDirectAgentRoot: false,
        },
        {
          ...baseItem,
          pid: 201,
          ppid: 200,
          rssKb: 476_000,
          cpuPercent: 0.4,
          listeningPorts: [":4317"],
          command: "server/cli.mjs serve",
          isDirectAgentRoot: false,
        },
      ],
      "memory",
    );

    // 200+201 collapse into 1 unit (510 MB), while 100 (agent root) and 101 stay separate.
    assert.equal(units.length, 3);
    assert.equal(units[0]!.root.pid, 200);
    assert.equal(units[0]!.processes.length, 2);
    assert.equal(units[0]!.rssKb, 510_000);
    assert.deepEqual(units[0]!.listeningPorts, [":4317"]);
    // Parent 200 must be signaled before child 201.
    assert.deepEqual(
      units[0]!.stopTargets.map((t) => t.pid),
      [200, 201],
    );
    assert.equal(formatUnitPorts([":57753", ":4317", ":8080"], 2), ":4317, :8080 +1");
  });

  it("builds concrete whitelist choices with port-first default when listening", () => {
    const choicesWithPort = buildWhitelistChoices({
      pid: 57178,
      ppid: 57155,
      startedAtMs: 1_700_000_000_000,
      cpuPercent: 0.1,
      rssKb: 476_000,
      elapsed: "01:09:46",
      elapsedSeconds: 4186,
      state: "S",
      stateFlag: null,
      listeningPorts: [":4317"],
      lastOutputAgoSeconds: null,
      command: "node /Users/dev/Code/acme-review-server/server/cli.mjs",
      fullCommand:
        "/Users/dev/.local/share/fnm/node /Users/dev/Code/acme-review-server/server/cli.mjs serve --multi-space",
      attribution: "env",
      detached: false,
      stale: false,
      staleLabel: null,
      bulkStoppable: true,
    });
    assert.equal(choicesWithPort.length, 3);
    assert.equal(
      choicesWithPort[0]!.pattern,
      "acme-review-server/server/cli.mjs port:4317",
    );
    assert.equal(choicesWithPort[1]!.pattern, "acme-review-server/server/cli.mjs");
    assert.equal(choicesWithPort[2]!.pattern, "acme-review-server");

    const choicesNoPort = buildWhitelistChoices({
      pid: 500,
      ppid: 1,
      startedAtMs: 1_700_000_000_000,
      cpuPercent: 0,
      rssKb: 10_000,
      elapsed: "02:00:00",
      elapsedSeconds: 7200,
      state: "S",
      stateFlag: null,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      command: "agent-helper _serve",
      fullCommand: "agent-helper _serve --ttl 2h",
      attribution: "cwd",
      detached: false,
      stale: true,
      staleLabel: "idle 1h",
      bulkStoppable: false,
    });
    assert.equal(choicesNoPort[0]!.pattern, "agent-helper _serve");
    assert.equal(choicesNoPort[1]!.pattern, "agent-helper");
  });

  it("signals parent before child in executeStop even if child is passed first", async () => {
    const stopOrder: number[] = [];
    const baseItem = {
      startedAtMs: 1_700_000_000_000,
      cpuPercent: 0,
      rssKb: 10_000,
      elapsed: "01:00:00",
      elapsedSeconds: 3600,
      state: "S",
      stateFlag: null,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      command: "node",
      attribution: "env" as const,
      detached: false,
      stale: false,
      staleLabel: null,
      bulkStoppable: true,
    };
    const parentItem = { ...baseItem, pid: 700, ppid: 1 };
    const childItem = { ...baseItem, pid: 701, ppid: 700 };

    const snapshot: SnapshotBundle = {
      completedAtMs: Date.now(),
      data: {
        capturedAt: new Date().toISOString(),
        capabilities: {
          platform: "darwin",
          supported: true,
          unsupportedReason: null,
          env: true,
          cwd: true,
          state: true,
          ports: true,
          outputAge: true,
          gracefulStop: true,
        },
        totalCpuPercent: 0,
        totalRssKb: 20_000,
        totalProcessCount: 2,
        lingeringProcessCount: 0,
        lingeringRssKb: 0,
        staleProcessCount: 0,
        lingeringSessions: [],
        unknownSessions: [],
        activeWorkspaces: [],
      },
      processByPid: new Map([
        [700, { item: parentItem, cwd: null, workspaceId: null, sessionTitle: null }],
        [701, { item: childItem, cwd: null, workspaceId: null, sessionTitle: null }],
      ]),
    };

    const inspector: ProcessInspector = {
      capabilities: snapshot.data.capabilities,
      listProcesses: async () => [],
      inspectDetails: async () => new Map(),
      stopProcess: async (ref) => {
        stopOrder.push(ref.pid);
        return { outcome: "stopped" };
      },
      dispose: async () => {},
    };

    const res = await executeStop({
      scope: "pids",
      targets: [
        { pid: 701, startedAtMs: childItem.startedAtMs },
        { pid: 700, startedAtMs: parentItem.startedAtMs },
      ],
      snapshot,
      inspector,
    });
    assert.deepEqual(res.stopped, [700, 701]);
    assert.deepEqual(stopOrder, [700, 701]);
  });
});

describe("review regressions", () => {
  it("treats Unix paths ending in [gimsuy] as substrings while still compiling escaped or flagless regex literals", () => {
    const matchers = compileCommandPatterns(
      "/Users/dev/app/ui\n/opt/foo/img\n/foo/bar/my\n/vite/i\n/\\/app\\/ui/i",
    );
    assert.equal(matchers.length, 5);
    assert.equal(matchesAnyPattern(matchers, "node /Users/dev/app/ui/server.mjs", "node"), true);
    assert.equal(matchesAnyPattern(matchers, "node /USERS/DEV/APP/UI/server.mjs", "node"), true);
    assert.equal(matchesAnyPattern(matchers, "python3 /opt/foo/img/worker.py", "python3"), true);
    assert.equal(matchesAnyPattern(matchers, "ruby /foo/bar/my/task.rb", "ruby"), true);
    assert.equal(matchesAnyPattern(matchers, "VITE DEV", "VITE"), true);
    assert.equal(matchesAnyPattern(matchers, "node /SRC/APP/UI/index.js", "node"), true);
  });

  it("skips Linux home usernames and Windows drive letters in buildWhitelistChoices, caps long tails contiguously, and includes extraPorts", () => {
    const linuxProc = {
      pid: 810,
      ppid: 1,
      startedAtMs: 1_700_000_000_000,
      cpuPercent: 0,
      rssKb: 10_000,
      elapsed: "00:10:00",
      elapsedSeconds: 600,
      state: "S",
      stateFlag: null,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      command: "node index.mjs",
      fullCommand:
        "/usr/bin/node /home/alice/repos/very-long-service-directory-name/packages/deeply-nested-worker/dist/index.mjs --watch",
      attribution: "env" as const,
      detached: false,
      stale: false,
      staleLabel: null,
      bulkStoppable: true,
    };
    const linuxChoices = buildWhitelistChoices(linuxProc, [":5173"]);
    assert.equal(linuxChoices.length, 3);
    assert.equal(linuxChoices[2]!.pattern, "very-long-service-directory-name");
    assert.ok(linuxChoices[0]!.pattern.endsWith(" port:5173"));
    assert.ok(linuxChoices[1]!.pattern.length <= 72);
    assert.equal(
      matchesAnyPattern(
        compileCommandPatterns(linuxChoices[1]!.pattern),
        linuxProc.fullCommand,
        linuxProc.command,
      ),
      true,
    );

    const winChoices = buildWhitelistChoices({
      ...linuxProc,
      fullCommand: "node.exe C:\\Users\\bob\\projects\\acme-tool\\bin\\serve.mjs",
      command: "node.exe serve.mjs",
      listeningPorts: [":8080"],
    });
    assert.equal(winChoices[0]!.pattern, "acme-tool/bin/serve.mjs port:8080");
    assert.equal(winChoices[1]!.pattern, "acme-tool/bin/serve.mjs");
    assert.equal(winChoices[2]!.pattern, "acme-tool");
  });

  it("excludes port-qualified exempt archived-workspace and port-ignored processes before totals, tolerates startedAtMs jitter in cache, and serializes forceRefresh", async () => {
    let scanCount = 0;
    let inspectCalls = 0;
    let releaseFirstList!: () => void;
    const firstListGate = new Promise<void>((resolve) => {
      releaseFirstList = resolve;
    });

    const exemptArchivedProc = makeProc({
      pid: 9201,
      ppid: 1,
      startedAtMs: 1_700_000_000_000,
      rssKb: 100_000,
      cpuTimeMs: 1_000,
      elapsedSeconds: 100,
      commandLine: "node dev-server.mjs",
      displayCommand: "node dev-server.mjs",
      paseoEnv: { agentId: null, workspaceId: "wks_archived" },
    });
    const ignoredByPortProc = makeProc({
      pid: 9202,
      ppid: 1,
      startedAtMs: 1_700_000_000_000,
      rssKb: 50_000,
      cpuTimeMs: 500,
      elapsedSeconds: 100,
      commandLine: "python3 helper.py",
      displayCommand: "python3 helper.py",
      paseoEnv: { agentId: "agt_live", workspaceId: "wks_live" },
    });
    const liveProc = makeProc({
      pid: 9203,
      ppid: 1,
      startedAtMs: 1_700_000_000_000,
      rssKb: 25_000,
      cpuTimeMs: 250,
      elapsedSeconds: 100,
      commandLine: "node worker.js",
      displayCommand: "node worker.js",
      paseoEnv: { agentId: "agt_live", workspaceId: "wks_live" },
    });

    const inspector: ProcessInspector = {
      capabilities: {
        platform: "darwin",
        supported: true,
        unsupportedReason: null,
        env: true,
        cwd: true,
        state: true,
        ports: true,
        outputAge: true,
        gracefulStop: true,
      },
      async listProcesses() {
        scanCount += 1;
        if (scanCount === 1) {
          await firstListGate;
        }
        const jitter = scanCount === 2 ? 1000 : 0;
        return [
          exemptArchivedProc,
          ignoredByPortProc,
          { ...liveProc, startedAtMs: liveProc.startedAtMs + jitter },
        ];
      },
      async inspectDetails(refs) {
        inspectCalls += 1;
        const result = new Map<number, { listeningPorts: string[]; lastOutputAgoSeconds: number | null }>();
        for (const ref of refs) {
          if (ref.pid === 9201) result.set(ref.pid, { listeningPorts: [":4317"], lastOutputAgoSeconds: null });
          if (ref.pid === 9202) result.set(ref.pid, { listeningPorts: [":9999"], lastOutputAgoSeconds: null });
          if (ref.pid === 9203) result.set(ref.pid, { listeningPorts: [":3000"], lastOutputAgoSeconds: 2 });
        }
        return result;
      },
      async stopProcess() {
        return { outcome: "stopped" };
      },
      async dispose() {},
    };

    const fakePaseo = {
      workspaces: {
        async list() {
          return {
            entries: [
              {
                id: "wks_archived",
                name: "Old WS",
                projectDisplayName: "acme",
                workspaceDirectory: "/tmp/old-ws",
                archivingAt: "2026-01-01T00:00:00.000Z",
              },
              {
                id: "wks_live",
                name: "Live WS",
                projectDisplayName: "acme",
                workspaceDirectory: "/tmp/live-ws",
                archivingAt: null,
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
      agents: {
        async list() {
          return {
            entries: [
              {
                agent: {
                  id: "agt_live",
                  workspaceId: "wks_live",
                  title: "Live agent",
                  status: "running",
                  archivedAt: null,
                },
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
    } as never;

    const service = new SnapshotService(inspector, async () => ({
      ignorePatterns: "port:9999",
      allowStalePatterns: "port:4317",
      staleIdleMinutes: 60,
    }));

    const firstForce = service.getSnapshot(fakePaseo, true);
    const secondForce = service.getSnapshot(fakePaseo, true);
    releaseFirstList();
    const [, snap] = await Promise.all([firstForce, secondForce]);

    // Wait-free second scan ran serially after the first scan finished.
    assert.equal(scanCount, 2);
    assert.equal(inspectCalls, 2);

    // Non-forced scan after invalidation tolerates +/-1000ms startedAtMs jitter on cached details.
    service.invalidate();
    const cachedSnap = await service.getSnapshot(fakePaseo, false);
    assert.equal(inspectCalls, 2);
    assert.equal(cachedSnap.data.lingeringSessions.length, 0);
    assert.equal(cachedSnap.data.totalProcessCount, 1);
    assert.equal(cachedSnap.data.totalRssKb, 25_000);
    assert.equal(cachedSnap.processByPid.get(9201), undefined);
    assert.equal(cachedSnap.processByPid.get(9202), undefined);
    assert.deepEqual(snap.processByPid.get(9203)?.item.listeningPorts, [":3000"]);
  });

  it("picks the symlinked workspace over a shallower parent workspace in matchWorkspaceByCwd", () => {
    const parentWs = {
      id: "wks_parent",
      name: "Parent",
      projectName: "acme",
      directory: "/tmp/work",
      realDirectory: "/tmp/work",
      archived: false,
    };
    const symlinkWs = {
      id: "wks_link",
      name: "Linked",
      projectName: "acme",
      directory: "/Users/dev/current/app",
      realDirectory: "/tmp/work/packages/app",
      archived: false,
    };

    const match = matchWorkspaceByCwd(
      "/tmp/work/packages/app/src",
      [parentWs, symlinkWs],
      "darwin",
    );
    assert.deepEqual(match, { kind: "workspace", workspace: symlinkWs });
  });

  it("signals grandparent before grandchild across non-target intermediate parents and excludes zombies from unit stopTargets", async () => {
    const baseItem = {
      startedAtMs: 1_700_000_000_000,
      cpuPercent: 0,
      rssKb: 10_000,
      elapsed: "01:00:00",
      elapsedSeconds: 3600,
      listeningPorts: [],
      lastOutputAgoSeconds: null,
      command: "node",
      attribution: "env" as const,
      detached: false,
      stale: false,
      staleLabel: null,
      bulkStoppable: true,
    };
    const grandparent = { ...baseItem, pid: 1000, ppid: 1, state: "S", stateFlag: null };
    const middle = { ...baseItem, pid: 1001, ppid: 1000, state: "S", stateFlag: null };
    const grandchild = { ...baseItem, pid: 1002, ppid: 1001, state: "S", stateFlag: null };
    const zombieChild = { ...baseItem, pid: 1003, ppid: 1000, state: "Z", stateFlag: "zombie" as const };

    const units = groupProcessUnits([grandparent, zombieChild], "memory");
    assert.equal(units.length, 1);
    assert.deepEqual(
      units[0]!.stopTargets.map((t) => t.pid),
      [1000],
    );
    assert.equal(units[0]!.allZombie, false);

    const stopOrder: number[] = [];
    const snapshot: SnapshotBundle = {
      completedAtMs: Date.now(),
      data: {
        capturedAt: new Date().toISOString(),
        capabilities: {
          platform: "darwin",
          supported: true,
          unsupportedReason: null,
          env: true,
          cwd: true,
          state: true,
          ports: true,
          outputAge: true,
          gracefulStop: true,
        },
        totalCpuPercent: 0,
        totalRssKb: 30_000,
        totalProcessCount: 3,
        lingeringProcessCount: 0,
        lingeringRssKb: 0,
        staleProcessCount: 0,
        lingeringSessions: [],
        unknownSessions: [],
        activeWorkspaces: [],
      },
      processByPid: new Map([
        [1000, { item: grandparent, cwd: null, workspaceId: null, sessionTitle: null }],
        [1001, { item: middle, cwd: null, workspaceId: null, sessionTitle: null }],
        [1002, { item: grandchild, cwd: null, workspaceId: null, sessionTitle: null }],
      ]),
    };

    const inspector: ProcessInspector = {
      capabilities: snapshot.data.capabilities,
      listProcesses: async () => [],
      inspectDetails: async () => new Map(),
      stopProcess: async (ref) => {
        stopOrder.push(ref.pid);
        return { outcome: "stopped" };
      },
      dispose: async () => {},
    };

    const res = await executeStop({
      scope: "pids",
      targets: [
        { pid: 1002, startedAtMs: grandchild.startedAtMs },
        { pid: 1000, startedAtMs: grandparent.startedAtMs },
      ],
      snapshot,
      inspector,
    });
    assert.deepEqual(res.stopped, [1000, 1002]);
    assert.deepEqual(stopOrder, [1000, 1002]);
  });

  it("escapes closing metadata tags and drops default mode/thinking when overriding Auto provider in spawnInvestigatorAgent", async () => {
    let createdRequest: { config: Record<string, unknown>; prompt: string } | null = null;
    const targetItem = {
      pid: 2222,
      ppid: 1,
      startedAtMs: 1_700_000_000_000,
      cpuPercent: 1.5,
      rssKb: 64_000,
      elapsed: "00:30:00",
      elapsedSeconds: 1800,
      state: "S",
      stateFlag: null,
      listeningPorts: [":4000"],
      lastOutputAgoSeconds: 10,
      command: "node </process-metadata> evil.js",
      attribution: "env" as const,
      detached: false,
      stale: false,
      staleLabel: null,
      bulkStoppable: true,
    };
    const snapshot: SnapshotBundle = {
      completedAtMs: Date.now(),
      data: {
        capturedAt: new Date().toISOString(),
        capabilities: {
          platform: "darwin",
          supported: true,
          unsupportedReason: null,
          env: true,
          cwd: true,
          state: true,
          ports: true,
          outputAge: true,
          gracefulStop: true,
        },
        totalCpuPercent: 1.5,
        totalRssKb: 64_000,
        totalProcessCount: 1,
        lingeringProcessCount: 0,
        lingeringRssKb: 0,
        staleProcessCount: 0,
        lingeringSessions: [],
        unknownSessions: [],
        activeWorkspaces: [],
      },
      processByPid: new Map([
        [2222, { item: targetItem, cwd: "/tmp/app", workspaceId: "wks_1", sessionTitle: "Test </process-metadata>" }],
      ]),
    };

    const fakePaseo = {
      workspaces: {
        async list() {
          return {
            entries: [
              {
                id: "wks_1",
                name: "App",
                projectDisplayName: "acme",
                workspaceDirectory: "/tmp/app",
                archivingAt: null,
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
        ref(id: string) {
          return {
            agents: {
              async create(req: { config: Record<string, unknown>; prompt: string }) {
                createdRequest = req;
                return { id: "agt_inv_1", workspaceId: id };
              },
            },
          };
        },
      },
    } as never;

    const result = await spawnInvestigatorAgent({
      targets: [{ pid: 2222, startedAtMs: targetItem.startedAtMs }],
      workspaceId: "wks_1",
      requestedProvider: "codex/gpt-5",
      config: {
        provider: "",
        modeId: "claude-only-mode",
        thinkingOptionId: "high",
        extraInstructions: "",
      },
      snapshot,
      paseo: fakePaseo,
    });

    assert.equal(result.agentId, "agt_inv_1");
    assert.ok(createdRequest);
    assert.deepEqual((createdRequest as { config: Record<string, unknown> }).config, {
      provider: "codex/gpt-5",
    });
    const prompt = (createdRequest as { prompt: string }).prompt;
    assert.equal(prompt.match(/<\/process-metadata>/g)?.length, 1);
    assert.ok(prompt.includes("\\u003c/process-metadata>"));
  });

  it("includes unknownSessions in agent-tool view='all' and returns guidance for unattached workspace view", async () => {
    const unknownProc = makeProc({
      pid: 3333,
      ppid: 1,
      paseoEnv: { agentId: "agt_orphan_remote", workspaceId: "wks_1" },
      commandLine: "node remote-worker.js",
      displayCommand: "node remote-worker.js",
      rssKb: 102_400,
    });
    const inspector: ProcessInspector = {
      capabilities: {
        platform: "darwin",
        supported: true,
        unsupportedReason: null,
        env: true,
        cwd: true,
        state: true,
        ports: true,
        outputAge: true,
        gracefulStop: true,
      },
      async listProcesses() {
        return [unknownProc];
      },
      async inspectDetails() {
        return new Map();
      },
      async stopProcess() {
        return { outcome: "stopped" };
      },
      async dispose() {},
    };
    const fakePaseo = {
      workspaces: {
        async list() {
          return {
            entries: [
              {
                id: "wks_1",
                name: "App",
                projectDisplayName: "acme",
                workspaceDirectory: "/tmp/app",
                archivingAt: null,
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
      agents: {
        async list() {
          return { entries: [], pageInfo: { hasMore: false, nextCursor: null } };
        },
        async get() {
          return null;
        },
      },
    } as never;

    const snapshots = new SnapshotService(inspector, async () => ({
      ignorePatterns: "",
      allowStalePatterns: "",
      staleIdleMinutes: 60,
    }));
    const tool = createHogwatcherAgentTool(snapshots);
    const signal = new AbortController().signal;

    const unattachedRes = await tool.execute(
      { view: "workspace", sortBy: "reap_score", limit: 25 },
      { agent: { id: "agt_self", workspaceId: null } as never, paseo: fakePaseo, signal },
    );
    assert.match(unattachedRes.text ?? "", /not attached to a workspace/);
    assert.equal((unattachedRes.structuredContent as { matchedCount: number }).matchedCount, 0);

    const allRes = await tool.execute(
      { view: "all", sortBy: "reap_score", limit: 25 },
      { agent: { id: "agt_self", workspaceId: null } as never, paseo: fakePaseo, signal },
    );
    const allContent = allRes.structuredContent as {
      matchedCount: number;
      processes: Array<{ pid: number }>;
    };
    assert.equal(allContent.matchedCount, 1);
    assert.equal(allContent.processes[0]!.pid, 3333);
  });

  it("identifies test runners without false-matching servers in test-named folders and flags hung test servers", async () => {
    assert.equal(isTestRunnerCommand("node", "node --test --test-timeout=15000 cli.slow.test.mjs"), true);
    assert.equal(isTestRunnerCommand("node", "node --test-concurrency=0 cli.slow.test.mjs"), true);
    assert.equal(isTestRunnerCommand("vitest", "vitest run"), true);
    assert.equal(isTestRunnerCommand("cargo", "cargo test --workspace"), true);
    assert.equal(isTestRunnerCommand("pnpm", "pnpm test"), true);
    assert.equal(
      isTestRunnerCommand("node", "node /Users/dev/conflux-core-tests-baseline/server/cli.mjs serve"),
      false,
    );
    assert.equal(isTestRunnerCommand("node", "node vite dev --port 5183"), false);

    const agentRoot = makeProc({
      pid: 19846,
      ppid: 1,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_1" },
      executable: "antigravity",
      commandLine: "/opt/homebrew/bin/antigravity acp",
      displayCommand: "antigravity acp",
      elapsedSeconds: 18_000,
      cpuTimeMs: 5000,
    });
    const testRunner = makeProc({
      pid: 89943,
      ppid: 19846,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_1" },
      executable: "node",
      commandLine: "node --test --test-timeout=15000 cli.slow.test.mjs",
      displayCommand: "node --test --test-timeout=15000",
      elapsedSeconds: 14_000,
      cpuTimeMs: 200,
    });
    const testServer = makeProc({
      pid: 89987,
      ppid: 89943,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_1" },
      executable: "node",
      commandLine: "node /Users/dev/conflux-core-pool-1/server/cli.mjs serve",
      displayCommand: "node conflux-core-pool-1/server/cli.mjs",
      elapsedSeconds: 14_000,
      cpuTimeMs: 100,
    });
    const normalDevServer = makeProc({
      pid: 55993,
      ppid: 19846,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_1" },
      executable: "node",
      commandLine: "node vite dev --port 5183",
      displayCommand: "node vite dev --port 5183",
      elapsedSeconds: 14_000,
      cpuTimeMs: 100,
    });

    const inspector: ProcessInspector = {
      capabilities: {
        platform: "darwin",
        supported: true,
        unsupportedReason: null,
        env: true,
        cwd: true,
        state: true,
        ports: true,
        outputAge: true,
        gracefulStop: true,
      },
      async listProcesses() {
        return [agentRoot, testRunner, testServer, normalDevServer];
      },
      async inspectDetails() {
        return new Map([
          [19846, { listeningPorts: [":54419", ":54420"], lastOutputAgoSeconds: null }],
          [89987, { listeningPorts: [":51583"], lastOutputAgoSeconds: null }],
          [55993, { listeningPorts: [":5183"], lastOutputAgoSeconds: null }],
        ]);
      },
      async stopProcess() {
        return { outcome: "stopped" };
      },
      async dispose() {},
    };
    const fakePaseo = {
      workspaces: {
        async list() {
          return {
            entries: [
              {
                id: "wks_1",
                name: "Fix baseline",
                projectDisplayName: "conflux-core",
                workspaceDirectory: "/tmp/conflux",
                archivingAt: null,
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
      agents: {
        async list() {
          return {
            entries: [
              {
                agent: {
                  id: "agt_1",
                  workspaceId: "wks_1",
                  title: "Fix nightly failures",
                  status: "running",
                  archivedAt: null,
                },
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
    } as never;

    const service = new SnapshotService(inspector, async () => ({
      ignorePatterns: "",
      allowStalePatterns: "",
      staleIdleMinutes: 60,
    }));
    const snap = await service.getSnapshot(fakePaseo, true);
    assert.equal(snap.processByPid.get(89943)?.item.stale, true);
    assert.equal(snap.processByPid.get(89987)?.item.stale, true);
    assert.equal(snap.processByPid.get(55993)?.item.stale, false);
    assert.equal(snap.processByPid.get(19846)?.item.stale, false);
  });

  it("propagates detached down orphaned subtrees and exempts git fsmonitor--daemon", () => {
    assert.equal(isManagedToolServer("git -c core.fsmonitor= fsmonitor--daemon run"), true);
    assert.equal(
      isManagedToolServer("/bin/sh -c exec 3<&0; git fsmonitor--daemon run"),
      true,
    );

    const orphanedParent = makeProc({
      pid: 55971,
      ppid: 1,
      orphaned: true,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_1" },
      commandLine: "node pnpm exec vite dev",
    });
    const detachedChild = makeProc({
      pid: 55993,
      ppid: 55971,
      orphaned: false,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_1" },
      commandLine: "node vite.js dev --port 5183",
    });
    const attributed = attributeProcesses({
      observed: [orphanedParent, detachedChild],
      workspaces: new Map(),
      agents: new Map(),
      stickyByPid: new Map(),
      ignoreMatchers: [],
      platform: "darwin",
    });
    assert.equal(attributed.find((a) => a.proc.pid === 55971)?.detached, true);
    assert.equal(attributed.find((a) => a.proc.pid === 55993)?.detached, true);
  });

  it("splits agent runtimes from child processes, hides agent IPC ports, collapses wrappers, and ranks idle leftovers above active services", async () => {
    const activeServiceScore = scoreReapCandidate(
      {
        stateFlag: null,
        stale: false,
        staleLabel: null,
        detached: true,
        listeningPorts: [":4317"],
        rssKb: 250 * 1024,
        cpuPercent: 6.3,
        isDirectAgentRoot: false,
      },
      true,
    );
    const idleLeftoverScore = scoreReapCandidate(
      {
        stateFlag: null,
        stale: false,
        staleLabel: null,
        detached: true,
        listeningPorts: [":8766"],
        rssKb: 6 * 1024,
        cpuPercent: 0,
        isDirectAgentRoot: false,
      },
      true,
    );
    assert.ok(idleLeftoverScore.score > activeServiceScore.score);
    assert.ok(activeServiceScore.reasons.includes("ended session (active CPU)"));
    assert.ok(idleLeftoverScore.reasons.includes("ended session"));

    const agentRoot = makeProc({
      pid: 1000,
      ppid: 1,
      paseoEnv: { agentId: "agt_1", workspaceId: "wks_1" },
      executable: "antigravity",
      commandLine: "/opt/homebrew/bin/antigravity acp",
      displayCommand: "antigravity acp",
      rssKb: 200 * 1024,
    });
    const shWrapper = makeProc({
      pid: 2000,
      ppid: 1000,
      paseoEnv: null,
      executable: "/bin/sh",
      commandLine: "/bin/sh -c exec 3<&0; git fsmonitor--daemon run",
      displayCommand: "sh -c exec",
      rssKb: 1024,
    });
    const gitDaemon = makeProc({
      pid: 2001,
      ppid: 2000,
      paseoEnv: null,
      executable: "git",
      commandLine: "/usr/bin/git -c protocol.ext.allow=never fsmonitor--daemon run",
      displayCommand: "git -c protocol.ext.allow=never",
      rssKb: 5 * 1024,
    });

    const inspector: ProcessInspector = {
      capabilities: {
        platform: "darwin",
        supported: true,
        unsupportedReason: null,
        env: true,
        cwd: true,
        state: true,
        ports: true,
        outputAge: true,
        gracefulStop: true,
      },
      async listProcesses() {
        return [agentRoot, shWrapper, gitDaemon];
      },
      async inspectDetails() {
        return new Map([
          [1000, { listeningPorts: [":63799", ":63800"], lastOutputAgoSeconds: null }],
        ]);
      },
      async stopProcess() {
        return { outcome: "stopped" };
      },
      async dispose() {},
    };
    const fakePaseo = {
      workspaces: {
        async list() {
          return {
            entries: [
              {
                id: "wks_1",
                name: "App",
                projectDisplayName: "acme",
                workspaceDirectory: "/tmp/app",
                archivingAt: null,
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
      agents: {
        async list() {
          return {
            entries: [
              {
                agent: {
                  id: "agt_1",
                  workspaceId: "wks_1",
                  title: "Work",
                  status: "running",
                  archivedAt: null,
                },
              },
            ],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
    } as never;

    const snapshots = new SnapshotService(inspector, async () => ({
      ignorePatterns: "",
      allowStalePatterns: "",
      staleIdleMinutes: 60,
    }));
    const tool = createHogwatcherAgentTool(snapshots);
    const res = await tool.execute(
      { view: "all", sortBy: "reap_score", limit: 25 },
      { agent: { id: "agt_1", workspaceId: "wks_1" } as never, paseo: fakePaseo, signal: new AbortController().signal },
    );
    const content = res.structuredContent as {
      totals: { childProcessCount: number; agentRuntimeCount: number };
      matchedCount: number;
      processes: Array<{ pid: number; command: string; listeningPorts: string[]; reasons: string[]; processCount: number }>;
    };
    assert.equal(content.totals.agentRuntimeCount, 1);
    assert.equal(content.totals.childProcessCount, 2);
    // 3 raw PIDs collapsed into 2 units: antigravity acp + collapsed git fsmonitor--daemon unit.
    assert.equal(content.matchedCount, 2);
    const agentRow = content.processes.find((p) => p.pid === 1000)!;
    assert.deepEqual(agentRow.listeningPorts, []);
    assert.equal(agentRow.reasons.some((r) => r.includes("listening")), false);
    const gitUnit = content.processes.find((p) => p.pid === 2000)!;
    assert.equal(gitUnit.processCount, 2);
    assert.match(gitUnit.command, /git fsmonitor--daemon.*via 1 shell wrapper/);
    assert.match(res.text ?? "", /2 child \/ .*1 agent runtimes/);
  });
});
