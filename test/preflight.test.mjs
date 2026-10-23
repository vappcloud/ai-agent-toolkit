import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const doctor = join(root, "scripts", "preflight.mjs");
const fakeVappctl = join(root, "test", "fixtures", "fake-vappctl.mjs");
const starter = join(root, "test", "fixtures", "fake-runtime-starter.mjs");
await Promise.all([chmod(fakeVappctl, 0o755), chmod(starter, 0o755)]);

function runDoctor(args, env = {}) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [doctor, ...args], {
      cwd: root,
      env: { ...process.env, NODE_ENV: "test", VAPPCTL_BIN: fakeVappctl, ...env },
      timeout: 10_000,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${error.message}\n${stderr}\n${stdout}`));
      else resolve(JSON.parse(stdout));
    });
  });
}

test("doctor completes CLI, runtime, auth, VPN, MCP handshake, and read", async () => {
  const report = await runDoctor(["--json"]);
  assert.equal(report.verdict, "PASS");
  for (const step of ["vappctl", "runtime", "api-auth", "vpn", "mcp-handshake", "mcp-read"]) {
    assert(report.results.some((result) => result.name === step && result.status === "PASS"));
  }
});

test("doctor starts the runtime and performs confirmed write plus recovery", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "vappcloud-preflight-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const readyFile = join(directory, "ready");
  const stateFile = join(directory, "state");
  const report = await runDoctor(["--json", "--start-runtime", "--write-check=app:demo"], {
    VAPPCLOUD_PREFLIGHT_TEST_STARTER: starter,
    VAPPCLOUD_PREFLIGHT_TEST_CONFIRM: "yes",
    FAKE_STATUS_FAIL_UNTIL_FILE: readyFile,
    FAKE_STATE_FILE: stateFile,
  });
  assert.equal(report.verdict, "PASS");
  assert(report.results.some((result) => result.name === "runtime-start" && result.status === "PASS"));
  assert(report.results.some((result) => result.name === "mcp-write" && result.status === "PASS"));
  assert(report.results.some((result) => result.name === "mcp-write-recovery" && result.status === "PASS"));
});
