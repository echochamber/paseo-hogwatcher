Hogwatcher tracks CPU and resident memory usage by Paseo session and workspace. It surfaces residual or idle background processes so you can inspect or stop them from a modal or full screen.

## How it works

Hogwatcher runs a platform-specific process inspector on the Paseo daemon host:

- **macOS**: reads processes for the current user with `ps` and `lsof`. Collects environment variables, working directory, listening TCP ports, log output age, and POSIX states.
- **Linux**: reads `/proc` directly (`/proc/<pid>/stat`, `cmdline`, `environ`, `cwd`, `fd`, and `/proc/net/tcp{,6}`). Requires no external binaries.
- **Windows**: runs a single long-lived PowerShell helper over `Win32_Process` with PID-reuse validation. Unsupported probes (environment, cwd, ports, log age, graceful signals) are reported via capability flags, and Stop buttons label themselves **End**.

Attributed processes appear inside **Session Processes**:

- **Residual Processes**: processes verified to belong to archived or closed sessions. Pinned at the top with per-session **Stop** and a **Stop all** menu (**Residual** immediately, **Idle** with a target confirmation modal). Unrecognized sessions stay separate and excluded from bulk actions.
- **Active workspaces**: grouped by project and workspace, then nested by agent tab, workspace terminals, or other workspace processes. Click any process row to open **Process Details** (hierarchy, PID, parent PID, uptime, state, ports, log output age, and attribution).
- **Scoping**: filter by **All**, **Project**, **Workspace**, or **Session** from the scope bar or by clicking a project tab. Clicking a workspace row badge opens **Session Processes** pre-scoped to that workspace.
- **Idle and stuck detection**: checks delta CPU across scans, two-sample hung I/O, job-control stop (`T`), zombies (`Z`), and redirected log age. Active TCP listeners, interactive prompt shells, live attached MCP/LSP servers, OS-managed services (`launchd` / systemd), direct agent roots, and configured exempt patterns are skipped.
- **Investigator agent**: clicking the inspect icon opens a confirmation modal with a model picker. The spawned agent inspects the process read-only and recommends keep or stop.
- **Optional agent tool (`hogwatcher_processes`)**: off by default. Enable under **Settings -> Plugins -> Hogwatcher** to give interactive agents read-only, workspace-scoped process lookup.
- **Sidebar footer and workspace badges**: shows total memory and residual counts in the sidebar footer, plus clickable memory/CPU and lingering badges on workspace rows.

## Setup

- Requires Paseo `0.20.2` or later.
- Runs on macOS, Linux, and Windows daemon hosts (Windows requires `pwsh` or `powershell.exe` on `PATH`).
- Default shortcut: `Cmd+Option+Shift+P` on macOS (`Ctrl+Alt+Shift+P` on Linux and Windows). Rebind under **Settings -> Shortcuts -> Hogwatcher**.
- Configure idle threshold, exempt/hide pattern lists, workspace badge memory/CPU thresholds, agent tool opt-in, and default investigator settings under **Settings -> Plugins -> Hogwatcher**.

## Capabilities, data access, and limitations

- Local process scanning runs on the Paseo daemon host and sends no data to external servers by itself.
- Starting an **Investigator agent** or enabling `hogwatcher_processes` sends process metadata (PIDs, command lines, and working directories) to the selected model provider. Command lines can contain sensitive flags or tokens; add sensitive utilities to **Hide completely**.
- Investigator prompts instruct the agent to inspect read-only without stopping processes. Hard enforcement depends on the session mode you pick (such as `plan` or `read-only`) in **Settings -> Plugins -> Hogwatcher**.
- Stop verifies PID and process start time before signaling. Bulk actions exclude the plugin itself, the Paseo host tree, unrecognized sessions, and working-directory-only matches. On Windows, ending a process terminates it unconditionally.
- Memory figures report resident set size (RSS / working set), which can overcount shared pages across sibling worker processes compared to OS activity monitors.
