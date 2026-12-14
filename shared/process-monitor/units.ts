import type { ProcessItem, ProcessRef } from "./index";

export interface ProcessUnit {
  key: string;
  root: ProcessItem;
  /** All processes in top-down order (parents before children) for safe tree-aware Stop. */
  stopTargets: ProcessRef[];
  /** All processes in this unit (length === 1 for standalone rows, >= 2 for collapsible tree units). */
  processes: ProcessItem[];
  rssKb: number;
  cpuPercent: number;
  listeningPorts: string[];
  stale: boolean;
  staleLabel: string | null;
  allZombie: boolean;
}

export interface WhitelistChoice {
  id: string;
  title: string;
  pattern: string;
  hint?: string;
}

function roundCpu(value: number): number {
  return Math.round(value * 10) / 10;
}

function normalizePortDisplay(port: string): string {
  const clean = port.trim().replace(/^:+/, "");
  return clean ? `:${clean}` : "";
}

export function collectUniquePorts(ports: Iterable<string>): string[] {
  const set = new Set<string>();
  for (const raw of ports) {
    const formatted = normalizePortDisplay(raw);
    if (formatted) set.add(formatted);
  }
  return [...set].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

export function formatUnitPorts(ports: readonly string[], maxShown = 2): string {
  const unique = collectUniquePorts(ports);
  if (unique.length === 0) return "";
  if (unique.length <= maxShown) return unique.join(", ");
  return `${unique.slice(0, maxShown).join(", ")} +${unique.length - maxShown}`;
}

/**
 * Groups processes within a session/tab into collapsible parent-child units.
 * Direct agent roots (e.g. `antigravity acp`, `claude`) stay flat so their top-level children
 * are not buried behind an extra click inside an agent tab.
 */
export function groupProcessUnits(
  processes: readonly ProcessItem[],
  sortMode: "memory" | "cpu",
): ProcessUnit[] {
  if (processes.length === 0) return [];

  const byPid = new Map<number, ProcessItem>();
  for (const proc of processes) {
    byPid.set(proc.pid, proc);
  }

  const childrenByPid = new Map<number, ProcessItem[]>();
  const roots: ProcessItem[] = [];

  for (const proc of processes) {
    const parent = proc.ppid > 1 && proc.ppid !== proc.pid ? byPid.get(proc.ppid) : undefined;
    if (parent && !parent.isDirectAgentRoot && !proc.isDirectAgentRoot) {
      let list = childrenByPid.get(parent.pid);
      if (!list) {
        list = [];
        childrenByPid.set(parent.pid, list);
      }
      list.push(proc);
    } else {
      roots.push(proc);
    }
  }

  const cmp =
    sortMode === "cpu"
      ? (a: { cpuPercent: number; rssKb: number }, b: { cpuPercent: number; rssKb: number }) =>
          b.cpuPercent - a.cpuPercent || b.rssKb - a.rssKb
      : (a: { rssKb: number; cpuPercent: number }, b: { rssKb: number; cpuPercent: number }) =>
          b.rssKb - a.rssKb || b.cpuPercent - a.cpuPercent;

  const visited = new Set<number>();
  const units: ProcessUnit[] = [];

  function buildUnit(root: ProcessItem): ProcessUnit {
    // BFS top-down so stopTargets always signals parents before children.
    const topDown: ProcessItem[] = [];
    const queue: ProcessItem[] = [root];
    visited.add(root.pid);
    while (queue.length > 0) {
      const current = queue.shift()!;
      topDown.push(current);
      const kids = childrenByPid.get(current.pid);
      if (!kids) continue;
      for (const kid of kids) {
        if (visited.has(kid.pid)) continue;
        visited.add(kid.pid);
        queue.push(kid);
      }
    }

    let rssKb = 0;
    let cpuPercent = 0;
    const allPorts: string[] = [];
    let stale = false;
    let staleLabel: string | null = null;
    let allZombie = true;

    for (const item of topDown) {
      rssKb += item.rssKb;
      cpuPercent += item.cpuPercent;
      for (const port of item.listeningPorts) allPorts.push(port);
      if (item.stale) {
        stale = true;
        if (!staleLabel && item.staleLabel) staleLabel = item.staleLabel;
      }
      if (item.stateFlag !== "zombie") {
        allZombie = false;
      }
    }

    const displayProcs = topDown.length > 1 ? [...topDown].sort(cmp) : topDown;

    return {
      key: `${root.pid}:${root.startedAtMs}`,
      root,
      stopTargets: topDown.map((p) => ({ pid: p.pid, startedAtMs: p.startedAtMs })),
      processes: displayProcs,
      rssKb,
      cpuPercent: roundCpu(cpuPercent),
      listeningPorts: collectUniquePorts(allPorts),
      stale,
      staleLabel,
      allZombie,
    };
  }

  for (const root of roots) {
    if (!visited.has(root.pid)) {
      units.push(buildUnit(root));
    }
  }
  // Safety fallback for any cyclic parent chain.
  for (const proc of processes) {
    if (!visited.has(proc.pid)) {
      units.push(buildUnit(proc));
    }
  }

  return units.sort(cmp);
}

const GENERIC_PATH_SEGMENTS = new Set([
  "users",
  "home",
  "opt",
  "usr",
  "var",
  "tmp",
  "local",
  "bin",
  "sbin",
  "lib",
  "share",
  "code",
  "projects",
  "repos",
  "work",
  "src",
  "dist",
  "build",
  "node_modules",
  ".pnpm",
  ".local",
  ".nvm",
  ".fnm",
  "homebrew",
  "caskroom",
  "applications",
  "library",
  "program files",
]);

function extractCommandAndFolder(proc: ProcessItem): {
  commandPattern: string;
  folderPattern: string | null;
} {
  const full = (proc.fullCommand || proc.command || "").trim();
  const tokens = full.split(/\s+/).filter(Boolean);

  // Prefer a meaningful script/app path token (skipping runtime binary paths like /usr/bin/node).
  let scriptPath: string | null = null;
  for (let i = 1; i < tokens.length; i += 1) {
    const raw = tokens[i]!.replace(/^["']|["']$/g, "");
    if (raw.startsWith("-")) continue;
    if (raw.includes("/") || raw.includes("\\")) {
      scriptPath = raw.replace(/\\/g, "/");
      break;
    }
  }

  if (scriptPath) {
    const parts = scriptPath.split("/").filter(Boolean);
    // Find a recognizable project/folder segment (skipping leading generic directories).
    let folderIdx = -1;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i]!;
      const lower = seg.toLowerCase();
      if (i > 0 && parts[i - 1]!.toLowerCase() === "users") continue;
      if (GENERIC_PATH_SEGMENTS.has(lower)) continue;
      if (lower.startsWith(".")) continue;
      folderIdx = i;
      break;
    }
    if (folderIdx >= 0) {
      const folderPattern = parts[folderIdx]!;
      const tail = parts.slice(folderIdx).join("/");
      const commandPattern =
        tail.length <= 72 ? tail : `${folderPattern}/${parts.slice(-2).join("/")}`;
      return { commandPattern, folderPattern };
    }
  }

  // Fall back to the concise display command (first 2 meaningful tokens).
  const display = proc.command.trim();
  const displayTokens = display.split(/\s+/).filter(Boolean);
  const commandPattern = displayTokens.slice(0, 2).join(" ") || display;
  const base = displayTokens[0]?.replace(/^.*\//, "") ?? "";
  const folderPattern =
    base && base !== commandPattern && !["node", "python", "python3", "ruby", "bash", "zsh", "sh"].includes(base.toLowerCase())
      ? base
      : null;

  return { commandPattern, folderPattern };
}

/**
 * Builds 1-3 concrete, human-readable whitelist rule options for a process.
 */
export function buildWhitelistChoices(
  proc: ProcessItem,
  extraPorts?: readonly string[],
): WhitelistChoice[] {
  const { commandPattern, folderPattern } = extractCommandAndFolder(proc);
  const ports = collectUniquePorts([...proc.listeningPorts, ...(extraPorts ?? [])]);
  const primaryPort = ports[0] ? ports[0].slice(1) : null;

  const choices: WhitelistChoice[] = [];
  const seen = new Set<string>();

  function push(choice: WhitelistChoice) {
    const key = choice.pattern.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    choices.push(choice);
  }

  if (primaryPort) {
    push({
      id: "command-port",
      title: `This command on port :${primaryPort}`,
      pattern: `${commandPattern} port:${primaryPort}`,
      hint: "Also covers its parent wrapper.",
    });
    push({
      id: "command-any",
      title: "This command on any port",
      pattern: commandPattern,
    });
  } else {
    push({
      id: "command",
      title: "This command",
      pattern: commandPattern,
    });
  }

  if (folderPattern && folderPattern.toLowerCase() !== commandPattern.toLowerCase()) {
    push({
      id: "folder",
      title: folderPattern.includes(" ")
        ? `Anything matching ${folderPattern}`
        : `Anything in ${folderPattern}`,
      pattern: folderPattern,
    });
  }

  return choices;
}
