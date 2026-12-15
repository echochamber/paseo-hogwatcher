#!/usr/bin/env bash

set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
repo_root=$(git -C "$script_dir" rev-parse --show-toplevel)
release_script_path="$script_dir/$(basename "${BASH_SOURCE[0]}")"

usage() {
  cat <<'EOF'
Usage:
  scripts/release.sh [--dry-run] [--watch]
  scripts/release.sh --bump <patch|minor|major> [--dry-run]
  scripts/release.sh --status

Default (no flags):
  Verifies origin/dev is ahead of origin/main, CI passed on origin/dev HEAD,
  and package.json's version (vX.Y.Z) is not yet tagged, then dispatches
  Prepare Release (bump=none) to open or update the `dev -> main` release PR.
  Merging that PR into `main` (merge commit) triggers Release automatically.

With --bump <patch|minor|major>:
  Dispatches Prepare Release to open a `Bump version to vX.Y.Z` PR into `dev`.
  Merge that PR into `dev`, then re-run `scripts/release.sh`.

With --status:
  Prints main/dev status, commits ahead, package.json version, tag status,
  latest dev CI conclusion, and open release PRs.

With --dry-run:
  Runs all checks and prints what would be dispatched without changing GitHub.

With --watch:
  Watches the dispatched Prepare Release workflow run until completion.

Every mode fetches origin/dev and refuses to run if scripts/release.sh differs
from origin/dev. Set RELEASE_ALLOW_STALE=1 to run local edits on purpose.
EOF
}

die() {
  echo "$*" >&2
  exit 1
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Missing required command: $1"
}

fetch_origin() {
  git -C "$repo_root" fetch "$@" origin dev main --tags && return
  echo "Fetching origin failed; retrying once." >&2
  sleep "${RELEASE_FETCH_RETRY_DELAY_SECONDS:-2}"
  git -C "$repo_root" fetch "$@" origin dev main --tags
}

resolve_github_repo() {
  local url
  url=$(git -C "$repo_root" remote get-url origin)
  url=${url%.git}
  case "$url" in
    git@github.com:*) echo "${url#git@github.com:}" ;;
    https://github.com/*) echo "${url#https://github.com/}" ;;
    ssh://git@github.com/*) echo "${url#ssh://git@github.com/}" ;;
    *) die "Could not parse GitHub owner/repo from origin URL: $url" ;;
  esac
}

require_fresh_release_script() {
  local allow_stale=${RELEASE_ALLOW_STALE:-0}
  local remote_sha local_sha

  [[ $allow_stale == 0 || $allow_stale == 1 ]] || die "RELEASE_ALLOW_STALE must be 0 or 1."
  if ! fetch_origin --quiet; then
    [[ $allow_stale == 1 ]] || die "Unable to fetch origin to verify scripts/release.sh is current."
    echo "Warning: unable to fetch origin; RELEASE_ALLOW_STALE=1 skips freshness check." >&2
    return
  fi

  if ! remote_sha=$(git -C "$repo_root" rev-parse --verify --quiet "origin/dev:scripts/release.sh"); then
    if [[ $allow_stale == 1 ]]; then
      echo "Warning: scripts/release.sh is not on origin/dev yet; proceeding with RELEASE_ALLOW_STALE=1." >&2
      return
    fi
    die "Refusing to run: scripts/release.sh is not on origin/dev yet. Merge it first or set RELEASE_ALLOW_STALE=1."
  fi

  local_sha=$(git -C "$repo_root" hash-object --no-filters "$release_script_path")
  if [[ $local_sha != "$remote_sha" ]]; then
    if [[ $allow_stale == 1 ]]; then
      echo "Warning: RELEASE_ALLOW_STALE=1; running local scripts/release.sh that differs from origin/dev." >&2
      return
    fi
    die "Refusing to run: scripts/release.sh differs from origin/dev. Update your checkout or set RELEASE_ALLOW_STALE=1."
  fi
}

mode="release"
bump="none"
dry_run=0
watch_run=0

while (($# > 0)); do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --status)
      mode="status"
      shift
      ;;
    --bump)
      (($# >= 2)) || die "--bump requires one of: patch, minor, major"
      case "$2" in
        patch|minor|major)
          mode="bump"
          bump="$2"
          ;;
        *) die "Invalid --bump value '$2' (expected patch, minor, or major)." ;;
      esac
      shift 2
      ;;
    --dry-run)
      dry_run=1
      shift
      ;;
    --watch)
      watch_run=1
      shift
      ;;
    *)
      die "Unknown argument: $1 (run with --help for usage)"
      ;;
  esac
done

require_cmd git
require_cmd gh
require_cmd node
require_cmd jq

repo=$(resolve_github_repo)
require_fresh_release_script

dev_sha=$(git -C "$repo_root" rev-parse origin/dev)
main_sha=$(git -C "$repo_root" rev-parse origin/main)
ahead=$(git -C "$repo_root" rev-list --no-merges --count origin/main..origin/dev)
# Ignore merge commits on main (dev -> main release PRs use merge commits, while dev is squash-only).
behind=$(git -C "$repo_root" rev-list --no-merges --count origin/dev..origin/main)
dev_version=$(git -C "$repo_root" show origin/dev:package.json | node -e 'const d = JSON.parse(require("node:fs").readFileSync(0,"utf8")); process.stdout.write(d.version);')
tag="v$dev_version"
tag_exists=0
if git -C "$repo_root" rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
  tag_exists=1
