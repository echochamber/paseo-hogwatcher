import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractDarwinExecutable,
  parseDarwinPsEnvOutput,
  parseDarwinPsOutput,
  parseLsofListeningPorts,
  parsePsDuration,
} from "./darwin";
import { classifyPosixStateFlag } from "./posix";
import {
  isDistinctSystemdServiceCgroup,
  parseProcCmdline,
  parseProcEnviron,
  parseProcNetTcpListening,
  parseProcStat,
} from "./linux";
import {
  isInsideDir,
  normalizeExecutableName,
  summarizeCommandLine,
  tokenizeCommandLine,
} from "./paths";
import { buildInspectProcessCommand } from "../../shared/format";
import { parseWin32ProcessJson } from "./win32";

describe("darwin parsers", () => {
  it("parses elapsed and cpu durations across mm:ss, hh:mm:ss, and d-hh:mm:ss", () => {
    assert.equal(parsePsDuration("02:15"), 135);
    assert.equal(parsePsDuration("06:45:33"), 6 * 3600 + 45 * 60 + 33);
    assert.equal(parsePsDuration("02-01:00:05"), 2 * 86400 + 3600 + 5);
  });

  it("classifies POSIX states case-sensitively (T stopped, lowercase t ignored)", () => {
    assert.equal(classifyPosixStateFlag("T+"), "stopped");
    assert.equal(classifyPosixStateFlag("t"), null);
    assert.equal(classifyPosixStateFlag("Z"), "zombie");
    assert.equal(classifyPosixStateFlag("U"), "uninterruptible");
    assert.equal(classifyPosixStateFlag("D"), "uninterruptible");
    assert.equal(classifyPosixStateFlag("S+"), null);
  });

  it("preserves NAME=value arguments in command lines and ignores spoofed PASEO_AGENT_ID in argv", () => {
    const psOut = [
      "100 1 1.5 51200 01:00:00 00:00:12 S make CC=clang test",
      "101 1 0.0 10240 00:05:00 00:00:01 S node script.js PASEO_AGENT_ID=spoofed",
      "102 100 0.2 20480 00:04:00 00:00:02 S env FOO=1 node worker.js",
    ].join("\n");

    const stats = parseDarwinPsOutput(psOut);
    assert.equal(stats.size, 3);
    assert.equal(stats.get(100)!.commandLine, "make CC=clang test");
    assert.equal(stats.get(102)!.commandLine, "env FOO=1 node worker.js");

    const envOut = [
      "100 make CC=clang test HOME=/Users/dev PASEO_AGENT_ID=agt_real PASEO_WORKSPACE_ID=wks_1 XPC_SERVICE_NAME=0",
      "101 node script.js PASEO_AGENT_ID=spoofed HOME=/Users/dev PATH=/usr/bin XPC_SERVICE_NAME=0",
      "102 env FOO=1 node worker.js PASEO_WORKSPACE_ID=wks_2",
    ].join("\n");

    const envs = parseDarwinPsEnvOutput(envOut, stats);
    assert.deepEqual(envs.get(100), {
      paseoEnv: { agentId: "agt_real", workspaceId: "wks_1" },
      osManagedService: false,
    });
    assert.equal(envs.get(101), undefined);
    assert.deepEqual(envs.get(102), {
      paseoEnv: { agentId: null, workspaceId: "wks_2" },
      osManagedService: false,
    });
  });

  it("detects launchd/app services via XPC_SERVICE_NAME and ignores spoofed argv values", () => {
    const psOut = [
      "200 1 0.1 20480 03-01:00:00 00:00:10 S node receiver.mjs",
      "201 1 0.0 10240 05-00:00:00 00:00:05 S python3 -m http.server 8090",
      "202 1 0.0 10240 00:01:00 00:00:01 S node app.js XPC_SERVICE_NAME=com.spoofed.svc",
    ].join("\n");
    const stats = parseDarwinPsOutput(psOut);
    const envOut = [
      "200 node receiver.mjs HOME=/Users/dev XPC_SERVICE_NAME=com.example.telemetry",
      "201 python3 -m http.server 8090 HOME=/Users/dev XPC_SERVICE_NAME=0",
      "202 node app.js XPC_SERVICE_NAME=com.spoofed.svc HOME=/Users/dev XPC_SERVICE_NAME=0",
    ].join("\n");

    const envs = parseDarwinPsEnvOutput(envOut, stats);
    assert.deepEqual(envs.get(200), { paseoEnv: null, osManagedService: true });
    assert.equal(envs.get(201), undefined);
    assert.equal(envs.get(202), undefined);
  });

  it("extracts sorted listening TCP ports from lsof -F pn output", () => {
    const lsofOut = ["p200", "n*:3000", "n127.0.0.1:8080", "n[::1]:3000", "p201", "n*:5173"].join(
      "\n",
    );
    const ports = parseLsofListeningPorts(lsofOut);
    assert.deepEqual(ports.get(200), [":3000", ":8080"]);
    assert.deepEqual(ports.get(201), [":5173"]);
  });

  it("parses optional lstart timestamps including single-digit days and keeps commandLine clean", () => {
    const psOut = [
      "301 1 0.5 10240 01:00:00 00:00:02 S Fri Dec  4 20:34:30 2026 node server.mjs --port 3000",
      "302 1 0.0 5120 00:10:00 00:00:01 S python3 -m http.server",
    ].join("\n");
    const parsed = parseDarwinPsOutput(psOut);
    assert.equal(parsed.size, 2);
    assert.equal(parsed.get(301)!.startedAtMs, Date.parse("Fri Dec  4 20:34:30 2026"));
    assert.equal(parsed.get(301)!.commandLine, "node server.mjs --port 3000");
    assert.equal(parsed.get(302)!.startedAtMs, null);
    assert.equal(parsed.get(302)!.commandLine, "python3 -m http.server");
  });

  it("skips env parsing when knownCommandLine is missing or does not match", () => {
    const commandByPid = new Map([
      [401, { commandLine: "node server.js" }],
      [402, { commandLine: "python3 expected.py" }],
    ]);
    const envOut = [
      "400 unknown-cmd PASEO_AGENT_ID=agt_missing",
      "401 node server.js PASEO_AGENT_ID=agt_match",
      "402 python3 other.py PASEO_AGENT_ID=agt_mismatch",
    ].join("\n");
    const envs = parseDarwinPsEnvOutput(envOut, commandByPid);
    assert.equal(envs.get(400), undefined);
    assert.deepEqual(envs.get(401), {
      paseoEnv: { agentId: "agt_match", workspaceId: null },
      osManagedService: false,
    });
    assert.equal(envs.get(402), undefined);
  });

  it("preserves macOS .app bundle executable paths that contain spaces", () => {
    assert.equal(
      extractDarwinExecutable(
        "/Applications/Visual Studio Code.app/Contents/MacOS/Electron --type=renderer",
      ),
      "/Applications/Visual Studio Code.app/Contents/MacOS/Electron",
    );
    assert.equal(extractDarwinExecutable("/opt/homebrew/bin/node server.js"), "/opt/homebrew/bin/node");
  });
});

