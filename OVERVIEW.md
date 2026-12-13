Hogwatcher attributes CPU and resident memory usage to individual Paseo agent sessions and workspaces, highlights residual processes left behind after sessions end, and lets you inspect or stop them from a modal or full screen.

## How it works

Hogwatcher uses a platform-specific inspector on the Paseo daemon host:

- **macOS**: reads processes for the current user via `ps` and `lsof` (environment variables, working directory, listening TCP ports, redirected stdout/stderr log age, and POSIX states).
- **Linux**: reads `/proc` directly (`/proc/<pid>/stat`, `cmdline`, `environ`, `cwd`, `fd`, and `/proc/net/tcp{,6}`) with no external binaries required.
- **Windows**: uses a single long-lived PowerShell helper querying `Win32_Process` (process tree, command line, memory, and CPU deltas) with PID-reuse validation. Environment reading, working-directory attribution, ports, log age, and graceful signals are reported as unsupported via capability flags, and Stop buttons label themselves **End**.

Attributed processes are grouped inside **Session Processes**:

- **Residual Processes**: processes positively confirmed to belong to archived or closed sessions, pinned at the top with per-session **Stop** and a **Stop all** menu (**Residual** immediately, **Idle** with a confirmation modal listing targets). Sessions not recognized by this daemon are shown separately as **Unrecognized sessions** and excluded from bulk actions.
- **Active workspaces**: grouped by project and workspace, nested by agent tab, workspace terminals, or other workspace processes, with **Open** to focus an agent tab. Click any expanded process row to open **Process Details** (full Paseo hierarchy, PID, parent PID, uptime, state, ports, last log output age, and attribution).
- **Idle and stuck detection**: uses delta CPU across scans, two-sample uninterruptible I/O checks, job-control stop (`T`), zombie (`Z`), and redirected log file age while exempting active TCP listeners, direct agent roots, and configurable newline-separated command patterns (defaulting to common shared daemons such as `tmux`, `gpg-agent`, `ssh-agent`, `watchman`, and `adb`).
- **Investigator agent**: clicking the inspect icon opens a confirmation modal with a model picker (defaulting to your plugin settings) before starting an agent prompted to inspect the process read-only and recommend keep vs. stop.
- **Optional agent tool (`hogwatcher_processes`)**: off by default; enable under **Settings -> Plugins -> Hogwatcher** to expose a read-only workspace-scoped process lookup tool to interactive agents.
- **Sidebar footer and clickable workspace badges**: live total memory and residual count in the sidebar footer, plus clickable per-workspace badges that open the modal and expand the matching workspace.

## Setup

- Requires Paseo `0.20.2` or later.
- Runs on macOS, Linux, and Windows daemon hosts (Windows requires `pwsh` or `powershell.exe` on `PATH`).
- Default shortcut to open **Session Processes**: `Cmd+Option+Shift+P` on macOS (`Ctrl+Alt+Shift+P` on Linux and Windows). Rebind under **Settings -> Shortcuts -> Hogwatcher**.
- Configure idle threshold, newline-separated exempt/hide patterns, agent tool opt-in, and default investigator model/mode/thinking under **Settings -> Plugins -> Hogwatcher**.

## Capabilities, data access, and limitations

- Local process scanning runs on the Paseo daemon host and does not send data to external servers by itself.
- If you start an **Investigator agent** or enable the opt-in `hogwatcher_processes` agent tool, process metadata (PIDs, command lines, and working directories) is sent to the selected model provider. Command-line arguments may contain sensitive flags or tokens; use **Hide completely** in settings to exclude sensitive utilities.
- Investigator prompts instruct the agent to inspect read-only and not terminate processes, but hard enforcement depends on the session mode you select (for example `plan` or `read-only`) in **Settings -> Plugins -> Hogwatcher**.
- Stop verifies PID plus process start time before signaling and excludes itself, the Paseo host process tree, unrecognized sessions, and working-directory-only matches from bulk actions. On Windows, ending a process is unconditional termination.
- Memory figures report resident set size (RSS / working set), which can overcount shared pages across sibling worker processes compared to OS system monitors.
