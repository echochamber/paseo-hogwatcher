import { defineAgentTool, type AgentToolDefinition } from "@getpaseo/plugin/server";
import { z } from "zod";
import { formatMemory } from "../../shared/format";
import type { AttributionSource, ProcessItem } from "../../shared/process-monitor";
import type { SnapshotService } from "./snapshot";

interface ProcessSummaryRow {
  pid: number;
  ppid: number;
  command: string;
  rssMb: number;
  cpuPercent: number;
  elapsed: string;
  state: string;
  lingering: boolean;
  stale: boolean;
  staleLabel: string | null;
  listeningPorts: string[];
  attribution: AttributionSource;
  detached: boolean;
  workspaceName: string | null;
  projectName: string | null;
  sessionTitle: string;
  reapScore: number;
  reasons: string[];
}

export function scoreReapCandidate(
  proc: ProcessItem,
  lingering: boolean,
): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];

  if (lingering) {
    score += 100;
    reasons.push("ended session");
  }
  if (proc.stateFlag === "zombie") {
    score += 90;
    reasons.push("zombie");
  } else if (proc.stateFlag === "stopped") {
    score += 80;
    reasons.push("stopped (SIGSTOP)");
  } else if (proc.stateFlag === "uninterruptible") {
    score += 70;
    reasons.push("hung I/O");
  } else if (proc.stale && proc.staleLabel) {
    score += 55;
    reasons.push(proc.staleLabel);
  }
  if (proc.detached && !lingering) {
    score += 10;
    reasons.push("detached");
  }
  if (proc.listeningPorts.length > 0) {
    reasons.push(`listening ${proc.listeningPorts.join(",")}`);
  }
  score += Math.min(40, Math.round(proc.rssKb / (100 * 1024)));
  return { score, reasons };
}