describe("linux /proc parsers", () => {
  it("parses /proc/<pid>/stat even when comm contains spaces and parentheses", () => {
    const line =
      "4321 (Web Content (2)) S 1234 4321 4321 0 -1 4194304 100 0 0 0 150 50 0 0 20 0 4 0 98765 0 2500 0 0 0 0 0 0 0 0 0 0 0 0 0 17 0 0 0 0 0 0";
    const parsed = parseProcStat(line);
    assert.ok(parsed);
    assert.equal(parsed.pid, 4321);
    assert.equal(parsed.comm, "Web Content (2)");
    assert.equal(parsed.state, "S");
    assert.equal(parsed.ppid, 1234);
    assert.equal(parsed.utimeTicks, 150);
    assert.equal(parsed.stimeTicks, 50);
    assert.equal(parsed.starttimeTicks, 98765);
    assert.equal(parsed.rssPages, 2500);
  });

  it("parses NUL-separated environ and cmdline buffers", () => {
    const envBuf = Buffer.from("HOME=/home/dev\x00PASEO_AGENT_ID=agt_lin\x00PASEO_WORKSPACE_ID=wks_lin\x00");
    assert.deepEqual(parseProcEnviron(envBuf), {
      agentId: "agt_lin",
      workspaceId: "wks_lin",
    });

    const cmdBuf = Buffer.from("/usr/bin/node\x00server.js\x00--port\x003000\x00");
    assert.equal(parseProcCmdline(cmdBuf), "/usr/bin/node server.js --port 3000");
  });

  it("parses listening socket inodes from /proc/net/tcp", () => {
    const tcp = [
      "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
      "   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 987654 1 0 100 0 0 10 0",
      "   1: 0100007F:1F90 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 111111 1 0 100 0 0 10 0",
    ].join("\n");
    const inodes = parseProcNetTcpListening(tcp);
    assert.equal(inodes.get("987654"), ":3000");
    assert.equal(inodes.get("111111"), undefined);
  });

  it("identifies distinct systemd service cgroups without matching scopes, own cgroup, or terminal servers", () => {
    const own = "0::/user.slice/user-1000.slice/user@1000.service/app.slice/paseo.service\n";
    assert.equal(
      isDistinctSystemdServiceCgroup(
        "0::/user.slice/user-1000.slice/user@1000.service/app.slice/my-telemetry.service\n",
        own,
      ),
      true,
    );
    assert.equal(isDistinctSystemdServiceCgroup(own, own), false);
    assert.equal(
      isDistinctSystemdServiceCgroup(
        "0::/user.slice/user-1000.slice/user@1000.service/app.slice/vte-spawn-123.scope\n",
        own,
      ),
      false,
    );
    assert.equal(
      isDistinctSystemdServiceCgroup(
        "0::/user.slice/user-1000.slice/user@1000.service/app.slice/gnome-terminal-server.service\n",
        own,
      ),
      false,
    );
    assert.equal(
      isDistinctSystemdServiceCgroup("0::/user.slice/user-1000.slice/user@1000.service\n", own),
      false,
    );
  });
});

