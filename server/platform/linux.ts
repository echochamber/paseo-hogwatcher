import { readdir, readFile, readlink, stat } from "node:fs/promises";
import { execCommand } from "@getpaseo/plugin/server";
import { collectUniquePorts, formatElapsedHms } from "../../shared/format";
import type { ProcessRef, ProcessStateFlag } from "../../shared/process-monitor";
import { classifyPosixStateFlag, stopPosixProcess } from "./posix";
import { summarizeCommandLine } from "./paths";
import type {
  ObservedProcess,
  ProcessExtraDetails,
  ProcessInspector,
  StopResult,
} from "./types";

const DEFAULT_CLOCK_TICKS_PER_SEC = 100;
const DEFAULT_PAGE_SIZE = 4096;

export interface ParsedLinuxProcStat {
  pid: number;
  comm: string;
  state: string;
  stateFlag: ProcessStateFlag | null;
  ppid: number;
  utimeTicks: number;
  stimeTicks: number;
  starttimeTicks: number;
  rssPages: number;
}

/**
 * Parses `/proc/<pid>/stat`, handling `comm` values that contain spaces or parentheses
 * by anchoring on the last `)`.
 */
export function parseProcStat(content: string): ParsedLinuxProcStat | null {
  const openIdx = content.indexOf("(");
  const closeIdx = content.lastIndexOf(")");
  if (openIdx === -1 || closeIdx <= openIdx) return null;

  const pid = Number(content.slice(0, openIdx).trim());
  if (!Number.isFinite(pid) || pid <= 0) return null;

  const comm = content.slice(openIdx + 1, closeIdx);
  const rest = content.slice(closeIdx + 1).trim().split(/\s+/);
  // Field 3 (state) is index 0 in `rest`.
  // 0:state, 1:ppid, 11:utime, 12:stime, 19:starttime, 21:rss
  if (rest.length < 22) return null;

  const state = rest[0]!;
  const ppid = Number(rest[1]);
  const utimeTicks = Number(rest[11]);
  const stimeTicks = Number(rest[12]);
  const starttimeTicks = Number(rest[19]);
  const rssPages = Number(rest[21]);

  if (![ppid, utimeTicks, stimeTicks, starttimeTicks, rssPages].every(Number.isFinite)) {
    return null;
  }

  return {
    pid,
    comm,
    state,
    stateFlag: classifyPosixStateFlag(state),
    ppid,
    utimeTicks,
    stimeTicks,
    starttimeTicks,
    rssPages: Math.max(0, rssPages),
  };
}

export function parseProcEnviron(
  buf: Buffer | string,
): { agentId: string | null; workspaceId: string | null } | null {
  const raw = typeof buf === "string" ? buf : buf.toString("utf8");
  let agentId: string | null = null;
  let workspaceId: string | null = null;
  for (const entry of raw.split("\0")) {
    if (!entry) continue;
    if (entry.startsWith("PASEO_AGENT_ID=")) {
      agentId = entry.slice("PASEO_AGENT_ID=".length) || null;
    } else if (entry.startsWith("PASEO_WORKSPACE_ID=")) {
      workspaceId = entry.slice("PASEO_WORKSPACE_ID=".length) || null;
    }
    if (agentId && workspaceId) break;
  }
  return agentId || workspaceId ? { agentId, workspaceId } : null;
}

export function parseProcCmdline(buf: Buffer | string): string {
  const raw = typeof buf === "string" ? buf : buf.toString("utf8");
  return raw
    .split("\0")
    .filter((token) => token.length > 0)
    .join(" ");
}

/** Parses `/proc/net/tcp` or `/proc/net/tcp6`, returning socket inode -> `:port` for LISTEN (`0A`) sockets. */
export function parseProcNetTcpListening(content: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = content.split(/\r?\n/);
  for (let i = 1; i < lines.length; i += 1) {
    const parts = lines[i]!.trim().split(/\s+/);
    if (parts.length < 10) continue;
    const localAddress = parts[1]!;
    const stateHex = parts[3]!;
    const inode = parts[9]!;
    if (stateHex !== "0A" || !inode || inode === "0") continue;
    const colonIdx = localAddress.lastIndexOf(":");
    if (colonIdx === -1) continue;
    const port = Number.parseInt(localAddress.slice(colonIdx + 1), 16);
    if (Number.isFinite(port) && port > 0) {
      map.set(inode, `:${port}`);
    }
  }
  return map;
}

const TERMINAL_SERVICE_RE =
  /(?:^|\/)(?:gnome-terminal-server|konsole|kitty|alacritty|wezterm|ghostty|tilix|terminator|xfce4-terminal|mate-terminal|foot-server|tmux|screen)(?:@[^/]*)?\.service$/i;

