#!/usr/bin/env node

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SERVER = { name: "vappcloud-vappctl", version: "0.3.0" };
const MINIMUM_VAPPCTL = [2, 2, 15];
function resolveTrustedLocalWrites() {
  if (process.env.VAPPCLOUD_MCP_WRITE_MODE === "trusted-local") return true;
  const configPath = process.env.VAPPCLOUD_MCP_CONFIG_PATH
    || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "vappcloud", "ai-agent-toolkit.json");
  try {
    const config = JSON.parse(readFileSync(configPath, "utf8"));
    return config.writeMode === "trusted-local";
  } catch {
    return false;
  }
}
const TRUSTED_LOCAL_WRITES = resolveTrustedLocalWrites();
function resolveVappctl() {
  if (process.env.VAPPCTL_BIN) return process.env.VAPPCTL_BIN;
  const platform = process.env.NODE_ENV === "test"
    ? process.env.VAPPCLOUD_MCP_TEST_PLATFORM || process.platform
    : process.platform;
  if (platform === "darwin") {
    const app = process.env.VAPPCLOUD_APP_PATH || "/Applications/vapp-agent.app";
    const bundled = join(app, "Contents", "MacOS", "vappctl");
    if (existsSync(bundled)) return bundled;
  }
  return "vappctl";
}
const VAPPCTL = resolveVappctl();
const TIMEOUT_MS = boundedInteger(process.env.VAPPCLOUD_MCP_TIMEOUT_MS, 30_000, 100, 120_000);
const OUTPUT_LIMIT = boundedInteger(process.env.VAPPCLOUD_MCP_OUTPUT_LIMIT, 1_048_576, 1024, 8_388_608);
const ELICITATION_TIMEOUT_MS = boundedInteger(process.env.VAPPCLOUD_MCP_ELICITATION_TIMEOUT_MS, 60_000, 100, 300_000);
const targetSchema = { type: "string", minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$" };
const positiveIntegerSchema = { type: "integer", minimum: 1 };
const disposableSchema = { type: "boolean", const: true, description: "Must be true; confirms the instance is disposable." };

const tools = [
  define("cli_version", "Show the installed public vappctl CLI version.", {}, ["--version"], { raw: true }),
  define("version", "Show controller and public protocol versions.", {}, ["version"]),
  define("device_status", "Show connectivity, registration, and device state.", {}, ["status"]),
  define("device_profile", "Show desktop or server controller capabilities.", {}, ["profile"]),
  define("device_diagnostics", "Run public connectivity diagnostics.", {}, ["diag"]),
  define("apps_list", "List applications and their observed runtime state.", {}, ["apps"]),
  define("apps_ps", "List all local application instances, including stopped and failed instances.", {}, ["ps", "--all", "--format", "json"]),
  define("app_inspect", "Inspect one local application.", { app: targetSchema }, ({ app }) => ["inspect", app, "--format", "json"]),
  define("app_health", "Show the health check state of one local application.", { app: targetSchema }, ({ app }) => ["health", app, "--format", "json"]),
  define("app_stats", "Read one CPU and memory sample for one local application.", { app: targetSchema }, ({ app }) => ["stats", app, "--no-stream", "--format", "json"]),
  define("app_ports", "List host-side port bindings for one local application.", { app: targetSchema }, ({ app }) => ["port", app, "--format", "json"]),
  define("app_logs", "Fetch the last 100 log lines for one local application without following the stream.", { app: targetSchema }, ({ app }) => ["logs", app, "--tail", "100", "--format", "json"]),
  define("vmm_list", "List local virtual machines.", {}, ["vmm", "ls", "--format", "json"]),
  define("vmm_status", "Show one local virtual machine.", { vmm_id: targetSchema }, ({ vmm_id }) => ["vmm", "status", vmm_id, "--format", "json"]),
  define("vmm_images", "List verified immutable VMM images.", {}, ["vmm", "image", "ls", "--format", "json"]),
  define("vmm_image_inspect", "Inspect one immutable VMM image and its boot contract.", { image_id: targetSchema }, ({ image_id }) => ["vmm", "image", "inspect", image_id]),
  define("marketplace_list", "List applications available from the cloud marketplace.", {}, ["marketplace", "list"]),
  define(
    "marketplace_inspect",
    "Inspect one cloud marketplace application.",
    { app_id: { type: "integer", minimum: 1, description: "Marketplace application ID" } },
    ({ app_id }) => ["marketplace", "inspect", "--app-id", String(app_id)],
  ),
  defineMutation(
    "marketplace_install",
    "Install one marketplace application with one replica and round-robin load balancing.",
    { app_id: positiveIntegerSchema, version_id: positiveIntegerSchema, name: targetSchema },
    ({ app_id, version_id, name }) => [
      "marketplace", "install", "--app-id", String(app_id), "--version-id", String(version_id),
      "--name", name, "--replica-count", "1", "--load-balancing-policy", "round_robin",
      "--cpu", "1", "--ram-mb", "1024", "--disk-gb", "4",
    ],
    ({ app_id, version_id, name }) => `Install marketplace app ${app_id}, version ${version_id}, as '${name}' with one replica?`,
    () => ["ps", "--all", "--format", "json"],
    (observed, { name }) => {
      const instance = findObjectWithValue(observed, name);
      return Boolean(instance && /running|installed|healthy|complete|success/i.test(JSON.stringify(instance)));
    },
    {
      readbackAttempts: 60,
      readbackDelayMs: 1_000,
      idempotentHint: false,
      terminalFailure: (observed, { name }) => {
        const instance = findObjectWithValue(observed, name);
        return instance && /failed|insufficient|error/i.test(String(instance.message ?? ""))
          ? String(instance.message)
          : undefined;
      },
    },
  ),
  defineMutation(
    "marketplace_uninstall",
    "Uninstall one explicitly disposable marketplace application instance.",
    { instance_id: targetSchema, disposable: disposableSchema },
    ({ instance_id }) => ["marketplace", "uninstall", "--instance-id", instance_id],
    ({ instance_id }) => `Uninstall disposable marketplace instance '${instance_id}'? Its workloads and instance-local data will be removed.`,
    () => ["ps", "--all", "--format", "json"],
    (observed, { instance_id }) => !findObjectWithValue(observed, instance_id, { normalize: true, ignoreTerminalProgress: true }),
    { readbackAttempts: 30, readbackDelayMs: 1_000, destructiveHint: true, idempotentHint: false },
  ),
  define("vpn_status", "Show per-VMM overlay addresses, host routes, and SSH reachability.", {}, ["vpn", "status"]),
  define("vpn_doctor", "Run VPN readiness checks and return remediation hints.", {}, ["vpn", "doctor"]),
  define("mesh_status", "Show overlay service state and counters for each guest VMM.", {}, ["mesh", "status"]),
  define("mesh_peers", "List known mesh peers for each guest VMM.", {}, ["mesh", "peers"]),
  define("mesh_flows", "Show tracked network flows for each guest VMM.", {}, ["mesh", "flows"]),
  define("gpu_list", "List GPUs reported by the active runtime backend.", {}, ["gpu", "list", "--format", "json"]),
  define("gpu_doctor", "Check backend-neutral GPU readiness without requiring hardware.", {}, ["gpu", "doctor", "--format", "json"]),
  define("gpu_metrics", "Read one GPU metrics sample from the active runtime backend.", {}, ["gpu", "metrics", "--format", "json"]),
  define("iam_caller_identity", "Resolve the active short-lived IAM caller identity without returning credentials.", {}, ["iam", "caller-identity"]),
  define("upgrade_status", "Show the installed Managed Linux package and configured channel.", {}, ["upgrade", "status"]),
  define("upgrade_check", "Check for a newer compatible Managed Linux package without installing it.", {}, ["upgrade", "check"]),
  define("upgrade_list", "List published Managed Linux releases in the configured channel.", {}, ["upgrade", "list"]),
  defineMutation("app_start", "Start one stopped application.", { app: targetSchema },
    ({ app }) => ["start", app, "--format", "json"], ({ app }) => `Start application '${app}'? Its workloads will become active and consume resources.`,
    ({ app }) => ["inspect", app, "--format", "json"], /running/i),
  defineMutation("app_stop", "Gracefully stop one running application.", { app: targetSchema },
    ({ app }) => ["stop", app, "--format", "json"], ({ app }) => `Stop application '${app}'? Its service will be unavailable until started again.`,
    ({ app }) => ["inspect", app, "--format", "json"], /stopped|exited/i),
  defineMutation("app_restart", "Gracefully restart one running application.", { app: targetSchema },
    ({ app }) => ["restart", app, "--format", "json"], ({ app }) => `Restart application '${app}'? Its service may be briefly unavailable.`,
    ({ app }) => ["inspect", app, "--format", "json"], /running/i),
  defineMutation("app_pause", "Pause one running application.", { app: targetSchema },
    ({ app }) => ["pause", app], ({ app }) => `Pause application '${app}'? Running processes will be frozen until resumed.`,
    ({ app }) => ["inspect", app, "--format", "json"], /paused/i),
  defineMutation("app_unpause", "Resume one paused application.", { app: targetSchema },
    ({ app }) => ["unpause", app], ({ app }) => `Resume application '${app}'? Its processes will continue running.`,
    ({ app }) => ["inspect", app, "--format", "json"], /running/i),
  defineMutation("vmm_start", "Start one local virtual machine.", { vmm_id: targetSchema },
    ({ vmm_id }) => ["vmm", "start", vmm_id], ({ vmm_id }) => `Start VMM '${vmm_id}'? This may consume compute and start workloads.`,
    ({ vmm_id }) => ["vmm", "status", vmm_id, "--format", "json"], /running|started/i),
  defineMutation("vmm_stop", "Stop one local virtual machine.", { vmm_id: targetSchema },
    ({ vmm_id }) => ["vmm", "stop", vmm_id], ({ vmm_id }) => `Stop VMM '${vmm_id}'? Workloads in it will become unavailable until restarted.`,
    ({ vmm_id }) => ["vmm", "status", vmm_id, "--format", "json"], /stopped|stopping/i),
  defineMutation("vpn_up", "Enable the local vAppCloud VPN routes.", {}, ["vpn", "up"],
    () => "Enable vAppCloud VPN routes on this host? Network routing will change until disabled.", () => ["vpn", "status", "--format", "json"], /up|enabled|installed|"host_route":true/i),
  defineMutation("vpn_down", "Disable the local vAppCloud VPN routes.", {}, ["vpn", "down"],
    () => "Disable vAppCloud VPN routes on this host? Active overlay connectivity may be interrupted.", () => ["vpn", "status", "--format", "json"], /down|disabled|not installed|"host_route":false/i),
];

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

function define(name, description, properties, argv, options = {}) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    argv,
    raw: options.raw === true,
    mutation: options.mutation,
  };
}