fi

latest_ci=$(gh run list -R "$repo" --workflow ci.yml --branch dev --limit 1 \
  --json headSha,status,conclusion,url -q '.[0] // empty')
ci_sha=""
ci_status="none"
ci_conclusion="none"
ci_url=""
if [[ -n $latest_ci ]]; then
  ci_sha=$(jq -r .headSha <<<"$latest_ci")
  ci_status=$(jq -r .status <<<"$latest_ci")
  ci_conclusion=$(jq -r .conclusion <<<"$latest_ci")
  ci_url=$(jq -r .url <<<"$latest_ci")
fi

if [[ $mode == "status" ]]; then
  echo "Repository:  $repo"
  echo "origin/main: ${main_sha:0:7}"
  echo "origin/dev:  ${dev_sha:0:7} ($ahead ahead, $behind behind main)"
  echo "dev version: $dev_version ($tag: $([[ $tag_exists == 1 ]] && echo "already tagged" || echo "untagged"))"
  if [[ -n $ci_sha ]]; then
    ci_match=$([[ $ci_sha == "$dev_sha" ]] && echo "matches dev HEAD" || echo "for ${ci_sha:0:7}, not dev HEAD")
    echo "Latest dev CI: $ci_status/$ci_conclusion ($ci_match) $ci_url"
  else
    echo "Latest dev CI: none"
  fi
  echo ""
  echo "Open release/bump PRs:"
  open_prs=$(gh pr list -R "$repo" --state open --json number,title,headRefName,baseRefName,url \
    -q '.[] | select(.baseRefName == "main" or (.headRefName | startswith("release/"))) | "  #\(.number) [\(.headRefName) -> \(.baseRefName)] \(.title) \(.url)"')
  if [[ -n $open_prs ]]; then
    echo "$open_prs"
  else
    echo "  (none)"
  fi
  if ((ahead > 0)); then
    echo ""
    echo "Commits on dev not yet on main:"
    git -C "$repo_root" log --no-merges --pretty=format:'  - %s (%h)' origin/main..origin/dev
    echo ""
  fi
  exit 0
fi

((behind == 0)) || die "origin/dev (${dev_sha:0:7}) is behind origin/main (${main_sha:0:7}) by $behind commit(s). Reconcile dev first."

if [[ -z $ci_sha || $ci_sha != "$dev_sha" ]]; then
  die "No completed CI run found for origin/dev HEAD (${dev_sha:0:7}). Wait for green CI before releasing."
fi
if [[ $ci_status != "completed" || $ci_conclusion != "success" ]]; then
  die "Latest CI on origin/dev HEAD (${dev_sha:0:7}) is $ci_status/$ci_conclusion ($ci_url). Wait for green CI before releasing."
fi

if [[ $mode == "release" ]]; then
  ((ahead > 0)) || die "origin/dev is already even with origin/main; nothing to release."
  if [[ $tag_exists == 1 ]]; then
    die "Tag $tag already exists. Run 'scripts/release.sh --bump patch' (or minor/major) first."
  fi
  echo "Ready to open release PR for $tag ($ahead commit(s) on dev ahead of main)."
else
  # shellcheck disable=SC2016
  next_version=$(node -e '
    const [maj, min, pat] = process.argv[1].split(".").map(Number);
    const b = process.argv[2];
    if (b === "major") console.log(`${maj + 1}.0.0`);
    else if (b === "minor") console.log(`${maj}.${min + 1}.0`);
    else console.log(`${maj}.${min}.${pat + 1}`);
  ' "$dev_version" "$bump")
  echo "Ready to open version bump PR into dev: v$dev_version -> v$next_version."
fi

if [[ $dry_run == 1 ]]; then
  echo "[dry-run] Would run: gh workflow run prepare-release.yml -R $repo --ref dev -f bump=$bump"
  exit 0
fi

before_id=$(gh run list -R "$repo" --workflow prepare-release.yml --limit 1 --json databaseId -q '.[0].databaseId // 0')
gh workflow run prepare-release.yml -R "$repo" --ref dev -f "bump=$bump"
echo "Dispatched Prepare Release (bump=$bump) on $repo."

if [[ $watch_run == 1 ]]; then
  run_id=""
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    sleep 2
    candidate=$(gh run list -R "$repo" --workflow prepare-release.yml --limit 1 --json databaseId -q '.[0].databaseId // 0')
    if [[ -n $candidate && $candidate != "$before_id" && $candidate != "0" ]]; then
      run_id="$candidate"
      break
    fi
  done
  if [[ -n $run_id ]]; then
    gh run watch "$run_id" -R "$repo" --exit-status
  else
    echo "Could not locate newly queued run ID; check https://github.com/$repo/actions/workflows/prepare-release.yml"
  fi
else
  echo "Track progress: https://github.com/$repo/actions/workflows/prepare-release.yml"
fi

if [[ $mode == "release" ]]; then
  echo "Once the Release $tag PR (dev -> main) is green, merge it with a merge commit to tag and publish $tag."
else
  echo "Merge the version bump PR into dev, then run 'scripts/release.sh' to open the dev -> main release PR."
fi
