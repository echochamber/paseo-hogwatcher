import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const DEFAULT_EXEMPT_PATTERNS = [
  "tmux",
  "gpg-agent",
  "ssh-agent",
  "watchman",
  "adb",
].join("\n");

export const attributionSourceSchema = z.enum(["env", "ppid", "cwd"]);
export type AttributionSource = z.infer<typeof attributionSourceSchema>;

export const processStateFlagSchema = z.enum(["stopped", "zombie", "uninterruptible"]);
export type ProcessStateFlag = z.infer<typeof processStateFlagSchema>;

export const processRefSchema = z.object({
  pid: z.number().int().positive(),
  startedAtMs: z.number().nonnegative(),
});
export type ProcessRef = z.infer<typeof processRefSchema>;

export const platformCapabilitiesSchema = z.object({
  platform: z.string(),
  supported: z.boolean(),
  unsupportedReason: z.string().nullable(),
  env: z.boolean(),
  cwd: z.boolean(),
  state: z.boolean(),
  ports: z.boolean(),
  outputAge: z.boolean(),
  gracefulStop: z.boolean(),
});
export type PlatformCapabilities = z.infer<typeof platformCapabilitiesSchema>;

export const processItemSchema = z.object({
  pid: z.number().int().positive(),
  ppid: z.number().int().nonnegative(),
  startedAtMs: z.number().nonnegative(),
  cpuPercent: z.number(),
  rssKb: z.number().int().nonnegative(),
  elapsed: z.string(),
  elapsedSeconds: z.number().int().nonnegative(),
  state: z.string(),
  stateFlag: processStateFlagSchema.nullable(),
  listeningPorts: z.array(z.string()),
  lastOutputAgoSeconds: z.number().int().nonnegative().nullable(),
  command: z.string(),
  fullCommand: z.string().optional(),
  attribution: attributionSourceSchema,
  detached: z.boolean(),
  stale: z.boolean(),
  staleLabel: z.string().nullable(),
  bulkStoppable: z.boolean(),
  isDirectAgentRoot: z.boolean().optional(),
  matchedExemptPattern: z.string().nullable().optional(),
});
export type ProcessItem = z.infer<typeof processItemSchema>;

export const agentProcessGroupSchema = z.object({
  id: z.string(),
  kind: z.enum(["agent", "terminal", "workspace_cwd"]),
  agentId: z.string().nullable(),
  workspaceId: z.string().nullable(),
  title: z.string(),
  subtitle: z.string().nullable(),
  status: z.string().nullable(),
  lingering: z.boolean(),
  unknown: z.boolean(),
  staleCount: z.number().int().nonnegative(),
  cpuPercent: z.number(),
  rssKb: z.number().int().nonnegative(),
  processes: z.array(processItemSchema),
});
export type AgentProcessGroup = z.infer<typeof agentProcessGroupSchema>;

export const workspaceProcessGroupSchema = z.object({
  workspaceId: z.string(),
  projectName: z.string().nullable(),
  workspaceName: z.string(),
  cpuPercent: z.number(),
  rssKb: z.number().int().nonnegative(),
  processCount: z.number().int().nonnegative(),
  lingeringCount: z.number().int().nonnegative(),
  staleCount: z.number().int().nonnegative(),
  tabs: z.array(agentProcessGroupSchema),
});
export type WorkspaceProcessGroup = z.infer<typeof workspaceProcessGroupSchema>;

export const processSnapshotSchema = z.object({
  capturedAt: z.string(),
  capabilities: platformCapabilitiesSchema,
  totalCpuPercent: z.number(),
  totalRssKb: z.number().int().nonnegative(),
  totalProcessCount: z.number().int().nonnegative(),
  lingeringProcessCount: z.number().int().nonnegative(),
  lingeringRssKb: z.number().int().nonnegative(),
  staleProcessCount: z.number().int().nonnegative(),
  lingeringSessions: z.array(agentProcessGroupSchema),
  unknownSessions: z.array(agentProcessGroupSchema),
  activeWorkspaces: z.array(workspaceProcessGroupSchema),
});
export type ProcessSnapshot = z.infer<typeof processSnapshotSchema>;

export const DEFAULT_INVESTIGATOR_PROVIDER = "claude/claude-sonnet-5-5";

export const hogwatcherSettings = defineSettings({
  id: "hogwatcher",
  scope: "host",
  version: 1,
  schema: z.object({
    provider: z.string().default(DEFAULT_INVESTIGATOR_PROVIDER),
    modeId: z.string().default("auto"),
    thinkingOptionId: z.string().default("medium"),
    extraInstructions: z.string().default(""),
    ignorePatterns: z.string().default(""),
    allowStalePatterns: z.string().default(DEFAULT_EXEMPT_PATTERNS),
    staleIdleMinutes: z.number().int().min(0).max(1440).default(60),
    showWorkspaceMemoryBadge: z.boolean().default(true),
    workspaceBadgeMinMemoryMb: z.number().int().min(-1).max(16384).default(50),
    workspaceBadgeMinCpuPercent: z.number().min(-1).max(1000).default(10),
    enableAgentTool: z.boolean().default(false),
  }),
});

export type HogwatcherSettingsValues = z.infer<typeof hogwatcherSettings.schema>;

export const DEFAULT_HOGWATCHER_SETTINGS: HogwatcherSettingsValues =
  hogwatcherSettings.schema.parse({});

export const processSnapshotRpc = defineRpc({
  name: "process-monitor.snapshot",
  input: z.object({
    forceRefresh: z.boolean().optional(),
  }),
  output: processSnapshotSchema,
});

export const processKillRpc = defineRpc({
  name: "process-monitor.kill",
  input: z.object({
    scope: z.enum(["pids", "residual", "idle"]).default("pids"),
    targets: z.array(processRefSchema).optional(),
  }),
  output: z.object({
    stopped: z.array(z.number().int().positive()),
    stillRunning: z.array(z.number().int().positive()),
    failed: z.array(z.object({ pid: z.number().int().positive(), error: z.string() })),
  }),
});

export const processInvestigateRpc = defineRpc({
  name: "process-monitor.investigate",
  input: z.object({
    targets: z.array(processRefSchema).min(1),
    workspaceId: z.string().nullable().optional(),
    sessionTitle: z.string().optional(),
    provider: z.string().optional(),
  }),
  output: z.object({
    agentId: z.string(),
    workspaceId: z.string().nullable(),
  }),
});

export const selectOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
});
export type SelectOption = z.infer<typeof selectOptionSchema>;

export const investigatorOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
  provider: z.string(),
  thinkingOptions: z.array(selectOptionSchema),
  defaultThinkingLabel: z.string().nullable(),
});
export type InvestigatorOption = z.infer<typeof investigatorOptionSchema>;

export const processInvestigatorOptionsRpc = defineRpc({
  name: "process-monitor.investigator-options",
  input: z.object({}),
  output: z.object({
    defaultProvider: z.string(),
    autoModelLabel: z.string().nullable(),
    options: z.array(investigatorOptionSchema),
    modesByProvider: z.record(z.string(), z.array(selectOptionSchema)),
    defaultModeByProvider: z.record(z.string(), z.string()),
  }),
});
