import type { ProcessStateFlag } from "../../shared/process-monitor";
import type { StopResult } from "./types";

/** Case-sensitive: uppercase T is job-control stop; lowercase t (debugger trace stop) is excluded. */
export function classifyPosixStateFlag(state: string): ProcessStateFlag | null {
  const lead = state.charAt(0);
  if (lead === "T") return "stopped";
  if (lead === "Z") return "zombie";
  if (lead === "U" || lead === "D") return "uninterruptible";
  return null;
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
    } catch {
      // Treat both ESRCH (exited) and EPERM (no longer signalable after exit) as stopped.
      return { outcome: "stopped" };
    }
  }
  return { outcome: "still_running" };
}
