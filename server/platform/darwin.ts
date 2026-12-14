import { stat } from "node:fs/promises";
import { userInfo } from "node:os";
import { execCommand } from "@getpaseo/plugin/server";
import type { ProcessRef, ProcessStateFlag } from "../../shared/process-monitor";
import { summarizeCommandLine } from "./paths";
import type {
  ObservedProcess,
  ProcessExtraDetails,
  ProcessInspector,
  StopResult,
} from "./types";

const C_LOCALE_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  LC_ALL: "C",
  LC_NUMERIC: "C",
};

export function parsePsDuration(raw: string): number {
  const trimmed = raw.trim();
  let days = 0;
  let rest = trimmed;
  const dashIdx = trimmed.indexOf("-");
  if (dashIdx !== -1) {
    days = Number(trimmed.slice(0, dashIdx)) || 0;
    rest = trimmed.slice(dashIdx + 1);
  }
  const parts = rest.split(":").map((part) => Number(part));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) {
    return days * 86400 + parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  }
  if (parts.length === 2) {
    return days * 86400 + parts[0]! * 60 + parts[1]!;
  }
  return days * 86400 + (parts[0] ?? 0);
}

/** Case-sensitive: uppercase T is job-control stop; lowercase t (debugger trace stop) is excluded. */
export function classifyPosixStateFlag(state: string): ProcessStateFlag | null {
  const lead = state.charAt(0);
  if (lead === "T") return "stopped";
  if (lead === "Z") return "zombie";
  if (lead === "U" || lead === "D") return "uninterruptible";
  return null;
}

export interface ParsedPsRow {
  pid: number;
  ppid: number;
  cpuPercent: number;
  rssKb: number;
  elapsed: string;
  elapsedSeconds: number;
  cpuTimeMs: number;
  state: string;
  stateFlag: ProcessStateFlag | null;
  commandLine: string;
}

export function parseDarwinPsOutput(stdout: string): Map<number, ParsedPsRow> {
  const map = new Map<number, ParsedPsRow>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.+)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    const cpuPercent = Number(match[3]);
    const rssKb = Number(match[4]);
    const elapsed = match[5]!;
    const cpuTimeRaw = match[6]!;
    const state = match[7]!;
    const commandLine = match[8]!.trim();
    if (!Number.isFinite(pid) || pid <= 0) continue;
    map.set(pid, {
      pid,
      ppid: Number.isFinite(ppid) ? ppid : 0,
      cpuPercent: Number.isFinite(cpuPercent) ? cpuPercent : 0,
      rssKb: Number.isFinite(rssKb) ? rssKb : 0,
      elapsed,
      elapsedSeconds: Math.round(parsePsDuration(elapsed)),
      cpuTimeMs: Math.round(parsePsDuration(cpuTimeRaw) * 1000),
      state,
      stateFlag: classifyPosixStateFlag(state),
      commandLine,
    });
  }
  return map;
}

export interface ParsedDarwinEnv {
  paseoEnv: { agentId: string | null; workspaceId: string | null } | null;
  osManagedService: boolean;
}

/**
 * Extracts PASEO_AGENT_ID, PASEO_WORKSPACE_ID, and launchd/app XPC_SERVICE_NAME strictly
 * from the environment suffix after `knownCommandLine`, so command-line arguments cannot spoof them.
 */
export function parseDarwinPsEnvOutput(
  stdout: string,
  commandByPid: ReadonlyMap<number, { commandLine: string }>,
): Map<number, ParsedDarwinEnv> {
  const map = new Map<number, ParsedDarwinEnv>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const spaceIdx = line.search(/\s/);
    if (spaceIdx === -1) continue;
    const pid = Number(line.slice(0, spaceIdx));
    if (!Number.isFinite(pid) || pid <= 0) continue;
    const rest = line.slice(spaceIdx + 1);
    const knownCmd = commandByPid.get(pid)?.commandLine ?? "";
    let envSlice = rest;
    if (knownCmd.length > 0 && rest.startsWith(knownCmd)) {
      envSlice = rest.slice(knownCmd.length);
    } else if (knownCmd.length > 0) {
      const idx = rest.indexOf(knownCmd);
      if (idx !== -1) {
        envSlice = rest.slice(idx + knownCmd.length);
      }
    }
    const agentMatch = envSlice.match(/(?:^|\s)PASEO_AGENT_ID=([^\s]+)/);
    const wsMatch = envSlice.match(/(?:^|\s)PASEO_WORKSPACE_ID=([^\s]+)/);
    const xpcMatch = envSlice.match(/(?:^|\s)XPC_SERVICE_NAME=([^\s]+)/);
    const xpcService = xpcMatch?.[1] ?? null;
    const osManagedService = xpcService !== null && xpcService !== "0";
    const paseoEnv =
      agentMatch || wsMatch
        ? {
            agentId: agentMatch?.[1] ?? null,
            workspaceId: wsMatch?.[1] ?? null,
          }
        : null;
    if (paseoEnv || osManagedService) {
      map.set(pid, { paseoEnv, osManagedService });
    }
  }
  return map;
}