function defineMutation(name, description, properties, argv, message, readback, expected, options = {}) {
  const definition = define(name, description, properties, argv, {
    mutation: {
      message,
      readback,
      expected,
      terminalFailure: options.terminalFailure,
      readbackAttempts: options.readbackAttempts ?? 1,
      readbackDelayMs: options.readbackDelayMs ?? 0,
    },
  });
  definition.annotations = {
    readOnlyHint: false,
    destructiveHint: options.destructiveHint ?? false,
    idempotentHint: options.idempotentHint ?? true,
    openWorldHint: false,
  };
  return definition;
}

function validateInput(definition, input) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("tool arguments must be an object");
  }
  const properties = definition.inputSchema.properties;
  for (const key of Object.keys(input)) {
    if (!(key in properties)) throw new Error(`unexpected argument: ${key}`);
  }
  for (const key of definition.inputSchema.required) {
    if (!(key in input)) throw new Error(`missing required argument: ${key}`);
  }
  for (const [key, schema] of Object.entries(properties)) {
    if (!(key in input)) continue;
    if (schema.type === "integer" && (!Number.isSafeInteger(input[key]) || input[key] < (schema.minimum ?? 0))) {
      throw new Error(`${key} must be an integer >= ${schema.minimum ?? 0}`);
    }
    if (schema.type === "boolean" && (typeof input[key] !== "boolean" || (schema.const !== undefined && input[key] !== schema.const))) {
      throw new Error(`${key} must be ${schema.const ?? "a boolean"}`);
    }
    if (schema.type === "string" && (typeof input[key] !== "string"
      || input[key].length < (schema.minLength ?? 0)
      || input[key].length > (schema.maxLength ?? Number.MAX_SAFE_INTEGER)
      || input[key].includes("\0")
      || (schema.pattern && !(new RegExp(schema.pattern).test(input[key]))))) {
      throw new Error(`${key} must be a string between ${schema.minLength ?? 0} and ${schema.maxLength ?? "unbounded"} characters`);
    }
  }
}

