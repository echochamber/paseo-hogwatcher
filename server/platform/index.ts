import { createDarwinInspector } from "./darwin";
import { createLinuxInspector } from "./linux";
import type { ProcessInspector } from "./types";
import { createWin32Inspector } from "./win32";

export function createProcessInspector(
  platform: NodeJS.Platform = process.platform,
): ProcessInspector {
  if (platform === "darwin") return createDarwinInspector();
  if (platform === "linux") return createLinuxInspector();
  if (platform === "win32") return createWin32Inspector();

  return {
    capabilities: {
      platform,
      supported: false,
      unsupportedReason: `Process monitoring is not supported on ${platform}.`,
      env: false,
      cwd: false,
      state: false,
      ports: false,
      outputAge: false,
      gracefulStop: false,
    },
    async listProcesses() {
      return [];
    },
    async inspectDetails() {
      return new Map();
    },
    async stopProcess() {
      return { outcome: "failed", error: `Unsupported platform: ${platform}` };
    },
    async dispose() {},
  };
}
