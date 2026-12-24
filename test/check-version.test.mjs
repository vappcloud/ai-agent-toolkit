import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { isNewer, manifestVersions, needsNewVersion } from "../scripts/check-version.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

test("only changes outside test/ and .github/ need a new version", () => {
  assert.equal(needsNewVersion(["test/a.test.mjs", ".github/workflows/verify.yml"]), false);
  for (const file of ["skills/vappcloud/SKILL.md", ".mcp.json", "references/x.md", "README.md"]) {
    assert.equal(needsNewVersion([file, "test/a.test.mjs"]), true, file);
  }
});

test("versions are compared as numbers", () => {
  assert.equal(isNewer("0.13.0", "0.12.0"), true);
  assert.equal(isNewer("0.12.10", "0.12.9"), true);
  for (const next of ["0.12.0", "0.11.9"]) assert.equal(isNewer(next, "0.12.0"), false);
});

test("all five manifests have one version", () => {
  assert.equal(manifestVersions(root).length, 5);
  assert.equal(new Set(manifestVersions(root)).size, 1, "all manifests have one version");
});

test("the command compares the branch with its merge base", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "check-version-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: repo, stdio: "pipe" });
  const save = (file, text) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
    git("add", "--all");
    git("commit", "--quiet", "--message", file);
  };
  const setVersion = (version) => save("package.json", JSON.stringify({ version }));
  const check = () => spawnSync(process.execPath, ["scripts/check-version.mjs", "base"], { cwd: repo, encoding: "utf8" });

  git("init", "--quiet");
  cpSync(join(root, "scripts", "check-version.mjs"), join(repo, "scripts", "check-version.mjs"), { recursive: true });
  setVersion("0.12.0");
  git("branch", "base");
  save("test/a.test.mjs", "a");
  assert.equal(check().status, 0, "a test change needs no new version");
  save("skills/a/SKILL.md", "a");
  const refused = check();
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Raise the version: installed plugins update only when it changes\./);
  setVersion("0.12.1");
  assert.equal(check().status, 0);
});
