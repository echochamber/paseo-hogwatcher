import { formatCompactDuration } from "../../shared/format";
import { normalizeExecutableName } from "../platform/paths";
import type { ObservedProcess } from "../platform/types";
import { sameProcessIdentity } from "./attribution";

const STALE_MAX_LIFETIME_CPU_RATIO = 0.005;

const PROVIDER_CLI_BASENAMES = new Set([
  "claude",
  "codex",
  "antigravity",
  "opencode",
  "copilot",
  "pi",
]);

interface PidActivityState {
  startedAtMs: number;
  lastSampleAtMs: number;
  lastCpuTimeMs: number;
  lastAdvanceAtMs: number;
  consecutiveUninterruptible: number;
}

export interface StaleEvaluation {
  cpuPercent: number;
  stale: boolean;
  staleLabel: string | null;
}

export class ProcessActivityTracker {
  private readonly stateByPid = new Map<number, PidActivityState>();

  prune(livePids: ReadonlySet<number>): void {
    for (const pid of this.stateByPid.keys()) {
      if (!livePids.has(pid)) {
        this.stateByPid.delete(pid);
      }
    }
  }

  evaluate(params: {
    proc: ObservedProcess;
    nowMs: number;
    isLingering: boolean;
    isDirectAgentRoot: boolean;
    exempt: boolean;
    listeningPorts: readonly string[];
    lastOutputAgoSeconds: number | null;
    staleIdleMinutes: number;
  }): StaleEvaluation {
    const {
      proc,
      nowMs,
      isLingering,
      isDirectAgentRoot,
      exempt,
      listeningPorts,
      lastOutputAgoSeconds,
      staleIdleMinutes,
    } = params;

    const prev = this.stateByPid.get(proc.pid);
    const sameProc = prev !== undefined && sameProcessIdentity(prev.startedAtMs, proc.startedAtMs);

    let cpuPercent = 0;
    let entry: PidActivityState;

    if (!sameProc) {
      // Cold first sample: fall back to OS-reported CPU% when available (Darwin); 0% otherwise.
      cpuPercent = proc.reportedCpuPercent !== null ? roundCpu(proc.reportedCpuPercent) : 0;
      entry = {
        startedAtMs: proc.startedAtMs,
        lastSampleAtMs: nowMs,
        lastCpuTimeMs: proc.cpuTimeMs,
        lastAdvanceAtMs: nowMs,
        consecutiveUninterruptible: proc.stateFlag === "uninterruptible" ? 1 : 0,
      };
      this.stateByPid.set(proc.pid, entry);
    } else {
      const wallDeltaMs = nowMs - prev.lastSampleAtMs;
      const cpuDeltaMs = Math.max(0, proc.cpuTimeMs - prev.lastCpuTimeMs);
      if (wallDeltaMs >= 250) {
        cpuPercent = roundCpu((cpuDeltaMs / wallDeltaMs) * 100);
      } else {
        cpuPercent = proc.reportedCpuPercent !== null ? roundCpu(proc.reportedCpuPercent) : 0;
      }

      const madeProgress = cpuDeltaMs >= 200 || cpuPercent >= 0.5;
      entry = {
        startedAtMs: proc.startedAtMs,
        lastSampleAtMs: nowMs,
        lastCpuTimeMs: proc.cpuTimeMs,
        lastAdvanceAtMs: madeProgress ? nowMs : prev.lastAdvanceAtMs,
        consecutiveUninterruptible:
          proc.stateFlag === "uninterruptible" ? prev.consecutiveUninterruptible + 1 : 0,
      };
      this.stateByPid.set(proc.pid, entry);
    }

    // Zombies are already dead regardless of exemptions.
    if (proc.stateFlag === "zombie") {
      return { cpuPercent, stale: true, staleLabel: "zombie" };
    }

    if (isLingering || exempt || isDirectAgentRoot) {
      return { cpuPercent, stale: false, staleLabel: null };
    }

    if (PROVIDER_CLI_BASENAMES.has(normalizeExecutableName(proc.executable))) {
      return { cpuPercent, stale: false, staleLabel: null };
    }

    // Require 2 consecutive samples in uninterruptible state so brief disk I/O never false-positives.
    if (proc.stateFlag === "stopped") {
      return { cpuPercent, stale: true, staleLabel: "stopped (SIGSTOP)" };
    }
    if (
      proc.stateFlag === "uninterruptible" &&
      entry.consecutiveUninterruptible >= 2 &&
      proc.elapsedSeconds >= 60
    ) {
      return { cpuPercent, stale: true, staleLabel: "hung I/O" };
    }

    if (staleIdleMinutes <= 0) {
      return { cpuPercent, stale: false, staleLabel: null };
    }

    // Active TCP listeners (dev servers, local proxies) are expected to sit quiet between requests.
    if (listeningPorts.length > 0) {
      return { cpuPercent, stale: false, staleLabel: null };
    }

    const minElapsedS = staleIdleMinutes * 60;
    const observedIdleThresholdMs = Math.max(
      15 * 60 * 1000,
      Math.round((staleIdleMinutes * 60 * 1000) / 2),
    );
    const coldElapsedS = staleIdleMinutes * 2 * 60;
    const noOutputThresholdS = staleIdleMinutes * 60;

    if (
      lastOutputAgoSeconds !== null &&
      proc.elapsedSeconds >= noOutputThresholdS &&
      lastOutputAgoSeconds >= noOutputThresholdS &&
      cpuPercent < 0.2
    ) {
      return {
        cpuPercent,
        stale: true,
        staleLabel: `no output ${formatCompactDuration(lastOutputAgoSeconds)}`,
      };
    }

    const observedIdleMs = nowMs - entry.lastAdvanceAtMs;
    if (
      proc.elapsedSeconds >= minElapsedS &&
      observedIdleMs >= observedIdleThresholdMs &&
      cpuPercent < 0.2
    ) {
      return {
        cpuPercent,
        stale: true,
        staleLabel: `idle ${formatCompactDuration(Math.round(observedIdleMs / 1000))}`,
      };
    }

    const lifetimeCpuRatio =
      proc.elapsedSeconds > 0 ? proc.cpuTimeMs / 1000 / proc.elapsedSeconds : 1;
    if (
      proc.elapsedSeconds >= coldElapsedS &&
      cpuPercent < 0.2 &&
      lifetimeCpuRatio < STALE_MAX_LIFETIME_CPU_RATIO
    ) {
      return {
        cpuPercent,
        stale: true,
        staleLabel: `idle ${formatCompactDuration(proc.elapsedSeconds)}`,
      };
    }

    return { cpuPercent, stale: false, staleLabel: null };
  }
}

export function roundCpu(value: number): number {
  return Math.round(value * 10) / 10;
}
