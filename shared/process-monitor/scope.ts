import type {
  AgentProcessGroup,
  ProcessSnapshot,
  WorkspaceProcessGroup,
} from "./index";

export type ProcessScope =
  | { kind: "all" }
  | { kind: "project"; projectName: string }
  | { kind: "workspace"; workspaceId: string }
  | { kind: "session"; sessionId: string; workspaceId: string | null };

export interface ScopeDisplayLabel {
  icon: "Layers" | "FolderGit2" | "Bot" | "Terminal" | "Folder" | "Filter";
  primary: string;
  secondary: string | null;
}

export interface ScopedSnapshotView {
  lingeringSessions: AgentProcessGroup[];
  unknownSessions: AgentProcessGroup[];
  activeWorkspaces: WorkspaceProcessGroup[];
  totalRssKb: number;
  totalCpuPercent: number;
  totalProcessCount: number;
  lingeringProcessCount: number;
  lingeringRssKb: number;
  label: ScopeDisplayLabel;
}

export interface ScopeOptionItem {
  key: string;
  scope: ProcessScope;
  indent: 0 | 1 | 2;
  icon: "Layers" | "FolderGit2" | "Bot" | "Terminal" | "Folder" | "Filter" | "AlertTriangle";
  label: string;
  rssKb: number;
  isLingering?: boolean;
}

function roundCpu(value: number): number {
  return Math.round(value * 10) / 10;
}

function matchesSession(group: AgentProcessGroup, sessionId: string): boolean {
  return group.id === sessionId || group.agentId === sessionId;
}

function tabScopeIcon(kind: AgentProcessGroup["kind"]): "Bot" | "Terminal" | "Folder" {
  if (kind === "agent") return "Bot";
  if (kind === "terminal") return "Terminal";
  return "Folder";
}

export function isSameScope(a: ProcessScope, b: ProcessScope): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "all") return true;
  if (a.kind === "project" && b.kind === "project") return a.projectName === b.projectName;
  if (a.kind === "workspace" && b.kind === "workspace") return a.workspaceId === b.workspaceId;
  if (a.kind === "session" && b.kind === "session") {
    return a.sessionId === b.sessionId && a.workspaceId === b.workspaceId;
  }
  return false;
}

export function filterSnapshotByScope(
  data: ProcessSnapshot,
  scope: ProcessScope,
): ScopedSnapshotView {
  if (scope.kind === "all") {
    return {
      lingeringSessions: data.lingeringSessions,
      unknownSessions: data.unknownSessions,
      activeWorkspaces: data.activeWorkspaces,
      totalRssKb: data.totalRssKb,
      totalCpuPercent: data.totalCpuPercent,
      totalProcessCount: data.totalProcessCount,
      lingeringProcessCount: data.lingeringProcessCount,
      lingeringRssKb: data.lingeringRssKb,
      label: { icon: "Filter", primary: "All workspaces", secondary: null },
    };
  }

  let lingeringSessions: AgentProcessGroup[] = [];
  let unknownSessions: AgentProcessGroup[] = [];
  let activeWorkspaces: WorkspaceProcessGroup[] = [];
  let label: ScopeDisplayLabel = { icon: "Filter", primary: "All workspaces", secondary: null };

  if (scope.kind === "project") {
    activeWorkspaces = data.activeWorkspaces.filter((w) => w.projectName === scope.projectName);
    const projectWsIds = new Set(activeWorkspaces.map((w) => w.workspaceId));
    lingeringSessions = data.lingeringSessions.filter(
      (s) =>
        (s.workspaceId !== null && projectWsIds.has(s.workspaceId)) ||
        (s.subtitle !== null && s.subtitle.startsWith(`${scope.projectName} /`)),
    );
    unknownSessions = data.unknownSessions.filter(
      (s) => s.workspaceId !== null && projectWsIds.has(s.workspaceId),
    );
    label = { icon: "FolderGit2", primary: scope.projectName, secondary: null };
  } else if (scope.kind === "workspace") {
    activeWorkspaces = data.activeWorkspaces.filter((w) => w.workspaceId === scope.workspaceId);
    lingeringSessions = data.lingeringSessions.filter((s) => s.workspaceId === scope.workspaceId);
    unknownSessions = data.unknownSessions.filter((s) => s.workspaceId === scope.workspaceId);
    const ws = activeWorkspaces[0];
    const fallbackTitle = lingeringSessions[0]?.title ?? scope.workspaceId.slice(0, 8);
    label = {
      icon: "Layers",
      primary: ws?.workspaceName ?? fallbackTitle,
      secondary: ws?.projectName ?? null,
    };
  } else {
    lingeringSessions = data.lingeringSessions.filter((s) => matchesSession(s, scope.sessionId));
    unknownSessions = data.unknownSessions.filter((s) => matchesSession(s, scope.sessionId));
    let matchedTab: AgentProcessGroup | null = null;
    let matchedWs: WorkspaceProcessGroup | null = null;
    for (const ws of data.activeWorkspaces) {
      if (scope.workspaceId && ws.workspaceId !== scope.workspaceId) continue;
      const tab = ws.tabs.find((t) => matchesSession(t, scope.sessionId));
      if (tab) {
        matchedTab = tab;
        matchedWs = ws;
        activeWorkspaces.push({
          ...ws,
          cpuPercent: tab.cpuPercent,
          rssKb: tab.rssKb,
          processCount: tab.processes.length,
          staleCount: tab.staleCount,
          tabs: [tab],
        });
      }
    }
    const lingeringHit = lingeringSessions[0] ?? unknownSessions[0] ?? null;
    if (matchedTab && matchedWs) {
      label = {
        icon: tabScopeIcon(matchedTab.kind),
        primary: matchedTab.title,
        secondary: [matchedWs.projectName, matchedWs.workspaceName].filter(Boolean).join(" / "),
      };
    } else if (lingeringHit) {
      label = {
        icon: tabScopeIcon(lingeringHit.kind),
        primary: lingeringHit.title,
        secondary: lingeringHit.subtitle,
      };
    } else {
      label = {
        icon: "Bot",
        primary: `Session ${scope.sessionId.slice(0, 8)}`,
        secondary: null,
      };
    }
  }

  let totalRssKb = 0;
  let totalCpu = 0;
  let totalProcessCount = 0;
  let lingeringProcessCount = 0;
  let lingeringRssKb = 0;

  for (const s of lingeringSessions) {
    lingeringProcessCount += s.processes.length;
    lingeringRssKb += s.rssKb;
    totalRssKb += s.rssKb;
    totalCpu += s.cpuPercent;
    totalProcessCount += s.processes.length;
  }
  for (const s of unknownSessions) {
    totalRssKb += s.rssKb;
    totalCpu += s.cpuPercent;
    totalProcessCount += s.processes.length;
  }
  for (const ws of activeWorkspaces) {
    totalRssKb += ws.rssKb;
    totalCpu += ws.cpuPercent;
    totalProcessCount += ws.processCount;
  }

  return {
    lingeringSessions,
    unknownSessions,
    activeWorkspaces,
    totalRssKb,
    totalCpuPercent: roundCpu(totalCpu),
    totalProcessCount,
    lingeringProcessCount,
    lingeringRssKb,
    label,
  };
}

