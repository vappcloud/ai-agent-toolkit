#!/usr/bin/env node

import { spawn } from "node:child_process";

const SERVER = { name: "vappcloud-vappctl", version: "0.1.0" };
const VAPPCTL = process.env.VAPPCTL_BIN || "vappctl";
const TIMEOUT_MS = boundedInteger(process.env.VAPPCLOUD_MCP_TIMEOUT_MS, 30_000, 100, 120_000);
const OUTPUT_LIMIT = boundedInteger(process.env.VAPPCLOUD_MCP_OUTPUT_LIMIT, 1_048_576, 1024, 8_388_608);

const tools = [
  define("cli_version", "Show the installed public vappctl CLI version.", {}, ["--version"], { raw: true }),
  define("version", "Show controller and public protocol versions.", {}, ["version"]),
  define("device_status", "Show connectivity, registration, and device state.", {}, ["status"]),
  define("device_profile", "Show desktop or server controller capabilities.", {}, ["profile"]),
  define("device_diagnostics", "Run public connectivity diagnostics.", {}, ["diag"]),
  define("apps_list", "List applications and their observed runtime state.", {}, ["apps"]),
  define("vmm_list", "List local virtual machines.", {}, ["vmm", "ls"]),
  define("marketplace_list", "List applications available from the cloud marketplace.", {}, ["marketplace", "list"]),
  define(
    "marketplace_inspect",
    "Inspect one cloud marketplace application.",
    { app_id: { type: "integer", minimum: 1, description: "Marketplace application ID" } },
    ({ app_id }) => ["marketplace", "inspect", String(app_id)],
  ),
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
  };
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
  }
}

async function runVappctl(argv, raw) {
  const args = raw ? argv : ["--output", "json", ...argv];
  return new Promise((resolve, reject) => {
    const child = spawn(VAPPCTL, args, {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (callback) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback();
    };
    const terminate = (message) => {
      child.kill("SIGTERM");
      const force = setTimeout(() => child.kill("SIGKILL"), 1000);
      force.unref();
      finish(() => reject(new Error(message)));
    };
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

async function callTool(name, input) {
  const definition = tools.find((candidate) => candidate.name === name);
  if (!definition) throw new Error(`unknown tool: ${name}`);
  validateInput(definition, input ?? {});
  const argv = typeof definition.argv === "function" ? definition.argv(input) : definition.argv;
  const result = await runVappctl(argv, definition.raw);
  return {
    content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    structuredContent: { result },
    isError: false,
  };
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
      tools: tools.map(({ argv, raw, ...definition }) => definition),
    } });
    return;
  }
  if (message.method === "tools/call") {
    try {
      write({ jsonrpc: "2.0", id: message.id, result: await callTool(message.params?.name, message.params?.arguments) });
    } catch (error) {
      write({ jsonrpc: "2.0", id: message.id, result: {
        content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        isError: true,
      } });
    }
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
    void handle(message).catch((error) => errorResponse(message.id ?? null, -32603, error.message));
  }
});
