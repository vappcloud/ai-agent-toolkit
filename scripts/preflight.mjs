#!/usr/bin/env node

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { existsSync } from "node:fs";
import { stdin, stdout } from "node:process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const macosApp = process.env.VAPPCLOUD_APP_PATH || "/Applications/vapp-agent.app";
function resolveVappctl() {
  if (process.env.VAPPCTL_BIN) return process.env.VAPPCTL_BIN;
  if (process.platform === "darwin") {
    const bundled = join(macosApp, "Contents", "MacOS", "vappctl");
    if (existsSync(bundled)) return bundled;
  }
  return "vappctl";
}
const vappctl = resolveVappctl();
const args = new Set(process.argv.slice(2));
const json = args.has("--json");
const startRuntime = args.has("--start-runtime");
const enableVpn = args.has("--enable-vpn");
const platform = process.env.VAPPCLOUD_PREFLIGHT_TEST_PLATFORM || process.platform;
const checkDevelopmentDownload = args.has("--check-development-download")
  || (platform === "darwin" && process.env.NODE_ENV !== "test");
const developmentChannel = "desktop-stage-development";
const downloadBaseUrl = process.env.VAPPCLOUD_DOWNLOAD_BASE_URL || "https://download.4lock.dev";
const allowedDownloadOrigins = new Set([
  new URL(downloadBaseUrl).origin,
  ...(process.env.NODE_ENV === "test" ? [] : ["https://download.4lock.dev", "https://download.4lock.net"]),
]);
const writeArg = process.argv.find((value) => value.startsWith("--write-check="));
const writeTarget = writeArg?.slice("--write-check=".length);
const results = [];

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

const runtimeStartTimeoutMs = boundedInteger(
  process.env.VAPPCLOUD_RUNTIME_START_TIMEOUT_MS,
  process.env.NODE_ENV === "test" ? 1_000 : 30_000,
  100,
  120_000,
);

