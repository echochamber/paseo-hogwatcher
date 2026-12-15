# Changelog

All notable changes to Paseo Hogwatcher are documented here.

This file is updated automatically during version-bump PRs (`scripts/changelog.mjs`).

## [v0.1.1] - 2026-12-15

- Match Paseo sidebar layout in screenshot harness and re-capture sidebar screenshots ([#22](https://github.com/echochamber/paseo-hogwatcher/pull/22)) (`c337fe3`)
- Add real-component screenshot harness, update README screenshots, and add AGENTS.md ([#21](https://github.com/echochamber/paseo-hogwatcher/pull/21)) (`45b1a4c`)
- Ignore main release merge commits when checking dev behind main ([#18](https://github.com/echochamber/paseo-hogwatcher/pull/18)) (`fc2e63e`)
- Redesign process monitor UI, update screenshots, and add noslop README CI check ([#16](https://github.com/echochamber/paseo-hogwatcher/pull/16)) (`dbd6f0f`)
- Fix review findings across platform inspectors, snapshot pipeline, settings UI, and CI ([#15](https://github.com/echochamber/paseo-hogwatcher/pull/15)) (`ee8da71`)
- Add copy command and OS-aware inspect buttons to Process Details ([#13](https://github.com/echochamber/paseo-hogwatcher/pull/13)) (`149a84b`)
- Add process-tree units, port rules, and one-click Whitelist Process flow ([#14](https://github.com/echochamber/paseo-hogwatcher/pull/14)) (`55c5f74`)
- Group shared-checkout cwd processes at project level, exempt listener wrappers, and add fast hover tooltip ([#12](https://github.com/echochamber/paseo-hogwatcher/pull/12)) (`638cc7d`)
- Make expanded Process Details command box toggle symmetrically on click ([#11](https://github.com/echochamber/paseo-hogwatcher/pull/11)) (`71c9b79`)

## [v0.1.0] - 2026-12-13

- Fix reopened agents flagged as residual and show full command on expand/hover ([#10](https://github.com/echochamber/paseo-hogwatcher/pull/10)) (`4ab69c0`)
- Add local helper script and reduce redundant CI runs ([#8](https://github.com/echochamber/paseo-hogwatcher/pull/8)) (`7e7bb82`)
- Eliminate false-positive idle flags for shells, MCP servers, and app helpers ([#5](https://github.com/echochamber/paseo-hogwatcher/pull/5)) (`1494940`)
- Cancel superseded CI runs on PR pushes ([#6](https://github.com/echochamber/paseo-hogwatcher/pull/6)) (`bdefae2`)
- Update repository URL and title after repo rename ([#1](https://github.com/echochamber/paseo-hogwatcher/pull/1)) (`ec07d7e`)
- Add project/workspace/session scoping and CPU on workspace badges ([#4](https://github.com/echochamber/paseo-hogwatcher/pull/4)) (`83ee2ff`)
- Tighten OVERVIEW.md and README.md copy and sync with new features ([#7](https://github.com/echochamber/paseo-hogwatcher/pull/7)) (`08206f5`)
- Add GitHub Actions CI and dev -> main release workflows ([#3](https://github.com/echochamber/paseo-hogwatcher/pull/3)) (`63d7fef`)
- Skip OS-managed services in workspace cwd fallback ([#2](https://github.com/echochamber/paseo-hogwatcher/pull/2)) (`6595478`)
- Initial release: Paseo-Hogwatcher plugin (`4316ce3`)

[v0.1.1]: https://github.com/echochamber/paseo-hogwatcher/compare/v0.1.0...v0.1.1
[v0.1.0]: https://github.com/echochamber/paseo-hogwatcher/releases/tag/v0.1.0