export function extractSystemdCgroupPath(cgroupContent: string): string | null {
  let v1Systemd: string | null = null;
  for (const rawLine of cgroupContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const firstColon = line.indexOf(":");
    const secondColon = firstColon === -1 ? -1 : line.indexOf(":", firstColon + 1);
    if (secondColon === -1) continue;
    const hierarchy = line.slice(0, firstColon);
    const controllers = line.slice(firstColon + 1, secondColon);
    const cgroupPath = line.slice(secondColon + 1);
    if (hierarchy === "0" && controllers === "") {
      return cgroupPath;
    }
    if (controllers === "name=systemd") {
      v1Systemd = cgroupPath;
    }
  }
  return v1Systemd;
}

/**
 * Returns true when a Linux process runs inside a dedicated systemd `.service` unit
 * distinct from Paseo's own cgroup (excluding `user@<uid>.service` and terminal servers).
 */
export function isDistinctSystemdServiceCgroup(
  procCgroupContent: string,
  ownCgroupContent: string | null,
): boolean {
  const procPath = extractSystemdCgroupPath(procCgroupContent);
  if (!procPath || !procPath.endsWith(".service")) return false;
  if (/\/user@\d+\.service$/.test(procPath)) return false;
  if (TERMINAL_SERVICE_RE.test(procPath)) return false;
  const ownPath = ownCgroupContent ? extractSystemdCgroupPath(ownCgroupContent) : null;
  if (ownPath && ownPath === procPath) return false;
  return true;
}

async function readBootTimeSeconds(): Promise<number | null> {
  try {
    const content = await readFile("/proc/stat", "utf8");
    const match = content.match(/^btime\s+(\d+)/m);
    if (!match) return null;
    const btime = Number(match[1]);
    return Number.isFinite(btime) ? btime : null;
  } catch {
    return null;
  }
}

async function readSystemConfig(): Promise<{ clockTicks: number; pageSize: number }> {
  let clockTicks = DEFAULT_CLOCK_TICKS_PER_SEC;
  let pageSize = DEFAULT_PAGE_SIZE;
  try {
    const [clk, pg] = await Promise.all([
      execCommand("getconf", ["CLK_TCK"], { timeout: 2000 }).catch(() => null),
      execCommand("getconf", ["PAGESIZE"], { timeout: 2000 }).catch(() => null),
    ]);
    const parsedClk = clk ? Number(clk.stdout.trim()) : Number.NaN;
    if (Number.isFinite(parsedClk) && parsedClk > 0) clockTicks = parsedClk;
    const parsedPg = pg ? Number(pg.stdout.trim()) : Number.NaN;
    if (Number.isFinite(parsedPg) && parsedPg > 0) pageSize = parsedPg;
  } catch {
    // Fall back to standard Linux defaults.
  }
  return { clockTicks, pageSize };
}

