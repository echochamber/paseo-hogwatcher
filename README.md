# Paseo-Hogwatcher (`echochamber-paseo-hogwatcher`)

A Paseo plugin that attributes CPU and memory usage to individual Paseo agent sessions and workspaces, highlights residual processes left running after sessions end, and lets you inspect or stop them.

![Hogwatcher Session Processes modal](assets/screenshot-en.png)

## Features

- **Cross-platform daemon inspection**:
  - **macOS**: `ps` + `lsof` (environment, cwd, listening TCP ports, redirected log age, POSIX states).
  - **Linux**: pure `/proc` reader with no external binary dependencies.
  - **Windows**: single long-lived PowerShell `Win32_Process` helper behind capability flags (process tree, memory, CPU deltas, and unconditional **End**).
- **Session Processes modal & mobile screen** (`Cmd+Opt+Shift+P` / `Ctrl+Alt+Shift+P`, Command Center, or Sidebar footer):
  - **Residual Processes**: positively verified archived/closed sessions pinned at the top with per-session **Stop** and a **Stop all** menu (**Residual** immediate, **Idle** confirmed with target preview). Unrecognized sessions and working-directory-only matches are never bulk-stopped.
  - **Active workspaces**: grouped by project and workspace, nested by agent tab, workspace terminals, and other workspace processes, sortable by **Memory** or **CPU**, with **Open** to focus an agent tab.
  - **Process Details**: click any expanded process row to see its full Paseo hierarchy (`project > workspace > tab`), command, PID, parent PID, memory, CPU, uptime, state, listening ports, last log output age, and attribution.
  - **Idle and stuck signals**: delta CPU across scans, two-sample hung I/O checks, stopped (`T`) / zombie (`Z`) detection, and redirected log age, while exempting active TCP listeners, direct agent roots, and shared daemons (`tmux`, `gpg-agent`, `ssh-agent`, `watchman`, `adb` by default).
  - **Investigate with agent**: two-step confirmation with model picker (defaulting to your plugin settings) that starts an agent with process context to advise keep vs. stop.
- **Opt-in agent tool (`hogwatcher_processes`)**: off by default; enable in settings to give interactive agents read-only process lookup scoped to their workspace by default.
- **Sidebar footer & clickable workspace badges**: total memory and residual count in the footer, plus clickable `N lingering` / memory badges on workspace rows.
- **Settings -> Plugins -> Hogwatcher**: idle threshold dropdown, newline-separated pattern editors (exempt or hide), opt-in agent tool switch, and live dropdowns for investigator model, mode, and thinking level.

## Requirements

- Paseo `>=0.20.2`
- macOS (`ps`, `lsof`), Linux (`/proc`), or Windows (`pwsh` or `powershell.exe`)

## Local development

```bash
pnpm install
pnpm run typecheck
pnpm test
paseo plugin install /absolute/path/to/paseo-hogwatcher
paseo plugin reload hogwatcher
paseo plugin ls hogwatcher
```

## Branching & releases

- `dev` (default branch): unstable integration branch for ongoing PRs.
- `main`: stable release branch. Only PRs from `dev` (or `release/*`) may merge into `main`.
- **CI** (`.github/workflows/ci.yml`): runs `pnpm run typecheck`, `pnpm test`, React Native client boundary checks, `OVERVIEW.md` registry checks, and `npm pack` verification on every PR and push.
- **Prepare Release** (`.github/workflows/prepare-release.yml`): manual `workflow_dispatch` helper to open a version-bump PR into `dev` (`patch`/`minor`/`major`) or open the `dev -> main` release PR (`bump: none`).
- **Release** (`.github/workflows/release.yml`): runs automatically on push to `main`. When `package.json`'s `version` is not yet tagged, it verifies typecheck/tests, packs the tarball, creates the `v<version>` tag and GitHub Release with generated notes, and optionally publishes to npm if `NPM_TOKEN` is configured.

To install the latest stable release directly from Git:

```bash
paseo plugin add git:echochamber/paseo-hogwatcher --ref main
```

## License

Apache-2.0
