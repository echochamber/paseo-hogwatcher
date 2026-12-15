#!/usr/bin/env node
/**
 * Generate, update, extract, or verify CHANGELOG.md from Git history and semver tags.
 *
 * Usage:
 *   node scripts/changelog.mjs                    # Rebuild CHANGELOG.md from all v* tags
 *   node scripts/changelog.mjs --next 0.1.2       # Insert/update [v0.1.2] from latest tag..HEAD
 *   node scripts/changelog.mjs --extract 0.1.1    # Print markdown body for [v0.1.1]
 *   node scripts/changelog.mjs --check [0.1.1]    # Fail if [v<version>] is missing/empty
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const CHANGELOG_PATH = resolve(ROOT, "CHANGELOG.md");
const PKG_PATH = resolve(ROOT, "package.json");
const HEADER = [
  "# Changelog",
  "",
  "All notable changes to Paseo Hogwatcher are documented here.",
  "",
  "This file is updated automatically during version-bump PRs (`scripts/changelog.mjs`).",
  "",
].join("\n");

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function resolveRepoUrl() {
  const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
  const raw = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url ?? "";
  const match = raw.match(/github\.com[:/]([^/]+\/[^/.]+)/);
  if (match) return `https://github.com/${match[1]}`;
  return "https://github.com/echochamber/paseo-hogwatcher";
}

function parseSemver(tag) {
  const m = tag.match(/^v(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareTagsDesc(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pb[i] - pa[i];
  }
  return 0;
}

function listSemverTags() {
  const out = git(["tag", "-l", "v*"]);
  if (!out) return [];
  return out
    .split("\n")
    .map((s) => s.trim())
    .filter((t) => parseSemver(t) !== null)
    .sort(compareTagsDesc);
}

function tagDate(tag) {
  return git(["log", "-1", "--format=%cs", tag]);
}

function listCommits(range) {
  const args = ["log", "--no-merges", "--format=%h%x09%s"];
  if (range) args.push(range);
  const out = git(args);
  if (!out) return [];
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [hash, ...rest] = line.split("\t");
      return { hash, subject: rest.join("\t").trim() };
    })
    .filter((c) => !/^Bump version to v\d+\.\d+\.\d+/i.test(c.subject));
}

function formatCommitLine(commit, repoUrl) {
  const linked = commit.subject.replace(/\(#(\d+)\)/g, `([#$1](${repoUrl}/pull/$1))`);
  return `- ${linked} (\`${commit.hash}\`)`;
}

function renderSection(tag, date, commits, repoUrl) {
  const lines = [`## [${tag}] - ${date}`, ""];
  if (commits.length === 0) {
    lines.push("- Maintenance release.");
  } else {
    for (const c of commits) {
      lines.push(formatCommitLine(c, repoUrl));
    }
  }
  return lines.join("\n");
}

function buildCompareLinks(tagsDesc, repoUrl) {
  const links = [];
  for (let i = 0; i < tagsDesc.length; i++) {
    const curr = tagsDesc[i];
    const prev = tagsDesc[i + 1];
    if (prev) {
      links.push(`[${curr}]: ${repoUrl}/compare/${prev}...${curr}`);
    } else {
      links.push(`[${curr}]: ${repoUrl}/releases/tag/${curr}`);
    }
  }
  return links.join("\n");
}

function parseExistingSections(content) {
  const sections = [];
  // Split off reference links block at bottom first
  const refIdx = content.search(/^\[v\d+\.\d+\.\d+\]: /m);
  const bodyPart = refIdx === -1 ? content : content.slice(0, refIdx).trimEnd();
  const matches = [...bodyPart.matchAll(/^## \[([^\]]+)\]/gm)];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index;
    const end = i + 1 < matches.length ? matches[i + 1].index : bodyPart.length;
    const tag = matches[i][1];
    const text = bodyPart.slice(start, end).trim();
    sections.push({ tag, text });
  }
  return sections;
}

function writeChangelogFromSections(sections, repoUrl) {
  const sortedTags = sections.map((s) => s.tag);
  const body = sections.map((s) => s.text).join("\n\n");
  const links = buildCompareLinks(sortedTags, repoUrl);
  const full = `${HEADER}\n${body}\n\n${links}\n`;
  writeFileSync(CHANGELOG_PATH, full, "utf8");
}

function rebuildAll(repoUrl) {
  const tags = listSemverTags();
  const sections = [];
  for (let i = 0; i < tags.length; i++) {
    const curr = tags[i];
    const prev = tags[i + 1];
    const range = prev ? `${prev}..${curr}` : curr;
    const commits = listCommits(range);
    sections.push({
      tag: curr,
      text: renderSection(curr, tagDate(curr), commits, repoUrl),
    });
  }
  writeChangelogFromSections(sections, repoUrl);
  console.log(`Wrote CHANGELOG.md (${sections.length} releases).`);
}

function updateNext(nextVersion, dateStr, repoUrl) {
  const cleanVer = nextVersion.replace(/^v/, "");
  const nextTag = `v${cleanVer}`;
  const today = dateStr || new Date().toISOString().slice(0, 10);
  const tags = listSemverTags();
  const latestTag = tags[0] ?? null;
  const range = latestTag ? `${latestTag}..HEAD` : "HEAD";
  const commits = listCommits(range);
  const newSection = {
    tag: nextTag,
    text: renderSection(nextTag, today, commits, repoUrl),
  };

  let sections = [];
  if (existsSync(CHANGELOG_PATH)) {
    sections = parseExistingSections(readFileSync(CHANGELOG_PATH, "utf8"));
  } else {
    rebuildAll(repoUrl);
    sections = parseExistingSections(readFileSync(CHANGELOG_PATH, "utf8"));
  }

  const filtered = sections.filter((s) => s.tag !== nextTag);
  const merged = [newSection, ...filtered].sort((a, b) => compareTagsDesc(a.tag, b.tag));
  writeChangelogFromSections(merged, repoUrl);
  console.log(`Updated CHANGELOG.md with ${nextTag} (${commits.length} commits).`);
}

function extractVersion(version) {
  if (!existsSync(CHANGELOG_PATH)) {
    process.exit(1);
  }
  const cleanVer = version.replace(/^v/, "");
  const targetTag = `v${cleanVer}`;
  const sections = parseExistingSections(readFileSync(CHANGELOG_PATH, "utf8"));
  const found = sections.find((s) => s.tag === targetTag);
  if (!found) {
    process.exit(1);
  }
  const lines = found.text.split("\n");
  // Drop the `## [vX.Y.Z] - YYYY-MM-DD` heading so GitHub Release notes start with the bullets
  const body = lines.slice(1).join("\n").trim();
  if (!body) {
    process.exit(1);
  }
  process.stdout.write(`${body}\n`);
}

function checkVersion(versionArg) {
  if (!existsSync(CHANGELOG_PATH)) {
    console.error("CHANGELOG.md does not exist.");
    process.exit(1);
  }
  const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
  const targetVer = (versionArg || pkg.version).replace(/^v/, "");
  const targetTag = `v${targetVer}`;
  const sections = parseExistingSections(readFileSync(CHANGELOG_PATH, "utf8"));
  const found = sections.find((s) => s.tag === targetTag);
  if (!found) {
    console.error(`CHANGELOG.md is missing an entry for ${targetTag}.`);
    process.exit(1);
  }
  const body = found.text.split("\n").slice(1).join("\n").trim();
  if (!body) {
    console.error(`CHANGELOG.md entry for ${targetTag} is empty.`);
    process.exit(1);
  }
  console.log(`CHANGELOG.md check passed (${targetTag} present).`);
}

const args = process.argv.slice(2);
const repoUrl = resolveRepoUrl();

if (args[0] === "--next") {
  const version = args[1];
  if (!version) {
    console.error("Usage: node scripts/changelog.mjs --next <version> [--date YYYY-MM-DD]");
    process.exit(1);
  }
  const dateIdx = args.indexOf("--date");
  const dateStr = dateIdx !== -1 ? args[dateIdx + 1] : undefined;
  updateNext(version, dateStr, repoUrl);
} else if (args[0] === "--extract") {
  const version = args[1];
  if (!version) {
    console.error("Usage: node scripts/changelog.mjs --extract <version>");
    process.exit(1);
  }
  extractVersion(version);
} else if (args[0] === "--check") {
  checkVersion(args[1]);
} else {
  rebuildAll(repoUrl);
}