export function createHogwatcherAgentTool(snapshots: SnapshotService): AgentToolDefinition {
  return defineAgentTool({
    name: "hogwatcher_processes",
    title: "Inspect Paseo session processes",
    description:
      "Read-only lookup of CPU, memory, and status for processes in Paseo sessions. Defaults to your current workspace; pass view='reap_candidates' or view='all' to inspect across workspaces.",
    input: z.object({
      view: z
        .enum(["workspace", "reap_candidates", "lingering", "stale", "all"])
        .default("workspace")
        .describe(
          "workspace (default): processes in your current workspace (or workspaceId); reap_candidates: residual + stale processes across workspaces; lingering: only ended-session processes; stale: only idle/stuck processes; all: every attributed process.",
        ),
      workspaceId: z.string().optional().describe("Optional workspace ID filter."),
      sortBy: z.enum(["reap_score", "memory", "cpu"]).default("reap_score"),
      limit: z.number().int().min(1).max(100).default(25),
    }),
    async execute(input, { agent, paseo }) {
      const { data } = await snapshots.getSnapshot(paseo, false);
      if (!data.capabilities.supported) {
        return {
          text: data.capabilities.unsupportedReason ?? "Process monitoring is unavailable on this host.",
          structuredContent: { supported: false, capabilities: data.capabilities },
        };
      }

      const summaryLine = `Totals: ${data.totalProcessCount} processes, ${formatMemory(data.totalRssKb)}, ${data.totalCpuPercent}% CPU (${data.lingeringProcessCount} residual / ${formatMemory(data.lingeringRssKb)}, ${data.staleProcessCount} idle/stuck).`;
      const totalsPayload = {
        processCount: data.totalProcessCount,
        rssKb: data.totalRssKb,
        cpuPercent: data.totalCpuPercent,
        lingeringProcessCount: data.lingeringProcessCount,
        lingeringRssKb: data.lingeringRssKb,
        staleProcessCount: data.staleProcessCount,
      };

      const explicitWorkspaceId = input.workspaceId?.trim() || undefined;
      if (input.view === "workspace" && !explicitWorkspaceId && !agent.workspaceId) {
        return {
          text: `${summaryLine}\nYour current session is not attached to a workspace. Pass view='all' or workspaceId to inspect other workspaces.`,
          structuredContent: {
            capturedAt: data.capturedAt,
            view: input.view,
            capabilities: data.capabilities,
            totals: totalsPayload,
            matchedCount: 0,
            processes: [],
          },
        };
      }

      const targetWorkspaceId =
        explicitWorkspaceId ?? (input.view === "workspace" ? agent.workspaceId ?? undefined : undefined);

      const workspaceMetaById = new Map<
        string,
        { workspaceName: string; projectName: string | null }
      >();
      for (const ws of data.activeWorkspaces) {
        workspaceMetaById.set(ws.workspaceId, {
          workspaceName: ws.workspaceName,
          projectName: ws.projectName,
        });
      }

      const rows: ProcessSummaryRow[] = [];
      const pushGroup = (
        processes: readonly ProcessItem[],
        meta: {
          lingering: boolean;
          workspaceName: string | null;
          projectName: string | null;
          sessionTitle: string;
        },
      ) => {
        for (const proc of processes) {
          const { score, reasons } = scoreReapCandidate(proc, meta.lingering);
          rows.push({
            pid: proc.pid,
            ppid: proc.ppid,
            command: proc.command,
            rssMb: Math.round(proc.rssKb / 1024),
            cpuPercent: proc.cpuPercent,
            elapsed: proc.elapsed,
            state: proc.state,
            lingering: meta.lingering,
            stale: proc.stale,
            staleLabel: proc.staleLabel,
            listeningPorts: proc.listeningPorts,
            attribution: proc.attribution,
            detached: proc.detached,
            workspaceName: meta.workspaceName,
            projectName: meta.projectName,
            sessionTitle: meta.sessionTitle,
            reapScore: score,
            reasons,
          });
        }
      };

      for (const session of data.lingeringSessions) {
        if (targetWorkspaceId && session.workspaceId !== targetWorkspaceId) continue;
        const wsMeta = session.workspaceId ? workspaceMetaById.get(session.workspaceId) : undefined;
        pushGroup(session.processes, {
          lingering: true,
          workspaceName: wsMeta?.workspaceName ?? null,
          projectName: wsMeta?.projectName ?? null,
          sessionTitle: session.title,
        });
      }

      for (const session of data.unknownSessions) {
        if (targetWorkspaceId && session.workspaceId !== targetWorkspaceId) continue;
        const wsMeta = session.workspaceId ? workspaceMetaById.get(session.workspaceId) : undefined;
        pushGroup(session.processes, {
          lingering: false,
          workspaceName: wsMeta?.workspaceName ?? null,
          projectName: wsMeta?.projectName ?? null,
          sessionTitle: session.title,
        });
      }

      for (const ws of data.activeWorkspaces) {
        if (targetWorkspaceId && ws.workspaceId !== targetWorkspaceId) continue;
        for (const tab of ws.tabs) {
          pushGroup(tab.processes, {
            lingering: false,
            workspaceName: ws.workspaceName,
            projectName: ws.projectName,
            sessionTitle: tab.title,
          });
        }
      }

      const filtered = rows.filter((c) => {
        if (input.view === "lingering") return c.lingering;
        if (input.view === "stale") return c.stale;
        if (input.view === "reap_candidates") return c.lingering || c.stale;
        return true;
      });

      filtered.sort((a, b) => {
        if (input.sortBy === "memory") return b.rssMb - a.rssMb;
        if (input.sortBy === "cpu") return b.cpuPercent - a.cpuPercent;
        if (b.reapScore !== a.reapScore) return b.reapScore - a.reapScore;
        return b.rssMb - a.rssMb;
      });

      const shown = filtered.slice(0, input.limit);

      const textLines: string[] = [summaryLine];
      if (shown.length === 0) {
        textLines.push(`No processes matched view="${input.view}".`);
      } else {
        textLines.push(`Showing ${shown.length} of ${filtered.length} matching processes:`);
        for (const c of shown) {
          const where = c.workspaceName
            ? `${c.projectName ? `${c.projectName} / ` : ""}${c.workspaceName} > ${c.sessionTitle}`
            : c.sessionTitle;
          const why = c.reasons.length > 0 ? ` [${c.reasons.join(", ")}]` : "";
          textLines.push(
            `- PID ${c.pid} | ${c.rssMb} MB | ${c.cpuPercent}% CPU | ${c.elapsed} | ${c.command} | ${where}${why}`,
          );
        }
      }

      return {
        text: textLines.join("\n"),
        structuredContent: {
          capturedAt: data.capturedAt,
          view: input.view,
          capabilities: data.capabilities,
          totals: totalsPayload,
          matchedCount: filtered.length,
          processes: shown,
        },
      };
    },
  });
}
