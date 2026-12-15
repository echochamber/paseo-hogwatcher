# Paseo Hogwatcher

A Paseo plugin (`paseo-hogwatcher`) that tracks RAM, CPU, and uptime per Paseo workspace, flags residual or idle processes, and lets users inspect, allowlist, explain, or kill them.

**How to use these instructions:** prefer code truth over docs when they disagree. Run checks locally before opening a PR against `dev`.

## Architecture

```text
Paseo Client (React Native / Web)
  client/process-monitor/  ──► RPC (shared/process-monitor/) ──► Paseo Daemon (Node)
  sidebar badges, footer,                                        server/process-monitor/
  Processes modal, settings                                        snapshot, attribution,
                                                                   idle detection, stop, explain
                                                                     │
                                                                     ▼
                                                                 server/platform/
                                                                   darwin.ts (ps + lsof)
                                                                   linux.ts (/proc)
                                                                   win32.ts (unsupported)
```

- **React Native boundary (CI-enforced):** `client/` runs on both web and native. Never reference `document.`, `window.`, `localStorage`, `navigator.`, `className=`, or `onClick=` anywhere in `client/` except `client/web.ts`.
- **Attribution and safety:** process ownership flows from Paseo session env vars (`env`), parent process trees (`ppid`), and workspace paths (`cwd`). Cwd-only external processes are excluded; OS-managed services (`launchd`, systemd) are skipped; `executeStop` validates `startedAtMs` against PID reuse and signals parents before children.
- **Terminology:** user-facing UI uses **RAM** (not Memory), **Kill** (not Stop), **Allowlist** (not Whitelist), **PPID (parent)**, and **Ports**.

## Commands

```sh
pnpm install                                  # install dev dependencies
pnpm run typecheck                            # tsc --noEmit
pnpm test                                     # parser and classifier unit tests (tsx --test)
node scripts/verify-readme.mjs                # verify README.md matches README.noslop.json
pnpm run screenshots                          # re-render assets/*.png from real client/ components
paseo plugin reload hogwatcher                # reload live client and server bundles in Paseo
```

## Map

| Path | What |
|---|---|
| `index.client.tsx`, `index.server.ts` | Paseo plugin entrypoints |
| `paseo-plugin.json` | Plugin manifest (surfaces, settings, agent tool, min Paseo version) |
| `client/process-monitor/` | Modal (`dialog.tsx`), rows & drill-in (`process-rows.tsx`), details & confirm views (`modals.tsx`), settings (`settings.tsx`), shared UI (`components.tsx`), query hooks (`use-snapshot.ts`) |
| `client/web.ts` | Isolated web-only DOM helpers (clipboard, outside-click dismiss, selection guard) |
| `server/process-monitor/` | Snapshot pipeline, attribution, idle tracker, pattern/port rules, kill handler, Explain agent launcher, MCP tool |
| `server/platform/` | Native OS inspectors (`darwin.ts`, `linux.ts`, `win32.ts`), path/POSIX helpers, parser tests |
| `shared/` | Zod RPC/settings contracts, scope filtering, process-tree unit grouping, formatting |
| `scripts/screenshots/` | Real-component screenshot harness (`esbuild` + `react-native-web` + headless Chrome) |
| `scripts/verify-readme.mjs` | Zero-dependency CI check keeping `README.md` in sync with `README.noslop.json` |
| `scripts/changelog.mjs`, `CHANGELOG.md` | Automated changelog generator (updated in version-bump PRs, extracted for GitHub Release notes, checked in CI) |
| `README.noslop.json`, `README.md` | Structured README source and generated output (edit the JSON, then rebuild) |
| `OVERVIEW.md` | Paseo plugin registry description (must not contain install commands; checked in CI) |

## Rules for every session

- **README edits go through `README.noslop.json`:** never hand-edit `README.md`. Edit `README.noslop.json`, rebuild `README.md`, and verify with `node scripts/verify-readme.mjs`.
- **Screenshots come from real components:** after UI or copy changes in `client/process-monitor/`, run `pnpm run screenshots` and inspect the rendered PNGs in `assets/`. Keep `testID` hooks intact for annotation targeting; do not maintain hand-written HTML mockups.
- **Branching and releases:** open PRs against `dev` (`dev` requires green `CI/Check` and squash merges). Releases (`dev` -> `main`, `scripts/release.sh`, tags) are human-only; stop after merging into `dev` and hand off the release command.
- **Comments and tests:** comments document invariants or non-obvious constraints, not diff history. Tests must fail when the underlying rule breaks; add regressions in `server/platform/parsers.test.ts` or `server/process-monitor/classifier.test.ts`.
- **Writing:** avoid em dashes in prose, comments, commit messages, and UI text.
