import type {
  PlatformCapabilities,
  ProcessRef,
  ProcessStateFlag,
} from "../../shared/process-monitor";

export interface ObservedProcess extends ProcessRef {
  ppid: number;
  orphaned: boolean;
  executable: string;
  commandLine: string;
  displayCommand: string;
  rssKb: number;
  elapsed: string;
  elapsedSeconds: number;
  cpuTimeMs: number;
  /** Instantaneous OS-reported CPU%, used only as fallback before a second delta sample exists. */
  reportedCpuPercent: number | null;
  state: string;
  stateFlag: ProcessStateFlag | null;
  paseoEnv: {
    agentId: string | null;
    workspaceId: string | null;
  } | null;
  cwd: string | null;
  /** True for OS-supervised services (macOS launchd jobs/app bundles, Linux distinct systemd services). */
  osManagedService?: boolean;
}

export interface ProcessExtraDetails {
  listeningPorts: string[];
  lastOutputAgoSeconds: number | null;
}

export type StopOutcome = "stopped" | "still_running" | "gone" | "failed";

export interface StopResult {
  outcome: StopOutcome;
  error?: string;
}

export interface ProcessInspector {
  readonly capabilities: PlatformCapabilities;
  listProcesses(nowMs: number): Promise<ObservedProcess[]>;
  inspectDetails(
    refs: readonly ProcessRef[],
    nowMs: number,
  ): Promise<Map<number, ProcessExtraDetails>>;
  stopProcess(ref: ProcessRef, stateFlag: ProcessStateFlag | null): Promise<StopResult>;
  dispose(): Promise<void>;
}
