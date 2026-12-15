# Paseo-Hogwatcher

Paseo plugin that tracks CPU and memory usage by Paseo session and workspace, highlights residual or idle background processes, and lets you inspect or stop them.

![Hogwatcher Session Processes modal](assets/screenshot-en.png)

## What it does

- **Daemon process inspection**:
  - **macOS**: reads processes via `ps` (`lstart`, stats, `eww` env) and `lsof` (cwd, TCP ports, log age, POSIX states), skipping `launchd` services in cwd fallback.
  - **Linux**: reads `/proc` directly with no external binaries, skipping distinct systemd `.service` units in cwd fallback.
  - **Windows**: currently reports unsupported until per-process session environment and working directory attribution are available.
- **Session Processes modal & screen** (`Cmd+Opt+Shift+P` / `Ctrl+Alt+Shift+P`, Command Center, or Sidebar footer):
  - **Scope bar**: filter by **All**, **Project**, **Workspace**, or **Session** with scoped header totals and scope-safe bulk stop.
  - **Residual Processes**: verified archived/closed sessions pinned at the top with per-session **Stop** and a **Stop all** menu (**Residual** immediate, **Idle** confirmed). Unrecognized sessions and cwd-only matches are never bulk-stopped.
  - **Active workspaces & process-tree units**: grouped by project and workspace, sortable by **Memory** or **CPU**, with collapsible supervisor + child units (with listening port indicators and parent-before-child Stop), **Open** to focus an agent tab, and **Process Details** (with full command copy, OS-aware terminal inspect command copy, and one-click **Whitelist Process**).
  - **Idle detection**: flags quiet/hung processes via delta CPU, two-sample hung I/O, `SIGSTOP` (`T`), zombies (`Z`), and log age. Exempts active TCP listeners and parent wrappers, interactive prompt shells, live attached MCP/LSP servers, direct agent roots, and configured patterns (including `port:<n>` rules).
  - **Investigate with agent**: confirmation modal with model picker that starts an agent to advise keep or stop.
- **Sidebar footer & workspace badges**: total memory and residual count in the footer, plus clickable memory/CPU and lingering badges per workspace (visibility updates every 3 minutes to keep sidebar height stable).
- **Opt-in agent tool (`hogwatcher_processes`)**: off by default; exposes read-only, workspace-scoped process lookup to interactive agents.
- **Settings -> Plugins -> Hogwatcher**: idle threshold, newline-separated exempt/hide pattern editors (supporting `port:<n>`), badge memory/CPU thresholds, agent tool toggle, and investigator model/mode/thinking pickers.

## Requirements

- Paseo `>=0.20.2`
- macOS (`ps`, `lsof`) or Linux (`/proc`)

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

- `dev` (default branch): unstable integration branch, squash-only PRs.
- `main`: stable release branch, merge-commit-only PRs from `dev` (or `release/*`).
- **CI** (`.github/workflows/ci.yml`): runs typecheck, unit tests, React Native boundary checks, `OVERVIEW.md` validation, and `npm pack` checks on PRs and pushes.
- **Prepare Release** (`.github/workflows/prepare-release.yml`): manual `workflow_dispatch` helper (or run `scripts/release.sh`) to open a version-bump PR into `dev` or open the `dev -> main` release PR.
- **Release** (`.github/workflows/release.yml`): runs on push to `main`. Creates the `v<version>` tag, GitHub Release, and tarball when `package.json`'s version is untagged (plus optional npm publish when `NPM_TOKEN` is set).

Release helper commands:

```bash
scripts/release.sh --status          # check dev vs main, tag state, and CI
scripts/release.sh --bump patch      # open a version bump PR into dev
scripts/release.sh --watch           # open dev -> main release PR and watch it
```

Install the latest stable release directly from Git:

```bash
paseo plugin add git:echochamber/paseo-hogwatcher --ref main
```

## License

Apache-2.0
