import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import { formatElapsedHms } from "../../shared/format";
import type { PlatformCapabilities, ProcessRef } from "../../shared/process-monitor";
import { summarizeCommandLine } from "./paths";
import type {
  ObservedProcess,
  ProcessExtraDetails,
  ProcessInspector,
  StopResult,
} from "./types";

interface RawWin32Process {
  ProcessId?: number;
  ParentProcessId?: number;
  Name?: string | null;
  CommandLine?: string | null;
  WorkingSetSize?: number | string | null;
  KernelModeTime?: number | string | null;
  UserModeTime?: number | string | null;
  CreationDateMs?: number | null;
}

/**
 * Pure parser for the JSON emitted by the PowerShell `Win32_Process` query.
 * Guards against Windows ParentProcessId reuse by accepting a parent link only
 * when the parent's `CreationDateMs` is <= the child's `CreationDateMs`.
 */
export function parseWin32ProcessJson(rawJson: string, nowMs: number): ObservedProcess[] {
  const trimmed = rawJson.trim();
  if (!trimmed) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  const rows: RawWin32Process[] = Array.isArray(parsed) ? parsed : [parsed as RawWin32Process];
  const creationByPid = new Map<number, number>();
  for (const row of rows) {
    if (typeof row.ProcessId === "number" && row.ProcessId > 0) {
      creationByPid.set(row.ProcessId, typeof row.CreationDateMs === "number" ? row.CreationDateMs : 0);
    }
  }

  const results: ObservedProcess[] = [];
  for (const row of rows) {
    const pid = row.ProcessId;
    if (typeof pid !== "number" || !Number.isFinite(pid) || pid <= 0) continue;
    const rawPpid = typeof row.ParentProcessId === "number" ? row.ParentProcessId : 0;
    const startedAtMs = typeof row.CreationDateMs === "number" && row.CreationDateMs > 0 ? row.CreationDateMs : 0;
    const parentStartedAt = creationByPid.get(rawPpid);
    const parentValid =
      rawPpid > 0 &&
      parentStartedAt !== undefined &&
      (startedAtMs === 0 || parentStartedAt === 0 || parentStartedAt <= startedAtMs);

    const elapsedSeconds =
      startedAtMs > 0 ? Math.max(0, Math.floor((nowMs - startedAtMs) / 1000)) : 0;
    const kernel100ns = Number(row.KernelModeTime ?? 0) || 0;
    const user100ns = Number(row.UserModeTime ?? 0) || 0;
    const cpuTimeMs = Math.round((kernel100ns + user100ns) / 10_000);
    const rssKb = Math.max(0, Math.round((Number(row.WorkingSetSize ?? 0) || 0) / 1024));
    const executable = (row.Name ?? "").trim() || `pid-${pid}`;
    const commandLine = (row.CommandLine ?? "").trim() || executable;

    results.push({
      pid,
      ppid: parentValid ? rawPpid : 0,
      startedAtMs,
      orphaned: !parentValid,
      executable,
      commandLine,
      displayCommand: summarizeCommandLine(executable, commandLine),
      rssKb,
      elapsed: formatElapsedHms(elapsedSeconds),
      elapsedSeconds,
      cpuTimeMs,
      reportedCpuPercent: null,
      state: "",
      stateFlag: null,
      paseoEnv: null,
      cwd: null,
    });
  }
  return results;
}

const WIN32_QUERY_BODY = [
  `$p = Get-CimInstance Win32_Process | ForEach-Object {`,
  `  $ms = if ($_.CreationDate) { [int64]([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 };`,
  `  [PSCustomObject]@{ ProcessId = $_.ProcessId; ParentProcessId = $_.ParentProcessId; Name = $_.Name; CommandLine = $_.CommandLine; WorkingSetSize = $_.WorkingSetSize; KernelModeTime = $_.KernelModeTime; UserModeTime = $_.UserModeTime; CreationDateMs = $ms }`,
  `};`,
  `if ($p) { $p | ConvertTo-Json -Compress -Depth 2 } else { '[]' };`,
].join(" ");

