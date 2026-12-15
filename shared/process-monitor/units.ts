import {
  type SortMode,
  collectUniquePorts,
  compareByMetric,
  roundCpu,
  tokenizeCommandLine,
} from "../format";
import type { ProcessItem, ProcessRef } from "./index";

export { collectUniquePorts };

export interface ProcessUnit {
  key: string;
  root: ProcessItem;
  /** All processes in top-down order (parents before children) for safe tree-aware Stop. */
  stopTargets: ProcessRef[];
  processes: ProcessItem[];
  rssKb: number;
  cpuPercent: number;
  elapsedSeconds: number;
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

export function formatUnitPorts(ports: readonly string[], maxShown = 2): string {
  const unique = collectUniquePorts(ports);
  if (unique.length === 0) return "";
  if (unique.length <= maxShown) return unique.join(", ");
  return `${unique.slice(0, maxShown).join(", ")} +${unique.length - maxShown}`;
}

const RUNTIME_BINARIES = new Set([
  "node",
  "nodejs",
  "python",
  "python3",
  "ruby",
  "bash",
  "zsh",
  "sh",
  "dash",
  "bun",
  "deno",
  "tsx",
  "ts-node",
  "perl",
  "php",
]);

const SHELL_BINARIES = new Set(["sh", "bash", "zsh", "dash"]);

export function shortenHomePath(text: string): string {
  return text.replace(/\/(?:Users|home)\/[^/\s]+/g, "~");
}

function basenameOf(token: string): string {
  const cleaned = token.replace(/^["']|["']$/g, "").replace(/\\/g, "/");
  const idx = cleaned.lastIndexOf("/");
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

export function isShellWrapperCommand(proc: ProcessItem): boolean {
  const raw = (proc.fullCommand || proc.command || "").trim();
  const tokens = tokenizeCommandLine(raw);
  if (tokens.length < 2) return false;
  const bin = basenameOf(tokens[0]!).toLowerCase();
  if (!SHELL_BINARIES.has(bin)) return false;
  return tokens[1] === "-c" || tokens[1] === "-lc" || tokens[1] === "-ec";
}

export interface ProcessDisplay {
  title: string;
  subtitle: string | null;
}

/**
 * Formats a process command for compact scannability in narrow lists:
 * leads with the meaningful binary or script name and tucks shortened paths
 * into a secondary line instead of truncating inside `/Users/<name>/...`.
 */
export function formatProcessDisplay(proc: ProcessItem): ProcessDisplay {
  const full = (proc.fullCommand || proc.command || "").trim();
  const shortFull = shortenHomePath(full);
  const tokens = tokenizeCommandLine(full);
  if (tokens.length === 0) {
    return { title: proc.command, subtitle: null };
  }

  const bin = basenameOf(tokens[0]!);
  const binLower = bin.toLowerCase();

  // For `git` invocations with long `-c key=val` config overrides (including unquoted
  // shell functions like `core.alternateRefsCommand=f() { ... }; f`), skip to the actual subcommand.
  if (binLower === "git") {
    const subParts: string[] = [];
    let braceDepth = 0;
    for (let i = 1; i < tokens.length; i += 1) {
      const t = tokens[i]!.replace(/^["']|["']$/g, "");
      if (braceDepth > 0) {
        if (t.includes("{")) braceDepth += 1;
        if (t.includes("}")) {
          braceDepth = Math.max(0, braceDepth - 1);
          // Skip trailing function invocation token (e.g. `}; f`) inside `-c` values.
          if (braceDepth === 0 && t.endsWith(";") && i + 1 < tokens.length && !tokens[i + 1]!.startsWith("-")) {
            i += 1;
          }
        }
        continue;
      }
      if (t === "-c" || t === "-C" || t === "--git-dir" || t === "--work-tree") {
        const val = tokens[i + 1] ?? "";
        i += 1;
        if (val.includes("{") && !val.includes("}")) {
          braceDepth = 1;
        } else if (val.endsWith("()") && (tokens[i + 1] ?? "").startsWith("{")) {
          braceDepth = 1;
          i += 1;
        }
        continue;
      }
      if (t.startsWith("-") || t.includes("=") || t.includes("{") || t.includes("}")) continue;
      subParts.push(shortenHomePath(t));
      if (subParts.length >= 2) break;
    }
    const title = subParts.length > 0 ? `git ${subParts.join(" ")}` : "git";
    return {
      title,
      subtitle: shortFull !== title ? shortFull : null,
    };
  }

  // For runtime invocations (node /path/to/vite, bash dev/mpui/server.sh run),
  // surface the script/target basename as the primary label.
  if (RUNTIME_BINARIES.has(binLower) && !isShellWrapperCommand(proc)) {
    let targetIdx = -1;
    for (let i = 1; i < tokens.length; i += 1) {
      const t = tokens[i]!.replace(/^["']|["']$/g, "");
      if (!t || t.startsWith("-")) continue;
      targetIdx = i;
      break;
    }
    if (targetIdx > 0) {
      const target = tokens[targetIdx]!.replace(/^["']|["']$/g, "");
      const targetBase = basenameOf(target);
      const nextArg =
        targetIdx + 1 < tokens.length && !tokens[targetIdx + 1]!.startsWith("-")
          ? tokens[targetIdx + 1]!.replace(/^["']|["']$/g, "")
          : null;
      // Include a short subcommand like `server.sh run` when it's a simple word.
      const subCmd =
        nextArg && !nextArg.includes("/") && !nextArg.includes("\\") && nextArg.length <= 16
          ? ` ${nextArg}`
          : "";
      const title = `${targetBase}${subCmd}`;
      return {
        title,
        subtitle: shortFull !== title ? shortFull : null,
      };
    }
  }

  // Collect up to 2 positional (non-flag, non-flag-value) args for concise display.
  const collectPositionalArgs = (): string[] => {
    const out: string[] = [];
    for (let i = 1; i < tokens.length; i += 1) {
      const t = tokens[i]!.replace(/^["']|["']$/g, "");
      if (t.startsWith("-")) {
        // Skip the next token if it looks like this flag's value (e.g. `--output-format stream-json`).
        if (!t.includes("=") && i + 1 < tokens.length && !tokens[i + 1]!.startsWith("-")) {
          i += 1;
        }
        continue;
      }
      out.push(shortenHomePath(t));
      if (out.length >= 2) break;
    }
    return out;
  };

  // If the first token itself is a long path (e.g. /Users/.../antigravity acp or ~/.local/bin/claude ...),
  // shorten it to its basename + concise args.
  const firstToken = tokens[0]!.replace(/^["']|["']$/g, "");
  if (firstToken.includes("/") || firstToken.includes("\\")) {
    const nonFlagArgs = collectPositionalArgs();
    const title =
      nonFlagArgs.length > 0 && nonFlagArgs.join(" ").length <= 32
        ? `${bin} ${nonFlagArgs.join(" ")}`
        : bin;
    return {
      title,
      subtitle: shortFull !== title ? shortFull : null,
    };
  }

  // Clamp overly verbose commands (e.g. long flag lists) to a scannable title.
  const baseTitle = shortenHomePath(proc.command);
  if (baseTitle.length > 48) {
    const nonFlagArgs = collectPositionalArgs();
    const title =
      nonFlagArgs.length > 0 && nonFlagArgs.join(" ").length <= 32
        ? `${bin} ${nonFlagArgs.join(" ")}`
        : bin;
    return {
      title,
      subtitle: shortFull !== title ? shortFull : null,
    };
  }

  return {
    title: baseTitle,
    subtitle: null,
  };
}

export interface ProcessUnitSummary {
  title: string;
  subtitle: string | null;
  collapsedWrappers: number;
}

export function summarizeProcessUnit(unit: ProcessUnit): ProcessUnitSummary {
  if (unit.processes.length <= 1) {
    const disp = formatProcessDisplay(unit.root);
    return { title: disp.title, subtitle: disp.subtitle, collapsedWrappers: 0 };
  }

  // Collapse shell wrapper chains (e.g. sh -c exec -> sh -c exec -> git ...)
  // so the meaningful leaf command leads the row.
  if (isShellWrapperCommand(unit.root)) {
    const nonWrappers = unit.processes.filter((p) => !isShellWrapperCommand(p));
    const wrapperCount = unit.processes.length - nonWrappers.length;
    if (nonWrappers.length > 0) {
      const lead = formatProcessDisplay(nonWrappers[0]!);
      const extraCount = nonWrappers.length - 1;
      const wrapperNote =
        wrapperCount === 1
          ? "via 1 shell wrapper"
          : `via ${wrapperCount} shell wrappers`;
      const subtitle =
        extraCount > 0 ? `${wrapperNote} · +${extraCount} more` : wrapperNote;
      return {
        title: lead.title,
        subtitle,
        collapsedWrappers: wrapperCount,
      };
    }
  }

  const rootDisp = formatProcessDisplay(unit.root);
  const childNames: string[] = [];
  const seen = new Set<string>([rootDisp.title.toLowerCase()]);
  for (const proc of unit.processes) {
    if (proc.pid === unit.root.pid) continue;
    const name = formatProcessDisplay(proc).title;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    childNames.push(name);
  }

  let childSummary = "";
  if (childNames.length > 0) {
    const shown = childNames.slice(0, 2);
    const remaining = unit.processes.length - 1 - shown.length;
    childSummary = remaining > 0 ? `${shown.join(", ")}, +${remaining}` : shown.join(", ");
  }

  return {
    title: rootDisp.title,
    subtitle: childSummary || rootDisp.subtitle,
    collapsedWrappers: 0,
  };
}

/**
 * Groups processes within a session/tab into collapsible parent-child units.
 * Direct agent roots (e.g. `antigravity acp`, `claude`) stay flat so their top-level children
 * are not buried behind an extra click inside an agent tab.
 */
export function groupProcessUnits(
  processes: readonly ProcessItem[],
  sortMode: SortMode,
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

  const cmp = compareByMetric(sortMode);

  const visited = new Set<number>();
  const units: ProcessUnit[] = [];

  function buildUnit(root: ProcessItem): ProcessUnit {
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
    let elapsedSeconds = 0;
    const allPorts: string[] = [];
    let stale = false;
    let staleLabel: string | null = null;
    let allZombie = true;

    for (const item of topDown) {
      rssKb += item.rssKb;
      cpuPercent += item.cpuPercent;
      if (item.elapsedSeconds > elapsedSeconds) elapsedSeconds = item.elapsedSeconds;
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
      stopTargets: topDown
        .filter((p) => p.stateFlag !== "zombie")
        .map((p) => ({ pid: p.pid, startedAtMs: p.startedAtMs })),
      processes: displayProcs,
      rssKb,
      cpuPercent: roundCpu(cpuPercent),
      elapsedSeconds,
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
  const tokens = tokenizeCommandLine(full);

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
    let folderIdx = -1;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i]!;
      const lower = seg.toLowerCase();
      if (/^[a-z]:$/.test(lower)) continue;
      if (
        i > 0 &&
        (parts[i - 1]!.toLowerCase() === "users" || parts[i - 1]!.toLowerCase() === "home")
      ) {
        continue;
      }
      if (GENERIC_PATH_SEGMENTS.has(lower)) continue;
      if (lower.startsWith(".")) continue;
      folderIdx = i;
      break;
    }
    if (folderIdx >= 0) {
      const folderPattern = parts[folderIdx]!;
      const tail = parts.slice(folderIdx).join("/");
      let commandPattern = tail;
      if (tail.length > 72) {
        let start = parts.length - 1;
        while (start > folderIdx && parts.slice(start - 1).join("/").length <= 72) {
          start -= 1;
        }
        commandPattern = parts.slice(start).join("/");
      }
      return { commandPattern, folderPattern };
    }
  }

  const display = proc.command.trim();
  const displayTokens = tokenizeCommandLine(display);
  const commandPattern = displayTokens.slice(0, 2).join(" ") || display;
  const base = displayTokens[0]?.replace(/^.*\//, "") ?? "";
  const folderPattern =
    base && base !== commandPattern && !["node", "python", "python3", "ruby", "bash", "zsh", "sh"].includes(base.toLowerCase())
      ? base
      : null;

  return { commandPattern, folderPattern };
}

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