describe("win32 parsers and cross-platform path helpers", () => {
  it("parses Win32_Process JSON and guards against ParentProcessId reuse via CreationDate", () => {
    const now = 1_700_000_100_000;
    const raw = JSON.stringify([
      {
        ProcessId: 100,
        ParentProcessId: 4,
        Name: "node.exe",
        CommandLine: '"C:\\Program Files\\nodejs\\node.exe" server.js',
        WorkingSetSize: 104_857_600,
        KernelModeTime: 5_000_000,
        UserModeTime: 15_000_000,
        CreationDateMs: 1_700_000_050_000, // newer than child 200 -> reused PID!
      },
      {
        ProcessId: 200,
        ParentProcessId: 100,
        Name: "esbuild.exe",
        CommandLine: "esbuild.exe --service",
        WorkingSetSize: 52_428_800,
        KernelModeTime: 1_000_000,
        UserModeTime: 2_000_000,
        CreationDateMs: 1_700_000_010_000, // older than PID 100
      },
      {
        ProcessId: 300,
        ParentProcessId: 100,
        Name: "vitest.exe",
        CommandLine: "vitest.exe run",
        WorkingSetSize: 20_971_520,
        KernelModeTime: 0,
        UserModeTime: 10_000_000,
        CreationDateMs: 1_700_000_060_000, // valid child of PID 100
      },
    ]);

    const procs = parseWin32ProcessJson(raw, now);
    const byPid = new Map(procs.map((p) => [p.pid, p]));
    assert.equal(byPid.get(100)!.displayCommand, "node.exe server.js");
    assert.equal(byPid.get(100)!.cpuTimeMs, 2000);
    assert.equal(byPid.get(100)!.rssKb, 102_400);
    // PID 200's parent (100) is newer -> treated as orphaned (ppid 0)
    assert.equal(byPid.get(200)!.orphaned, true);
    assert.equal(byPid.get(200)!.ppid, 0);
    // PID 300's parent (100) is older -> valid parent link
    assert.equal(byPid.get(300)!.orphaned, false);
    assert.equal(byPid.get(300)!.ppid, 100);
  });

  it("handles quoted paths and case-insensitive Windows workspace matching", () => {
    assert.deepEqual(tokenizeCommandLine('"C:\\Program Files\\nodejs\\node.exe" app.js --watch'), [
      "C:\\Program Files\\nodejs\\node.exe",
      "app.js",
      "--watch",
    ]);
    assert.equal(
      summarizeCommandLine("node.exe", '"C:\\Program Files\\nodejs\\node.exe" app.js'),
      "node.exe app.js",
    );
    assert.equal(normalizeExecutableName("C:\\Tools\\Claude.EXE"), "claude");
    assert.equal(isInsideDir("c:\\Users\\Alex\\Repo\\sub", "C:\\Users\\Alex\\Repo", "win32"), true);
    assert.equal(isInsideDir("C:\\Users\\Alex\\Repo2", "C:\\Users\\Alex\\Repo", "win32"), false);
    assert.equal(isInsideDir("/Users/alex/repo/sub", "/Users/alex/repo", "darwin"), true);
    assert.equal(isInsideDir("/Users/alex/repo/..cache", "/Users/alex/repo", "darwin"), true);
    assert.equal(isInsideDir("/Users/alex/repo/..", "/Users/alex/repo", "darwin"), false);
    assert.equal(isInsideDir("/Users/alex/repo-other", "/Users/alex/repo", "darwin"), false);
  });

  it("builds OS-appropriate terminal inspect commands per platform", () => {
    assert.equal(
      buildInspectProcessCommand(4242, "darwin"),
      "ps -ww -o pid,ppid,pcpu,rss,etime,stat,command -p 4242",
    );
    assert.equal(
      buildInspectProcessCommand(4242, "linux"),
      "ps -ww -o pid,ppid,pcpu,rss,etime,stat,args -p 4242",
    );
    assert.match(
      buildInspectProcessCommand(4242, "win32"),
      /^Get-CimInstance Win32_Process -Filter "ProcessId=4242"/,
    );
  });
});
