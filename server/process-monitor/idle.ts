import { formatCompactDuration, roundCpu } from "../../shared/format";
import { normalizeExecutableName, tokenizeCommandLine } from "../platform/paths";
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

const INTERACTIVE_SHELL_BASENAMES = new Set([
  "sh",
  "bash",
  "zsh",
  "fish",
  "csh",
  "tcsh",
  "ksh",
  "dash",
  "nu",
  "pwsh",
  "powershell",
  "cmd",
]);

const INTERACTIVE_SHELL_FLAGS = new Set([
  "-i",
  "-l",
  "-il",
  "-li",
  "--login",
  "--interactive",
  "-nologo",
  "-noexit",
]);

const MANAGED_TOOL_SERVER_RE =
  /(?:\bmcp\b|@modelcontextprotocol\/|\.claude\/plugins\/|\bgit\b[^\n]*\bfsmonitor--daemon\b|\b(?:language-server|lsp-server|tsserver|typescript-language-server|pyright-langserver|basedpyright-langserver|rust-analyzer|gopls|clangd|lua-language-server|svelte-language-server|vtsls)\b|\besbuild\b[^\n]*--service\b)/i;

const DIRECT_TEST_RUNNER_BASENAMES = new Set([
  "vitest",
  "jest",
  "mocha",
  "pytest",
  "py.test",
  "rspec",
  "ava",
  "tap",
  "phpunit",
]);

const SUBCOMMAND_TEST_RUNNERS = new Set([
  "bun",
  "deno",
  "cargo",
  "go",
  "dotnet",
  "pnpm",
  "npm",
  "yarn",
  "playwright",
]);

const NODE_RUNTIME_BASENAMES = new Set(["node", "nodejs", "tsx", "ts-node"]);

/**
 * True when a command is a test runner (e.g. `node --test`, `vitest`, `pytest`, `cargo test`).
 * Test runners and temporary servers they spawn should still be flagged if they hang idle.
 */
export function isTestRunnerCommand(executable: string, commandLine: string): boolean {
  const base = normalizeExecutableName(executable);
  if (DIRECT_TEST_RUNNER_BASENAMES.has(base)) return true;

  const tokens = tokenizeCommandLine(commandLine);
  if (tokens.length <= 1) return false;

  if (SUBCOMMAND_TEST_RUNNERS.has(base)) {
    for (let i = 1; i < Math.min(tokens.length, 6); i += 1) {
      const tok = tokens[i]!.toLowerCase();
      if (tok === "test") return true;
      if (!tok.startsWith("-")) break;
    }
    return false;
  }

  if (NODE_RUNTIME_BASENAMES.has(base)) {
    for (let i = 1; i < tokens.length; i += 1) {
      const tok = tokens[i]!;
      if (
        tok === "--test" ||
        tok.startsWith("--test-")
      ) {
        return true;
      }
      if (!tok.startsWith("-")) {
        const targetBase = normalizeExecutableName(tok);
        if (DIRECT_TEST_RUNNER_BASENAMES.has(targetBase)) return true;
        if (targetBase === "playwright" && tokens.slice(i + 1, i + 4).some((t) => t.toLowerCase() === "test")) {
          return true;
        }
        break;
      }
    }
  }

  return false;
}

/**
 * True for interactive prompt shells (`-zsh`, `/bin/zsh`, `bash -l`) that legitimately
 * sit at 0% CPU awaiting input, but false for script/command shells (`bash -c ...`, `zsh foo.sh`).
 */
export function isInteractiveShell(executable: string, commandLine: string): boolean {
  const cleanExec = executable.trim().replace(/^-+/, "");
  const base = normalizeExecutableName(cleanExec);
  if (!INTERACTIVE_SHELL_BASENAMES.has(base)) return false;

  const tokens = tokenizeCommandLine(commandLine);
  if (tokens.length <= 1) return true;
  for (let i = 1; i < tokens.length; i += 1) {
    if (!INTERACTIVE_SHELL_FLAGS.has(tokens[i]!.toLowerCase())) {
      return false;
    }
  }
  return true;
}

/**
 * True for long-lived stdio MCP/LSP/service processes owned by an active agent or workspace.
 * Only exempted while attached to a live session (not lingering or orphaned).
 */
export function isManagedToolServer(commandLine: string): boolean {
  return MANAGED_TOOL_SERVER_RE.test(commandLine);
}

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
    hasListeningDescendant?: boolean;
    inTestRunnerSubtree?: boolean;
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
      hasListeningDescendant = false,
      inTestRunnerSubtree = false,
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

    // Active TCP listeners (dev servers, local proxies) and their parent wrappers naturally sit quiet.
    // Exception: test runners (and temporary servers they spawn) should still be flagged if they hang idle.
    if (!inTestRunnerSubtree && (listeningPorts.length > 0 || hasListeningDescendant)) {
      return { cpuPercent, stale: false, staleLabel: null };
    }

    // Interactive prompt shells and live attached MCP/LSP servers naturally sit at 0% CPU between calls.
    if (isInteractiveShell(proc.executable, proc.commandLine)) {
      return { cpuPercent, stale: false, staleLabel: null };
    }
    if (!proc.orphaned && isManagedToolServer(proc.commandLine)) {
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