export function parseLsofFieldOutput(stdout: string): Map<number, string[]> {
  const map = new Map<number, string[]>();
  let currentPid: number | null = null;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("p")) {
      const pid = Number(line.slice(1));
      currentPid = Number.isFinite(pid) && pid > 0 ? pid : null;
    } else if (line.startsWith("n") && currentPid !== null) {
      const value = line.slice(1).trim();
      if (!value) continue;
      let list = map.get(currentPid);
      if (!list) {
        list = [];
        map.set(currentPid, list);
      }
      list.push(value);
    }
  }
  return map;
}

export function parseLsofListeningPorts(stdout: string): Map<number, string[]> {
  const raw = parseLsofFieldOutput(stdout);
  const result = new Map<number, string[]>();
  for (const [pid, names] of raw) {
    const ports = new Set<string>();
    for (const name of names) {
      const portMatch = name.match(/:(\d+)(?:\s|$)/);
      if (portMatch) ports.add(`:${portMatch[1]}`);
    }
    if (ports.size > 0) {
      result.set(pid, [...ports].sort());
    }
  }
  return result;
}

async function execAllowingNonZeroStdout(
  command: string,
  args: string[],
  timeoutMs: number,
  maxBuffer: number,
): Promise<string> {
  try {
    const { stdout } = await execCommand(command, args, {
      env: C_LOCALE_ENV,
      timeout: timeoutMs,
      maxBuffer,
    });
    return stdout;
  } catch (err) {
    // lsof commonly exits non-zero when one process exits mid-scan; keep any valid stdout it emitted.
    if (err && typeof err === "object" && "stdout" in err && typeof err.stdout === "string") {
      return err.stdout;
    }
    return "";
  }
}

export async function stopPosixProcess(
  pid: number,
  stateFlag: ProcessStateFlag | null,
): Promise<StopResult> {
  if (stateFlag === "zombie") {
    return { outcome: "failed", error: "Process is already a zombie waiting on its parent." };
  }
  try {
    process.kill(pid, "SIGTERM");
    if (stateFlag === "stopped") {
      // Stopped (SIGSTOP) processes defer SIGTERM until resumed.
      try {
        process.kill(pid, "SIGCONT");
      } catch {
        // Process may already have exited.
      }
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ESRCH") return { outcome: "gone" };
    return {
      outcome: "failed",
      error: err instanceof Error ? err.message : "Could not signal process.",
    };
  }

  for (let attempt = 0; attempt < 7; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      process.kill(pid, 0);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "ESRCH") return { outcome: "stopped" };
      return { outcome: "stopped" };
    }
  }
  return { outcome: "still_running" };
}

function getNumericUidOrUser(): string {
  if (typeof process.getuid === "function") {
    return String(process.getuid());
  }
  return process.env.USER || userInfo().username;
}