export function buildScopeOptions(data: ProcessSnapshot): ScopeOptionItem[] {
  const items: ScopeOptionItem[] = [
    {
      key: "all",
      scope: { kind: "all" },
      indent: 0,
      icon: "Filter",
      label: "All workspaces",
      rssKb: data.totalRssKb,
    },
  ];

  const byProject = new Map<string, { projectName: string | null; workspaces: WorkspaceProcessGroup[]; rssKb: number }>();
  for (const ws of data.activeWorkspaces) {
    const key = ws.projectName ?? `__standalone__:${ws.workspaceId}`;
    let group = byProject.get(key);
    if (!group) {
      group = { projectName: ws.projectName, workspaces: [], rssKb: 0 };
      byProject.set(key, group);
    }
    group.workspaces.push(ws);
    group.rssKb += ws.rssKb;
  }

  const sortedProjects = [...byProject.values()].sort((a, b) => b.rssKb - a.rssKb);
  for (const proj of sortedProjects) {
    const baseIndent: 0 | 1 = proj.projectName ? 1 : 0;
    if (proj.projectName) {
      items.push({
        key: `project:${proj.projectName}`,
        scope: { kind: "project", projectName: proj.projectName },
        indent: 0,
        icon: "FolderGit2",
        label: proj.projectName,
        rssKb: proj.rssKb,
      });
    }

    const sortedWs = [...proj.workspaces].sort((a, b) => b.rssKb - a.rssKb);
    for (const ws of sortedWs) {
      items.push({
        key: `ws:${ws.workspaceId}`,
        scope: { kind: "workspace", workspaceId: ws.workspaceId },
        indent: baseIndent,
        icon: "Layers",
        label: ws.workspaceName,
        rssKb: ws.rssKb,
      });

      if (ws.tabs.length > 1) {
        const sortedTabs = [...ws.tabs].sort((a, b) => b.rssKb - a.rssKb);
        for (const tab of sortedTabs) {
          items.push({
            key: `session:${ws.workspaceId}:${tab.id}`,
            scope: { kind: "session", sessionId: tab.id, workspaceId: ws.workspaceId },
            indent: (baseIndent === 1 ? 2 : 1) as 1 | 2,
            icon: tabScopeIcon(tab.kind),
            label: tab.title,
            rssKb: tab.rssKb,
          });
        }
      }
    }
  }

  for (const lingering of data.lingeringSessions) {
    items.push({
      key: `lingering:${lingering.id}`,
      scope: { kind: "session", sessionId: lingering.id, workspaceId: lingering.workspaceId },
      indent: 0,
      icon: "AlertTriangle",
      label: lingering.title,
      rssKb: lingering.rssKb,
      isLingering: true,
    });
  }

  return items;
}
