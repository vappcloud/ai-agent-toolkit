#!/usr/bin/env node
// Claude Code updates an installed plugin only when its version changes. So
// every change that reaches an installed plugin must raise the version.
//
// Usage: node scripts/check-version.mjs <base-ref>
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function needsNewVersion(files) {
  return files.some((file) => !file.startsWith("test/") && !file.startsWith(".github/"));
}

export function isNewer(next, base) {
  const [a, b] = [next, base].map((version) => version.split(".").map(Number));
  const index = a.findIndex((part, position) => part !== b[position]);
  return index !== -1 && a[index] > b[index];
}

export function manifestVersions(root) {
  const read = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
  return [
    read("package.json").version,
    read("plugin.json").version,
    read(".claude-plugin/plugin.json").version,
    read(".claude-plugin/marketplace.json").plugins[0].version,
    read(".codex-plugin/plugin.json").version,
  ];
}

function main(baseRef) {
  if (!baseRef) throw new Error("usage: node scripts/check-version.mjs <base-ref>");
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  const base = git("merge-base", baseRef, "HEAD").trim();
  const files = git("diff", "--name-only", "-z", base, "HEAD").split("\0").filter(Boolean);
  const before = JSON.parse(git("show", `${base}:package.json`)).version;
  const now = JSON.parse(git("show", "HEAD:package.json")).version;
  if (needsNewVersion(files) && !isNewer(now, before)) {
    console.error(`Raise the version: installed plugins update only when it changes. (${before} -> ${now})`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv[2]);