export function createLinuxInspector(): ProcessInspector {
  const myUid = typeof process.getuid === "function" ? process.getuid() : null;
  let sysConfigPromise: Promise<{ clockTicks: number; pageSize: number }> | null = null;
  let ownCgroupPromise: Promise<string | null> | null = null;
  let bootTimePromise: Promise<number | null> | null = null;

  function getSysConfig() {
    if (!sysConfigPromise) sysConfigPromise = readSystemConfig();
    return sysConfigPromise;
  }

  function getOwnCgroup() {
    if (!ownCgroupPromise) {
      ownCgroupPromise = readFile("/proc/self/cgroup", "utf8").catch(() => null);
    }
    return ownCgroupPromise;
  }

  function getBootTimeSeconds() {
    if (!bootTimePromise) {
      bootTimePromise = readBootTimeSeconds();
    }
    return bootTimePromise;
  }

  return {
    capabilities: {
      platform: "linux",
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
      const [{ clockTicks, pageSize }, bootTimeSec, ownCgroup, entries] = await Promise.all([
        getSysConfig(),
        getBootTimeSeconds(),
        getOwnCgroup(),
        readdir("/proc"),
      ]);

      const pids = entries
        .filter((name) => /^\d+$/.test(name))
        .map((name) => Number(name))
        .filter((pid) => Number.isFinite(pid) && pid > 0);

      const rawList: Array<Omit<ObservedProcess, "orphaned">> = [];
      const livePidSet = new Set<number>();

      await Promise.all(
        pids.map(async (pid) => {
          const dir = `/proc/${pid}`;
          try {
            if (myUid !== null) {
              const dirStat = await stat(dir);
              if (dirStat.uid !== myUid) return;
            }
            const statRaw = await readFile(`${dir}/stat`, "utf8");
            const parsed = parseProcStat(statRaw);
            if (!parsed) return;

            const [cmdlineBuf, environBuf, cwdLink] = await Promise.all([
              readFile(`${dir}/cmdline`).catch(() => Buffer.alloc(0)),
              readFile(`${dir}/environ`).catch(() => Buffer.alloc(0)),
              readlink(`${dir}/cwd`).catch(() => null),
            ]);

            const cmdline = parseProcCmdline(cmdlineBuf) || parsed.comm;
            const startedAtMs =
              bootTimeSec !== null
                ? Math.round((bootTimeSec + parsed.starttimeTicks / clockTicks) * 1000)
                : 0;
            const elapsedSeconds =
              startedAtMs > 0 ? Math.max(0, Math.floor((nowMs - startedAtMs) / 1000)) : 0;
            const cpuTimeMs = Math.round(
              ((parsed.utimeTicks + parsed.stimeTicks) / clockTicks) * 1000,
            );
            const rssKb = Math.round((parsed.rssPages * pageSize) / 1024);

            const paseoEnv = parseProcEnviron(environBuf);
            let osManagedService = false;
            if (!paseoEnv && cwdLink) {
              const procCgroup = await readFile(`${dir}/cgroup`, "utf8").catch(() => "");
              osManagedService = isDistinctSystemdServiceCgroup(procCgroup, ownCgroup);
            }

            livePidSet.add(pid);
            rawList.push({
              pid,
              ppid: parsed.ppid,
              startedAtMs,
              executable: parsed.comm,
              commandLine: cmdline,
              displayCommand: summarizeCommandLine(parsed.comm, cmdline),
              rssKb,
              elapsed: formatElapsedHms(elapsedSeconds),
              elapsedSeconds,
              cpuTimeMs,
              reportedCpuPercent: null,
              state: parsed.state,
              stateFlag: parsed.stateFlag,
              paseoEnv,
              cwd: cwdLink,
              osManagedService,
            });
          } catch {
            // Process exited or is inaccessible during scan.
          }
        }),
      );

      return rawList.map((row) => ({
        ...row,
        orphaned: row.ppid <= 1 || !livePidSet.has(row.ppid),
      }));
    },

    async inspectDetails(
      refs: readonly ProcessRef[],
      nowMs: number,
    ): Promise<Map<number, ProcessExtraDetails>> {
      const map = new Map<number, ProcessExtraDetails>();
      if (refs.length === 0) return map;

      const [tcp4, tcp6] = await Promise.all([
        readFile("/proc/net/tcp", "utf8").catch(() => ""),
        readFile("/proc/net/tcp6", "utf8").catch(() => ""),
      ]);
      const listenInodes = new Map<string, string>([
        ...parseProcNetTcpListening(tcp4),
        ...parseProcNetTcpListening(tcp6),
      ]);

      await Promise.all(
        refs.map(async (ref) => {
          const ports = new Set<string>();
          let newestMtime = 0;
          try {
            const fds = await readdir(`/proc/${ref.pid}/fd`);
            await Promise.all(
              fds.map(async (fd) => {
                try {
                  const target = await readlink(`/proc/${ref.pid}/fd/${fd}`);
                  if (listenInodes.size > 0 && target.startsWith("socket:[")) {
                    const inode = target.slice("socket:[".length, -1);
                    const port = listenInodes.get(inode);
                    if (port) ports.add(port);
                  }
                  if (
                    (fd === "1" || fd === "2") &&
                    target.startsWith("/") &&
                    !target.startsWith("/dev/")
                  ) {
                    const info = await stat(`/proc/${ref.pid}/fd/${fd}`);
                    if (info.isFile() && info.mtimeMs > newestMtime) {
                      newestMtime = info.mtimeMs;
                    }
                  }
                } catch {
                  // FD closed or unreadable.
                }
              }),
            );
          } catch {
            // Process exited or fd directory unreadable.
          }

          map.set(ref.pid, {
            listeningPorts: collectUniquePorts(ports),
            lastOutputAgoSeconds:
              newestMtime > 0 ? Math.max(0, Math.floor((nowMs - newestMtime) / 1000)) : null,
          });
        }),
      );

      return map;
    },

    async stopProcess(ref: ProcessRef, stateFlag: ProcessStateFlag | null): Promise<StopResult> {
      return stopPosixProcess(ref.pid, stateFlag);
    },

    async dispose(): Promise<void> {},
  };
}
