import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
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

test("doctor discovers vappctl bundled inside the installed macOS app", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "vappcloud-bundled-cli-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const app = join(directory, "vapp-agent.app");
  const bundled = join(app, "Contents", "MacOS", "vappctl");
  await mkdir(dirname(bundled), { recursive: true });
  await copyFile(fakeVappctl, bundled);
  await chmod(bundled, 0o755);
  const report = await runDoctor(["--json"], {
    VAPPCTL_BIN: undefined,
    VAPPCLOUD_APP_PATH: app,
  });
  assert.equal(report.verdict, "PASS");
  assert(report.results.some((result) => result.name === "vappctl" && result.status === "PASS"));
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

test("doctor polls until a cold-started controller becomes ready", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "vappcloud-cold-start-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const failuresFile = join(directory, "failures");
  await writeFile(failuresFile, "3");
  const report = await runDoctor(["--json", "--start-runtime"], {
    VAPPCLOUD_PREFLIGHT_TEST_STARTER: starter,
    FAKE_STATUS_FAILURES_FILE: failuresFile,
  });
  assert.equal(report.verdict, "PASS");
  assert(report.results.some((result) => result.name === "runtime-start" && result.status === "PASS"));
  assert(report.results.some((result) => result.name === "runtime" && result.status === "PASS"));
});

test("doctor validates the explicit macOS development download channel without downloading the DMG", async (t) => {
  const certificateBytes = Buffer.alloc(725, 7);
  const certificateSha256 = createHash("sha256").update(certificateBytes).digest("hex");
  const checksums = "d".repeat(64) + "  VappCloud.dmg\n" + certificateSha256 + "  4lock-sign.cer\n";
  let baseUrl;
  const manifest = {
    channel: "desktop-stage-development",
    releaseId: "test-development.1",
    development_signed: true,
    not_notarized: true,
    notarized: false,
    production_certified: false,
    manual_opt_in_required: true,
    automatic_update_eligible: false,
    baseUrl: "",
    artifacts: [
      { kind: "macos-dmg", name: "VappCloud.dmg", bytes: 123, sha256: "d".repeat(64) },
      { kind: "development-public-certificate", name: "4lock-sign.cer", bytes: certificateBytes.length, sha256: certificateSha256, privateKeyIncluded: false },
    ],
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url, baseUrl);
    if (url.pathname === "/latest.json") {
      const manifestText = JSON.stringify({ ...manifest, baseUrl: `${baseUrl}/release` });
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        channel: "desktop-stage-development", releaseId: "test-development.1", platform: "macos",
        development_signed: true, not_notarized: true, notarized: false, production_certified: false,
        manual_opt_in_required: true, automatic_update_eligible: false,
        manifestUrl: `${baseUrl}/release-manifest.json`,
        manifestSha256: createHash("sha256").update(manifestText).digest("hex"),
        checksumsUrl: `${baseUrl}/SHA256SUMS`,
        checksumsSha256: createHash("sha256").update(checksums).digest("hex"),
        installInstructionsUrl: `${baseUrl}/INSTALL.md`,
      }));
    } else if (url.pathname === "/release-manifest.json") {
      response.end(JSON.stringify({ ...manifest, baseUrl: `${baseUrl}/release` }));
    } else if (url.pathname === "/SHA256SUMS") response.end(checksums);
    else if (url.pathname === "/INSTALL.md") response.end("manual opt-in only");
    else if (url.pathname === "/release/VappCloud.dmg") {
      response.statusCode = 206;
      response.setHeader("content-range", "bytes 0-0/123");
      response.end(Buffer.from([0]));
    }
    else if (url.pathname === "/release/4lock-sign.cer") response.end(certificateBytes);
    else { response.statusCode = 404; response.end(); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const report = await runDoctor(["--json", "--check-development-download"], {
    VAPPCLOUD_DOWNLOAD_BASE_URL: baseUrl,
  });
  assert.equal(report.verdict, "PASS");
  assert(report.results.some((result) => result.name === "macos-development-download" && result.status === "PASS"));
});