function record(name, status, detail) {
  results.push({ name, status, detail });
  if (!json) console.log(`${status.padEnd(5)} ${name}: ${detail}`);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function requireDevelopmentFlags(value, source) {
  const expected = {
    development_signed: true,
    not_notarized: true,
    notarized: false,
    production_certified: false,
    manual_opt_in_required: true,
    automatic_update_eligible: false,
  };
  for (const [name, wanted] of Object.entries(expected)) {
    if (value[name] !== wanted) throw new Error(`${source} has unsafe ${name}=${JSON.stringify(value[name])}`);
  }
}

async function fetchChecked(url, options = {}) {
  const parsed = new URL(url);
  if (!allowedDownloadOrigins.has(parsed.origin)) throw new Error(`untrusted download origin: ${parsed.origin}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(url, { redirect: "follow", signal: controller.signal, ...options });
    if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
    return response;
  } finally {
    clearTimeout(timer);
  }
}

function artifactUrl(manifest, artifact) {
  return new URL(artifact.name, `${manifest.baseUrl.replace(/\/$/, "")}/`).href;
}

async function checkMacosDevelopmentDownload() {
  const latestUrl = new URL("/latest.json", downloadBaseUrl);
  latestUrl.searchParams.set("channel", developmentChannel);
  const latestText = await (await fetchChecked(latestUrl)).text();
  const latest = JSON.parse(latestText);
  if (latest.channel !== developmentChannel || latest.platform !== "macos") {
    throw new Error(`unexpected channel/platform: ${latest.channel}/${latest.platform}`);
  }
  requireDevelopmentFlags(latest, "latest metadata");

  const manifestText = await (await fetchChecked(latest.manifestUrl)).text();
  if (sha256(manifestText) !== latest.manifestSha256) throw new Error("release manifest SHA-256 mismatch");
  const manifest = JSON.parse(manifestText);
  if (manifest.channel !== developmentChannel || manifest.releaseId !== latest.releaseId) {
    throw new Error("latest metadata and release manifest disagree");
  }
  requireDevelopmentFlags(manifest, "release manifest");

  const dmg = manifest.artifacts?.find((entry) => entry.kind === "macos-dmg");
  const certificate = manifest.artifacts?.find((entry) => entry.kind === "development-public-certificate");
  if (!dmg || !certificate || certificate.privateKeyIncluded !== false) {
    throw new Error("release manifest lacks a safe DMG/public-certificate pair");
  }

  const checksumsText = await (await fetchChecked(latest.checksumsUrl)).text();
  if (sha256(checksumsText) !== latest.checksumsSha256) throw new Error("SHA256SUMS digest mismatch");
  for (const artifact of [dmg, certificate]) {
    if (!checksumsText.includes(`${artifact.sha256}  ${artifact.name}`)) {
      throw new Error(`SHA256SUMS omits ${artifact.name}`);
    }
  }
  const dmgProbe = await fetchChecked(artifactUrl(manifest, dmg), { headers: { range: "bytes=0-0" } });
  const contentRange = dmgProbe.headers.get("content-range")?.match(/\/([0-9]+)$/);
  if (dmgProbe.status !== 206 || Number(contentRange?.[1]) !== dmg.bytes
      || (await dmgProbe.arrayBuffer()).byteLength !== 1) {
    throw new Error(`${dmg.name} range/length check failed`);
  }
  const certificateBytes = Buffer.from(await (await fetchChecked(artifactUrl(manifest, certificate))).arrayBuffer());
  if (certificateBytes.length !== certificate.bytes || sha256(certificateBytes) !== certificate.sha256) {
    throw new Error(`${certificate.name} digest/length check failed`);
  }
  const instructions = await (await fetchChecked(latest.installInstructionsUrl)).text();
  if (!instructions.trim()) throw new Error("install instructions are empty");
  return `${latest.releaseId}; development-signed, not notarized, manual opt-in only`;
}

async function command(command, commandArgs, timeout = 30_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let output = "";
    let error = "";
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error(`timed out after ${timeout}ms`)); }, timeout);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { error += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(output.trim());
      else reject(new Error(error.trim() || `exited ${code}`));
    });
  });
}

async function vapp(commandArgs, raw = false) {
  const output = await command(vappctl, raw ? commandArgs : ["--output", "json", ...commandArgs]);
  if (raw) return output;
  try { return JSON.parse(output); } catch { return { output }; }
}

async function launchRuntime() {
  const testStarter = process.env.NODE_ENV === "test" && process.env.VAPPCLOUD_PREFLIGHT_TEST_STARTER;
  if (testStarter) return command(testStarter, []);
  let executable;
  let launchArgs;
  if (process.platform === "darwin") [executable, launchArgs] = ["open", [macosApp]];
  else if (process.platform === "win32") [executable, launchArgs] = ["powershell.exe", ["-NoProfile", "-Command", "Start-Process 'vapp-agent'"]];
  else [executable, launchArgs] = ["vappd", []];
  const child = spawn(executable, launchArgs, { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
}

async function waitForRuntime() {
  const deadline = Date.now() + runtimeStartTimeoutMs;
  let lastError;
  do {
    try {
      return await vapp(["status"]);
    } catch (error) {
      lastError = error;
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, process.env.NODE_ENV === "test" ? 10 : 250));
    }
  } while (Date.now() < deadline);
  throw new Error(`controller did not become ready within ${runtimeStartTimeoutMs}ms: ${lastError?.message ?? "unknown error"}`);
}

function mcpSession(confirm) {
  const child = spawn(process.execPath, [join(root, "mcp", "server.mjs")], {
    env: { ...process.env, VAPPCTL_BIN: vappctl },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const pending = new Map();
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const message = JSON.parse(line);
      if (message.method === "elicitation/create") {
        void confirm(message.params).then((approved) => {
          child.stdin.write(`${JSON.stringify({
            jsonrpc: "2.0", id: message.id,
            result: approved ? { action: "accept", content: { confirm: true } } : { action: "decline" },
          })}\n`);
        });
      } else {
        pending.get(message.id)?.(message);
        pending.delete(message.id);
      }
    }
  });
  let id = 0;
  return {
    request(method, params) {
      id += 1;
      return new Promise((resolve) => {
        pending.set(id, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    },
    close() { child.kill(); },
  };
}

async function askUser(params) {
  if (process.env.NODE_ENV === "test") return process.env.VAPPCLOUD_PREFLIGHT_TEST_CONFIRM === "yes";
  if (!stdin.isTTY || !stdout.isTTY) return false;
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    const answer = await prompt.question(`${params.message}\nType yes to approve: `);
    return answer.trim().toLowerCase() === "yes";
  } finally { prompt.close(); }
}

async function main() {
  if (checkDevelopmentDownload) {
    try {
      const detail = await checkMacosDevelopmentDownload();
      record("macos-development-download", "PASS", detail);
    } catch (error) {
      record("macos-development-download", "FAIL", error.message);
      return finish(1);
    }
  }

  try {
    const version = await vapp(["--version"], true);
    record("vappctl", "PASS", version);
  } catch (error) {
    record("vappctl", "FAIL", error.message);
    return finish(1);
  }

  try {
    await vapp(["status"]);
    record("runtime", "PASS", "Node Controller reachable");
  } catch (error) {
    if (!startRuntime) {
      record("runtime", "FAIL", `${error.message}; rerun with --start-runtime`);
      return finish(1);
    }
    try {
      await launchRuntime();
      record("runtime-start", "PASS", "supported platform launcher invoked; awaiting controller readiness");
      await waitForRuntime();
      record("runtime", "PASS", "Node Controller reachable after start");
    } catch (startError) {
      record("runtime", "FAIL", `start failed: ${startError.message}`);
      return finish(1);
    }
  }

  try {
    await vapp(["auth", "status"]);
    record("api-auth", "PASS", "managed API authentication reachable");
  } catch (error) {
    record("api-auth", "WARN", `managed auth unavailable or Standalone: ${error.message}`);
  }

  try {
    await vapp(["vpn", "status"]);
    record("vpn", "PASS", "VPN status reachable");
  } catch (error) {
    record("vpn", "WARN", error.message);
  }

  const client = mcpSession(askUser);
  try {
    const initialized = await client.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: { elicitation: {} },
      clientInfo: { name: "ai-agent-toolkit-preflight", version: "0.2.8" },
    });
    if (initialized.error) throw new Error(initialized.error.message);
    record("mcp-handshake", "PASS", initialized.result.serverInfo.name);
    const read = await client.request("tools/call", { name: "device_status", arguments: {} });
    if (read.result?.isError) throw new Error(read.result.content[0].text);
    record("mcp-read", "PASS", "device_status completed");

    if (enableVpn) {
      const vpn = await client.request("tools/call", { name: "vpn_up", arguments: {} });
      if (vpn.result?.isError) throw new Error(vpn.result.content[0].text);
      if (!vpn.result?.structuredContent?.verified) throw new Error(vpn.result?.structuredContent?.verificationError ?? "VPN write not verified");
      record("mcp-vpn-write", "PASS", "vpn_up completed with status read-back");
    }
    if (writeTarget) {
      if (!writeTarget.startsWith("app:")) throw new Error("--write-check must be app:<id-or-name>");
      const app = writeTarget.slice(4);
      const pause = await client.request("tools/call", { name: "app_pause", arguments: { app } });
      if (pause.result?.isError) throw new Error(pause.result.content[0].text);
      if (!pause.result?.structuredContent?.verified) throw new Error(pause.result?.structuredContent?.verificationError ?? "pause not verified");
      record("mcp-write", "PASS", `paused ${app} with read-back`);
      const resume = await client.request("tools/call", { name: "app_unpause", arguments: { app } });
      if (resume.result?.isError) throw new Error(`pause succeeded but recovery failed: ${resume.result.content[0].text}`);
      if (!resume.result?.structuredContent?.verified) throw new Error(`pause succeeded but recovery was not verified: ${resume.result?.structuredContent?.verificationError}`);
      record("mcp-write-recovery", "PASS", `resumed ${app} with read-back`);
    }
  } catch (error) {
    record("mcp", "FAIL", error.message);
    client.close();
    return finish(1);
  }
  client.close();
  finish(results.some((result) => result.status === "FAIL") ? 1 : 0);
}

function finish(code) {
  if (json) console.log(JSON.stringify({ verdict: code === 0 ? "PASS" : "FAIL", results }, null, 2));
  process.exitCode = code;
}

await main();