export function createDarwinInspector(): ProcessInspector {
  const uid = getNumericUidOrUser();

  return {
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

    async listProcesses(nowMs: number): Promise<ObservedProcess[]> {
      const [statsOut, envOut, cwdOut] = await Promise.all([
        execCommand(
          "ps",
          ["-u", uid, "-o", "pid=,ppid=,pcpu=,rss=,etime=,time=,state=,command="],
          { env: C_LOCALE_ENV, maxBuffer: 32 * 1024 * 1024, timeout: 6000 },
        ).then((r) => r.stdout),
        execAllowingNonZeroStdout(
          "ps",
          ["eww", "-U", uid, "-o", "pid=,command="],
          6000,
          64 * 1024 * 1024,
        ),
        execAllowingNonZeroStdout(
          "lsof",
          ["-n", "-P", "-a", "-u", uid, "-d", "cwd", "-F", "pn"],
          5000,
          16 * 1024 * 1024,
        ),
      ]);

      const stats = parseDarwinPsOutput(statsOut);
      const envs = parseDarwinPsEnvOutput(envOut, stats);
      const cwds = parseLsofFieldOutput(cwdOut);

      const results: ObservedProcess[] = [];
      for (const row of stats.values()) {
        const cwd = cwds.get(row.pid)?.[0] ?? null;
        const envInfo = envs.get(row.pid);
        const startedAtMs = Math.max(0, Math.round((nowMs - row.elapsedSeconds * 1000) / 1000) * 1000);
        const firstToken = row.commandLine.split(/\s+/)[0] || row.commandLine;
        results.push({
          pid: row.pid,
          ppid: row.ppid,
          startedAtMs,
          orphaned: row.ppid <= 1 || !stats.has(row.ppid),
          executable: firstToken,
          commandLine: row.commandLine,
          displayCommand: summarizeCommandLine(firstToken, row.commandLine),
          rssKb: row.rssKb,
          elapsed: row.elapsed,
          elapsedSeconds: row.elapsedSeconds,
          cpuTimeMs: row.cpuTimeMs,
          reportedCpuPercent: row.cpuPercent,
          state: row.state,
          stateFlag: row.stateFlag,
          paseoEnv: envInfo?.paseoEnv ?? null,
          cwd,
          osManagedService: envInfo?.osManagedService ?? false,
        });
      }
      return results;
    },

    async inspectDetails(
      refs: readonly ProcessRef[],
      nowMs: number,
    ): Promise<Map<number, ProcessExtraDetails>> {
      const map = new Map<number, ProcessExtraDetails>();
      if (refs.length === 0) return map;
      const pidArg = refs.map((r) => r.pid).join(",");
      const [portsOut, fdOut] = await Promise.all([
        execAllowingNonZeroStdout(
          "lsof",
          ["-n", "-P", "-iTCP", "-sTCP:LISTEN", "-a", "-p", pidArg, "-F", "pn"],
          4000,
          8 * 1024 * 1024,
        ),
        execAllowingNonZeroStdout(
          "lsof",
          ["-n", "-P", "-a", "-p", pidArg, "-d", "1,2", "-F", "ptn"],
          4000,
          8 * 1024 * 1024,
        ),
      ]);

      const portsByPid = parseLsofListeningPorts(portsOut);
      const fdPathsByPid = new Map<number, Set<string>>();
      let currentPid: number | null = null;
      let currentType: string | null = null;
      for (const line of fdOut.split(/\r?\n/)) {
        if (line.startsWith("p")) {
          const pid = Number(line.slice(1));
          currentPid = Number.isFinite(pid) && pid > 0 ? pid : null;
          currentType = null;
        } else if (line.startsWith("t")) {
          currentType = line.slice(1).trim();
        } else if (line.startsWith("n") && currentPid !== null && currentType === "REG") {
          const filePath = line.slice(1).trim();
          if (filePath.startsWith("/") && !filePath.startsWith("/dev/")) {
            let set = fdPathsByPid.get(currentPid);
            if (!set) {
              set = new Set();
              fdPathsByPid.set(currentPid, set);
            }
            set.add(filePath);
          }
        }
      }

      const ageByPid = new Map<number, number>();
      await Promise.all(
        [...fdPathsByPid.entries()].map(async ([pid, paths]) => {
          let newestMtime = 0;
          for (const filePath of paths) {
            try {
              const info = await stat(filePath);
              if (info.mtimeMs > newestMtime) newestMtime = info.mtimeMs;
            } catch {
              // File may have been unlinked or rotated.
            }
          }
          if (newestMtime > 0) {
            ageByPid.set(pid, Math.max(0, Math.floor((nowMs - newestMtime) / 1000)));
          }
        }),
      );

      for (const ref of refs) {
        map.set(ref.pid, {
          listeningPorts: portsByPid.get(ref.pid) ?? [],
          lastOutputAgoSeconds: ageByPid.get(ref.pid) ?? null,
        });
      }
      return map;
    },

    async stopProcess(ref: ProcessRef, stateFlag: ProcessStateFlag | null): Promise<StopResult> {
      return stopPosixProcess(ref.pid, stateFlag);
    },

    async dispose(): Promise<void> {},
  };
}