export function createWin32Inspector(): ProcessInspector {
  const capabilities: PlatformCapabilities = {
    platform: "win32",
    supported: false,
    unsupportedReason:
      "Windows process monitoring is not yet supported because per-process session environment and working directory inspection are unavailable.",
    env: false,
    cwd: false,
    state: false,
    ports: false,
    outputAge: false,
    gracefulStop: false,
  };

  let helper: ChildProcessWithoutNullStreams | null = null;
  let disposed = false;
  let pendingQueue: Promise<unknown> = Promise.resolve();

  async function ensureHelper(): Promise<ChildProcessWithoutNullStreams | null> {
    if (disposed || !capabilities.supported) return null;
    if (helper && helper.exitCode === null && !helper.killed) return helper;

    for (const exe of ["pwsh", "powershell.exe"]) {
      try {
        const child = spawnProcess(
          exe,
          ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "-"],
          { stdio: "pipe", windowsHide: true },
        );
        const teardown = () => {
          if (helper === child) {
            helper = null;
            void terminateProcess(child).catch(() => {});
          }
        };
        child.on("error", teardown);
        child.stdin.on("error", teardown);
        child.stderr.on("error", () => {});
        child.stderr.resume();
        child.once("exit", () => {
          if (helper === child) helper = null;
        });

        const ready = await new Promise<boolean>((resolve) => {
          const onStartFailure = () => resolve(false);
          child.once("error", onStartFailure);
          child.once("exit", onStartFailure);
          setTimeout(() => {
            child.off("error", onStartFailure);
            child.off("exit", onStartFailure);
            resolve(child.exitCode === null);
          }, 150);
        });
        if (ready) {
          helper = child;
          return child;
        }
        void terminateProcess(child).catch(() => {});
      } catch {
        // Try next PowerShell binary.
      }
    }

    capabilities.supported = false;
    capabilities.unsupportedReason =
      "PowerShell (pwsh or powershell.exe) is not available to inspect Windows processes.";
    return null;
  }

  function runQuery(child: ChildProcessWithoutNullStreams): Promise<string> {
    const marker = `__HOGWATCHER_END_${randomBytes(8).toString("hex")}__`;
    const markerRe = new RegExp(`(?:^|\\r?\\n)${marker}(?:\\r?\\n|$)`);
    const decoder = new StringDecoder("utf8");

    return new Promise((resolve, reject) => {
      let buffer = "";
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Timed out waiting for Windows process query."));
      }, 10_000);

      const onData = (chunk: Buffer) => {
        buffer += decoder.write(chunk);
        const match = markerRe.exec(buffer);
        if (match) {
          const payload = buffer.slice(0, match.index).trim();
          cleanup();
          resolve(payload);
        }
      };

      const onFailure = () => {
        cleanup();
        reject(new Error("Windows process helper exited unexpectedly."));
      };

      const cleanup = () => {
        clearTimeout(timer);
        child.stdout.off("data", onData);
        child.off("exit", onFailure);
        child.off("error", onFailure);
        child.stdin.off("error", onFailure);
      };

      child.stdout.on("data", onData);
      child.once("exit", onFailure);
      child.once("error", onFailure);
      child.stdin.once("error", onFailure);
      child.stdin.write(`${WIN32_QUERY_BODY} Write-Output '${marker}'\n`);
    });
  }

  return {
    get capabilities() {
      return { ...capabilities };
    },

    async listProcesses(nowMs: number): Promise<ObservedProcess[]> {
      const task = pendingQueue.then(async () => {
        const child = await ensureHelper();
        if (!child) return [];
        try {
          const raw = await runQuery(child);
          return parseWin32ProcessJson(raw, nowMs);
        } catch {
          if (helper === child) {
            helper = null;
            void terminateProcess(child).catch(() => {});
          }
          return [];
        }
      });
      pendingQueue = task.catch(() => {});
      return task;
    },

    async inspectDetails(): Promise<Map<number, ProcessExtraDetails>> {
      return new Map();
    },

    async stopProcess(ref: ProcessRef): Promise<StopResult> {
      try {
        process.kill(ref.pid, "SIGTERM");
        return { outcome: "stopped" };
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === "ESRCH") return { outcome: "gone" };
        return {
          outcome: "failed",
          error: err instanceof Error ? err.message : "Could not end process.",
        };
      }
    },

    async dispose(): Promise<void> {
      disposed = true;
      if (helper) {
        const child = helper;
        helper = null;
        await terminateProcess(child).catch(() => {});
      }
    },
  };
}
