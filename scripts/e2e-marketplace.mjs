#!/usr/bin/env node

import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const appId = positiveInteger(process.env.VAPPCLOUD_E2E_APP_ID, 1);
const versionId = positiveInteger(process.env.VAPPCLOUD_E2E_VERSION_ID, 4);
const name = process.env.VAPPCLOUD_E2E_NAME || "agent-toolkit-e2e-v030";
if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(name)) throw new Error("invalid VAPPCLOUD_E2E_NAME");

function positiveInteger(value, fallback) {
  if (value === undefined) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error("marketplace IDs must be positive integers");
  return parsed;
}

const child = spawn(process.execPath, [join(root, "mcp", "server.mjs")], {
  cwd: root,
  env: process.env,
  stdio: ["pipe", "pipe", "inherit"],
});
const pending = new Map();
let nextId = 1;
let buffer = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split(/\r?\n/);
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    const callback = pending.get(message.id);
    if (callback) {
      pending.delete(message.id);
      callback(message);
    }
  }
});

function request(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, 180_000);
    pending.set(id, (message) => {
      clearTimeout(timer);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
}

async function call(tool, arguments_ = {}) {
  const response = await request("tools/call", { name: tool, arguments: arguments_ });
  if (response.isError) throw new Error(`${tool}: ${response.content?.[0]?.text || "failed"}`);
  return response.structuredContent;
}

function findObjectWithValue(value, expected) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findObjectWithValue(item, expected);
      if (found) return found;
    }
    return undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  if (Object.values(value).includes(expected)) return value;
  for (const item of Object.values(value)) {
    const found = findObjectWithValue(item, expected);
    if (found) return found;
  }
  return undefined;
}

async function waitForHealth(target) {
  let lastError;
  for (let attempt = 1; attempt <= 60; attempt += 1) {
    try {
      const health = await call("app_health", { app: target });
      if (/healthy|running|pass/i.test(JSON.stringify(health))) return health;
      lastError = new Error(`health not ready: ${JSON.stringify(health)}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw lastError || new Error("application health did not become ready");
}

let installed = false;
let instanceId;
const evidence = {};
try {
  await request("initialize", { capabilities: {} });
  evidence.device = await call("device_status");
  evidence.vpn = await call("vpn_up");
  const before = await call("apps_ps");
  if (findObjectWithValue(before, name)) throw new Error(`application '${name}' already exists; choose VAPPCLOUD_E2E_NAME`);

  evidence.install = await call("marketplace_install", { app_id: appId, version_id: versionId, name });
  const installedObject = findObjectWithValue(evidence.install.observed, name);
  instanceId = evidence.install.mutation?.instance_id
    || installedObject?.instance_id || installedObject?.app_id || installedObject?.id;
  installed = Boolean(instanceId);
  if (evidence.install.verified !== true) throw new Error(`marketplace installation was not verified: ${JSON.stringify(evidence.install)}`);
  if (!instanceId) throw new Error(`installed instance '${name}' has no instance identifier`);

  evidence.health = await waitForHealth(name);
  evidence.inspect = await call("app_inspect", { app: name });
  evidence.ports = await call("app_ports", { app: name });
  evidence.stats = await call("app_stats", { app: name });
  evidence.logs = await call("app_logs", { app: name });
  evidence.stop = await call("app_stop", { app: name });
  evidence.start = await call("app_start", { app: name });
  evidence.restart = await call("app_restart", { app: name });
  evidence.pause = await call("app_pause", { app: name });
  evidence.unpause = await call("app_unpause", { app: name });
  evidence.uninstall = await call("marketplace_uninstall", { instance_id: String(instanceId), disposable: true });
  installed = evidence.uninstall.verified !== true;
  if (installed) throw new Error(`marketplace uninstall was not verified: ${JSON.stringify(evidence.uninstall)}`);
  console.log(JSON.stringify({ verdict: "PASS", appId, versionId, name, instanceId, evidence }, null, 2));
} catch (error) {
  if (installed && instanceId) {
    try {
      evidence.recovery = await call("marketplace_uninstall", { instance_id: String(instanceId), disposable: true });
    } catch (recoveryError) {
      evidence.recoveryError = recoveryError.message;
    }
  }
  console.error(JSON.stringify({ verdict: "FAIL", appId, versionId, name, instanceId, error: error.message, evidence }, null, 2));
  process.exitCode = 1;
} finally {
  child.kill();
}
