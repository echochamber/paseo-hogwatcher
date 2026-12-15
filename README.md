# Paseo Hogwatcher

A Paseo plugin that tracks RAM, CPU, and uptime per workspace, flags residual or idle processes, and lets you inspect or kill them.

Use this plugin if you run Paseo on macOS or Linux and want to spot runaway dev servers, orphaned processes, or high-RAM workspaces.

- **You want Paseo itself rather than a plugin:** see [paseo.sh](https://paseo.sh).
- **You need Windows process attribution:** see [win32.ts](server/platform/win32.ts) for current status (unsupported).

## Install in Paseo

Requires Paseo `>=0.20.2` on macOS or Linux.

```bash
paseo plugin add git:echochamber/paseo-hogwatcher --ref main   # Install the latest release from GitHub
```

![Hogwatcher Processes modal: residual processes, session jump, and idle alerts](assets/screenshot-annotated-en.png)

![Hogwatcher Processes modal: process groups and inline actions](assets/screenshot-actions-annotated-en.png)

## What Hogwatcher tracks

Open the process monitor with `Cmd+Opt+Shift+P` (`Ctrl+Alt+Shift+P`), the Command Center, or the sidebar footer.

- **Residual processes:** Pins processes from closed or archived sessions at the top with inline Kill and bulk Kill all.
- **Active workspaces and process groups:** Groups processes by repo and workspace, sorts by RAM, CPU, or Time, and drills into multi-process groups.
- **Process details and allowlist:** Shows full command copy, shell inspect command, ports, POSIX state, attribution source, and one-click allowlist rules.
- **Idle detection and Explain:** Flags quiet or hung processes while exempting listeners and live shells; Explain spawns a read-only agent to advise.
- **Sidebar badges and agent tool:** Shows per-workspace RAM, CPU, and residual badges in the sidebar, plus an opt-in `hogwatcher_processes` tool.

![Hogwatcher sidebar badges and footer](assets/screenshot-sidebar-annotated-en.png)

![Hogwatcher Process Details view](assets/screenshot-details-annotated-en.png)

![Hogwatcher Allowlisted processes settings editor](assets/screenshot-settings-allowlist-annotated-en.png)

## Platform support

Process inspection runs in the Paseo daemon using native OS tools.

| OS | Data source | Notes |
| --- | --- | --- |
| macOS | `ps` and `lsof` | Reads env, cwd, TCP ports, and states; skips `launchd` services. |
| Linux | `/proc` | Reads `/proc` directly with no external tools; skips systemd services. |
| Windows | Unsupported | Reports unsupported until session env and cwd attribution are available. |

## Develop locally

Install dependencies, run checks, and reload the plugin from your checkout.

```bash
pnpm install                                     # Install dev dependencies
pnpm run typecheck                               # Run TypeScript typecheck
pnpm test                                        # Run parser and classifier unit tests
paseo plugin install /path/to/paseo-hogwatcher   # Register your local checkout in Paseo
paseo plugin reload hogwatcher                   # Reload client and server bundles after edits
```

## Branching and releases

Changes land on `dev` by squash merge and promote to `main` to cut a release.

<details>
<summary>Release helper commands</summary>

```bash
scripts/release.sh --status       # Check dev vs main, tag state, and CI
scripts/release.sh --bump patch   # Open a version-bump PR into dev
scripts/release.sh --watch        # Open the dev-to-main release PR and watch it
```

</details>

- [Plugin overview](OVERVIEW.md): Paseo plugin registry description.
- [CI workflow](.github/workflows/ci.yml): Typecheck, unit tests, React Native boundary checks, and tarball validation.
- [Changelog](CHANGELOG.md): Release history and per-version changes.
- [Apache-2.0 License](LICENSE): License terms.

<!-- Built by noslop from README.noslop.json. Edit the plan, then run: readme build README.noslop.json -->