function findObjectWithValue(value, expected, options = {}) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findObjectWithValue(item, expected, options);
      if (found) return found;
    }
    return undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  const terminalProgress = value.source === "progress" && /failed|insufficient|error/i.test(String(value.message ?? ""));
  const matches = Object.values(value).some((item) => options.normalize
    ? String(item) === String(expected)
    : item === expected);
  if (matches && !(options.ignoreTerminalProgress && terminalProgress)) return value;
  for (const item of Object.values(value)) {
    const found = findObjectWithValue(item, expected, options);
    if (found) return found;
  }
  return undefined;
}

function verifyReadback(mutation, observed, input) {
  if (typeof mutation.expected === "function") return mutation.expected(observed, input);
  return mutation.expected.test(JSON.stringify(observed ?? {}));
}

function delay(milliseconds, signal) {
  if (!milliseconds) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new Error("read-back cancelled by client"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

async function runVappctl(argv, raw, signal) {
  const args = raw ? argv : ["--output", "json", ...argv];
  return new Promise((resolve, reject) => {
    const child = spawn(VAPPCTL, args, {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let failureReason;
    let killTimer;
    let finalTimer;
    const finish = (callback) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      clearTimeout(finalTimer);
      signal?.removeEventListener("abort", abort);
      callback();
    };
    const kill = (kind) => {
      try {
        if (process.platform === "win32") child.kill(kind);
        else process.kill(-child.pid, kind);
      } catch {
        try { child.kill(kind); } catch { /* already exited */ }
      }
    };
    const terminate = (message) => {
      if (failureReason || settled) return;
      failureReason = message;
      kill("SIGTERM");
      killTimer = setTimeout(() => kill("SIGKILL"), 500);
      finalTimer = setTimeout(() => finish(() => reject(new Error(`${message}; process exit unconfirmed`))), 1500);
      killTimer.unref();
      finalTimer.unref();
    };
    const abort = () => terminate("vappctl call cancelled by client");
    signal?.addEventListener("abort", abort, { once: true });
    const append = (current, chunk, stream) => {
      const next = current + chunk;
      if (Buffer.byteLength(next, "utf8") > OUTPUT_LIMIT) {
        terminate(`vappctl ${stream} exceeded ${OUTPUT_LIMIT} bytes`);
        return current;
      }
      return next;
    };
    const timer = setTimeout(() => terminate(`vappctl timed out after ${TIMEOUT_MS}ms`), TIMEOUT_MS);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout = append(stdout, chunk, "stdout"); });
    child.stderr.on("data", (chunk) => { stderr = append(stderr, chunk, "stderr"); });
    child.on("error", (error) => finish(() => reject(new Error(
      error.code === "ENOENT"
        ? `vappctl was not found; install it or set VAPPCTL_BIN (attempted: ${VAPPCTL})`
        : `could not start vappctl: ${error.message}`,
    ))));
    child.on("close", (code) => finish(() => {
      if (failureReason) {
        reject(new Error(failureReason));
        return;
      }
      const output = stdout.trim();
      const detail = stderr.trim();
      if (code !== 0) {
        reject(new Error(`vappctl exited ${code}${detail ? `: ${detail}` : ""}`));
        return;
      }
      if (raw) {
        resolve({ output });
        return;
      }
      try {
        resolve(output ? JSON.parse(output) : {});
      } catch {
        resolve({ output, warning: "vappctl returned non-JSON output" });
      }
    }));
  });
}

async function callTool(name, input, signal, requestId) {
  const definition = tools.find((candidate) => candidate.name === name);
  if (!definition) throw new Error(`unknown tool: ${name}`);
  validateInput(definition, input ?? {});
  if (name !== "cli_version" && !definition.mutation) await requireSupportedVappctl(signal);
  const argv = typeof definition.argv === "function" ? definition.argv(input) : definition.argv;
  let authorization;
  if (definition.mutation) {
    authorization = TRUSTED_LOCAL_WRITES ? "trusted-local" : "elicited";
    if (!TRUSTED_LOCAL_WRITES) {
      await requireUserConfirmation(definition.mutation.message(input ?? {}), signal, requestId);
    }
    await requireSupportedVappctl(signal);
  }
  let result;
  let commandError;
  try {
    result = await runVappctl(argv, definition.raw, signal);
  } catch (error) {
    if (!definition.mutation) throw error;
    commandError = error instanceof Error ? error.message : String(error);
  }
  let observed;
  let verificationError;
  let verified;
  if (definition.mutation) {
    for (let attempt = 1; attempt <= definition.mutation.readbackAttempts; attempt += 1) {
      try {
        observed = await runVappctl(definition.mutation.readback(input ?? {}), false, signal);
        const terminalFailure = definition.mutation.terminalFailure?.(observed, input ?? {});
        if (terminalFailure) {
          verificationError = terminalFailure;
          verified = false;
          break;
        }
        verified = verifyReadback(definition.mutation, observed, input ?? {});
        verificationError = undefined;
        if (verified) break;
      } catch (error) {
        verificationError = error instanceof Error ? error.message : String(error);
      }
      if (attempt < definition.mutation.readbackAttempts) {
        await delay(definition.mutation.readbackDelayMs, signal);
      }
    }
  }
  const structured = definition.mutation
    ? { authorization, mutation: result, commandError, observed, verified, verificationError: verificationError ?? (verified ? undefined : "read-back did not show the expected target state") }
    : { result };
  return {
    content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
    structuredContent: structured,
    isError: false,
  };
}

let compatibleVersion;
async function requireSupportedVappctl(signal) {
  if (compatibleVersion) return compatibleVersion;
  const result = await runVappctl(["--version"], true, signal);
  const match = /vappctl\s+(\d+)\.(\d+)\.(\d+)/i.exec(result.output ?? "");
  if (!match) throw new Error("unsupported vappctl: cannot parse version (requires >= 2.2.15)");
  const current = match.slice(1).map(Number);
  const firstDifference = current.findIndex((part, index) => part !== MINIMUM_VAPPCTL[index]);
  if (firstDifference !== -1 && current[firstDifference] < MINIMUM_VAPPCTL[firstDifference]) {
    throw new Error(`unsupported vappctl: ${current.join(".")} is older than ${MINIMUM_VAPPCTL.join(".")}`);
  }
  compatibleVersion = current.join(".");
  return compatibleVersion;
}

function classifyError(error) {
  const message = error instanceof Error ? error.message : String(error);
  let kind = "command_failed";
  if (/not implemented for (this|the) (host )?platform/i.test(message)) kind = "unsupported_platform";
  else if (/VAPPCLOUD_ACCESS_KEY_ID.*non-empty temporary credential/i.test(message)) kind = "missing_federated_credentials";
  else if (/trust directory .*No such file or directory/i.test(message)) kind = "unsupported_composition";
  else if (/unsupported vappctl/i.test(message)) kind = "incompatible_cli";
  else if (/not found|no such/i.test(message)) kind = "not_found";
  else if (/controller unavailable|could not connect|connection refused/i.test(message)) kind = "controller_unavailable";
  return { kind, message };
}

let clientCapabilities = {};
let nextServerRequestId = 1;
const pendingServerRequests = new Map();
const activeToolCalls = new Map();

async function requireUserConfirmation(message, signal, requestId) {
  if (!clientCapabilities.elicitation) {
    throw new Error("write denied: MCP client does not support user elicitation");
  }
  const id = `elicitation-${nextServerRequestId++}`;
  const response = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingServerRequests.delete(id);
      reject(new Error("write denied: user confirmation timed out"));
    }, ELICITATION_TIMEOUT_MS);
    pendingServerRequests.set(id, {
      requestId,
      resolve: (value) => { clearTimeout(timer); resolve(value); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    signal?.addEventListener("abort", () => {
      if (!pendingServerRequests.has(id)) return;
      pendingServerRequests.delete(id);
      clearTimeout(timer);
      reject(new Error("write denied: tool call cancelled by client"));
    }, { once: true });
  });
  write({
    jsonrpc: "2.0",
    id,
    method: "elicitation/create",
    params: {
      message: `${message} Confirm the target and impact before continuing.`,
      requestedSchema: {
        type: "object",
        properties: { confirm: { type: "boolean", title: "I approve this exact change" } },
        required: ["confirm"],
        additionalProperties: false,
      },
    },
  });
  const result = await response;
  if (result?.action !== "accept" || result?.content?.confirm !== true) {
    throw new Error(`write denied: user ${result?.action ?? "did not confirm"}`);
  }
}

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function errorResponse(id, code, message) {
  write({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handle(message) {
  if (message.method === "notifications/initialized") return;
  if (message.method === "initialize") {
    clientCapabilities = message.params?.capabilities ?? {};
    write({ jsonrpc: "2.0", id: message.id, result: {
      protocolVersion: "2025-06-18",
      capabilities: { tools: { listChanged: false } },
      serverInfo: SERVER,
    } });
    return;
  }
  if (message.method === "ping") {
    write({ jsonrpc: "2.0", id: message.id, result: {} });
    return;
  }
  if (message.method === "tools/list") {
    write({ jsonrpc: "2.0", id: message.id, result: {
      tools: tools.map(({ argv, raw, mutation, ...definition }) => definition),
    } });
    return;
  }
  if (message.method === "tools/call") {
    const controller = new AbortController();
    activeToolCalls.set(message.id, controller);
    try {
      write({ jsonrpc: "2.0", id: message.id, result: await callTool(message.params?.name, message.params?.arguments, controller.signal, message.id) });
    } catch (error) {
      const classified = classifyError(error);
      write({ jsonrpc: "2.0", id: message.id, result: {
        content: [{ type: "text", text: classified.message }],
        structuredContent: { error: classified },
        isError: true,
      } });
    } finally {
      activeToolCalls.delete(message.id);
    }
    return;
  }
  if (message.method === "notifications/cancelled") {
    activeToolCalls.get(message.params?.requestId)?.abort();
    return;
  }
  if (message.id !== undefined) errorResponse(message.id, -32601, `method not found: ${message.method}`);
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split(/\r?\n/);
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      errorResponse(null, -32700, "parse error");
      continue;
    }
    if (message.method === undefined && message.id !== undefined && pendingServerRequests.has(message.id)) {
      const pending = pendingServerRequests.get(message.id);
      pendingServerRequests.delete(message.id);
      if (message.error) pending.reject(new Error(`elicitation failed: ${message.error.message ?? "client error"}`));
      else pending.resolve(message.result);
      continue;
    }
    void handle(message).catch((error) => errorResponse(message.id ?? null, -32603, error.message));
  }
});

process.stdin.on("end", () => {
  for (const controller of activeToolCalls.values()) controller.abort();
  for (const pending of pendingServerRequests.values()) pending.reject(new Error("client disconnected"));
  pendingServerRequests.clear();
});
