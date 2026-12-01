import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fixFor, knownLocations, locateVappctl, report, vappctlCandidates } from "../scripts/vappctl.mjs";

const posix = process.platform !== "win32";
const onDisk = (paths) => (path) => paths.includes(path);

test("install locations match the shipped packages per OS", () => {
  assert.deepEqual(knownLocations("darwin", "/Users/u"), [
    "/Applications/vapp-agent.app/Contents/MacOS/vappctl",
    "/Users/u/Applications/vapp-agent.app/Contents/MacOS/vappctl",
  ]);
  assert.deepEqual(knownLocations("linux", "/home/u"), ["/usr/bin/vappctl", "/usr/local/bin/vappctl"]);
  assert.deepEqual(knownLocations("win32", "C:\\Users\\u"), []);
});

test("VAPPCTL wins, then PATH, then install locations", () => {
  const order = vappctlCandidates({ VAPPCTL: "/opt/x/vappctl", PATH: "/a:/b" }, "darwin", "/Users/u").map((c) => `${c.source}:${c.path}`);
  assert.deepEqual(order, [
    "VAPPCTL:/opt/x/vappctl",
    "PATH:/a/vappctl",
    "PATH:/b/vappctl",
    "install-location:/Applications/vapp-agent.app/Contents/MacOS/vappctl",
    "install-location:/Users/u/Applications/vapp-agent.app/Contents/MacOS/vappctl",
  ]);
});

test("a PATH vappctl is preferred over the app bundle and needs no fix", () => {
  const found = locateVappctl({ PATH: "/usr/local/bin" }, {
    platform: "darwin", home: "/Users/u",
    executable: onDisk(["/usr/local/bin/vappctl", "/Applications/vapp-agent.app/Contents/MacOS/vappctl"]),
  });
  assert.deepEqual(found, { path: "/usr/local/bin/vappctl", source: "PATH", on_path: true });
  assert.equal(fixFor(found, "darwin"), null);
});

test("the macOS bundle is found off PATH and the fix explains how to link it", () => {
  const result = report({ PATH: "/usr/bin:/bin" }, {
    platform: "darwin", home: "/Users/u", executable: onDisk(["/Applications/vapp-agent.app/Contents/MacOS/vappctl"]),
  });
  assert.equal(result.found, true);
  assert.equal(result.path, "/Applications/vapp-agent.app/Contents/MacOS/vappctl");
  assert.equal(result.on_path, false);
  assert.match(result.fix, /ln -sf \/Applications\/vapp-agent\.app\/Contents\/MacOS\/vappctl ~\/\.local\/bin\/vappctl/u);
  assert.doesNotMatch(result.fix, /sudo/u);
});

test("a Linux install outside the process PATH is found with a PATH fix", () => {
  const result = report({ PATH: "/bin" }, { platform: "linux", home: "/home/u", executable: onDisk(["/usr/local/bin/vappctl"]) });
  assert.equal(result.path, "/usr/local/bin/vappctl");
  assert.match(result.fix, /add \/usr\/local\/bin to PATH/u);
});

test("a missing CLI reports a per-OS remedy instead of failing silently", () => {
  for (const [platform, pattern] of [["darwin", /vapp-agent\.app/u], ["linux", /\/usr\/local\/bin\/vappctl/u], ["win32", /does not ship vappctl/u]]) {
    const result = report({ PATH: "" }, { platform, home: "/h", executable: () => false });
    assert.equal(result.found, false, platform);
    assert.equal(result.path, null);
    assert.match(result.fix, pattern, platform);
  }
});

test("Windows looks for vappctl.exe on PATH", () => {
  const found = locateVappctl({ PATH: "C:\\tools;C:\\bin" }, { platform: "win32", home: "C:\\Users\\u", executable: (p) => p.endsWith("vappctl.exe") && p.startsWith("C:\\bin") });
  assert.equal(found.source, "PATH");
  assert.match(found.path, /vappctl\.exe$/u);
});

test("the script prints JSON and exits 1 with a fix when nothing is installed", { skip: !posix }, () => {
  const out = spawnSync(process.execPath, ["scripts/vappctl.mjs"], { encoding: "utf8", env: { PATH: "", HOME: "/nonexistent" } });
  const result = JSON.parse(out.stdout);
  if (result.source === "install-location") return; // A real desktop install on this machine.
  assert.equal(out.status, 1);
  assert.equal(result.found, false);
  assert.equal(typeof result.fix, "string");
});

test("the script finds an executable on PATH, ignores non-executables, and never runs it", { skip: !posix }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vappctl-locate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const plain = join(dir, "plain");
  const bin = join(dir, "bin");
  mkdirSync(plain);
  mkdirSync(bin);
  writeFileSync(join(plain, "vappctl"), "not executable");
  const marker = join(dir, "ran");
  writeFileSync(join(bin, "vappctl"), `#!/bin/sh\ntouch "${marker}"\n`);
  chmodSync(join(bin, "vappctl"), 0o755);
  const out = spawnSync(process.execPath, ["scripts/vappctl.mjs"], { encoding: "utf8", env: { PATH: `${plain}:${bin}`, HOME: dir } });
  assert.equal(out.status, 0);
  const result = JSON.parse(out.stdout);
  assert.deepEqual(result, { found: true, path: join(bin, "vappctl"), source: "PATH", on_path: true, fix: null });
  assert.equal(spawnSync("test", ["-e", marker]).status, 1);
});
