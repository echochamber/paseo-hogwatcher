#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const planPath = resolve(root, "README.noslop.json");
const readmePath = resolve(root, "README.md");
const pkgPath = resolve(root, "package.json");

const errors = [];

if (!existsSync(planPath)) {
  errors.push("Missing README.noslop.json");
}
if (!existsSync(readmePath)) {
  errors.push("Missing README.md");
}
if (errors.length > 0) {
  for (const e of errors) console.error(`::error::${e}`);
  process.exit(1);
}

const plan = JSON.parse(readFileSync(planPath, "utf8"));
const readme = readFileSync(readmePath, "utf8");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
const scripts = new Set(Object.keys(pkg.scripts ?? {}));

// 1. Verify noslop build marker and top-level sync.
const marker = "<!-- Built by noslop from README.noslop.json.";
if (!readme.includes(marker)) {
  errors.push("README.md is missing the noslop build marker; rebuild via `readme build README.noslop.json`.");
}
if (!readme.includes(`# ${plan.name}`)) {
  errors.push(`README.md title does not match README.noslop.json name "${plan.name}".`);
}
if (!readme.includes(plan.what)) {
  errors.push("README.md is out of sync with README.noslop.json `what`; run `readme build README.noslop.json`.");
}
if (!readme.includes(plan.for)) {
  errors.push("README.md is out of sync with README.noslop.json `for`; run `readme build README.noslop.json`.");
}
for (const section of plan.sections ?? []) {
  if (!readme.includes(`## ${section.heading}`)) {
    errors.push(`README.md is missing section heading "## ${section.heading}" from README.noslop.json.`);
  }
  if (!readme.includes(section.lead)) {
    errors.push(`README.md is out of sync with section "${section.id}" lead; run \`readme build README.noslop.json\`.`);
  }
}

// 2. Verify all relative markdown links and images exist on disk.
const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;
for (const match of readme.matchAll(linkRe)) {
  const target = match[1].trim();
  if (target.startsWith("http://") || target.startsWith("https://") || target.startsWith("#")) {
    continue;
  }
  const cleanTarget = target.split("#")[0].split("?")[0];
  if (!existsSync(resolve(root, cleanTarget))) {
    errors.push(`Broken relative link or image in README.md: ${cleanTarget}`);
  }
}

// 3. Verify pnpm scripts mentioned in README.noslop.json command blocks exist in package.json.
for (const section of plan.sections ?? []) {
  for (const block of section.blocks ?? []) {
    if (block.type !== "commands") continue;
    for (const line of block.lines ?? []) {
      const m = /^pnpm\s+(?:run\s+)?([a-zA-Z0-9:_-]+)/.exec(line.run.trim());
      if (m && m[1] !== "install" && m[1] !== "add" && !scripts.has(m[1])) {
        errors.push(`README.noslop.json references missing package.json script: pnpm ${m[1]}`);
      }
    }
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`::error::${e}`);
  process.exit(1);
}

console.log(`README.noslop.json check passed (${(plan.sections ?? []).length} sections verified).`);
