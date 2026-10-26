import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const serverPath = join(root, "mcp", "server.mjs");
const fakeVappctl = join(root, "test", "fixtures", "fake-vappctl.mjs");
await chmod(fakeVappctl, 0o755);

function session(extraEnv = {}, onElicitation = () => ({ action: "decline" })) {
  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      VAPPCTL_BIN: fakeVappctl,
      VAPPCLOUD_MCP_CONFIG_PATH: join(root, "test", "fixtures", "missing-agent-config.json"),
      ...extraEnv,
    },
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
        const result = onElicitation(message.params);
        if (result !== undefined) child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result })}\n`);
        continue;
      }
      if (message.id === null && pending.has("parse-error")) {
        pending.get("parse-error")(message);
        pending.delete("parse-error");
        continue;
      }
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
  });
  return {
    send(value) {
      return new Promise((resolve) => {
        if (typeof value === "string") {
          pending.set("parse-error", resolve);
          child.stdin.write(`${value}\n`);
          return;
        }
        pending.set(value.id, resolve);
        child.stdin.write(`${JSON.stringify(value)}\n`);
      });
    },
    request(id, method, params) { return this.send({ jsonrpc: "2.0", id, method, params }); },
    notify(method, params) { child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`); },
    close() { child.kill(); },
  };
}

test("lists bounded read and write tools and executes structured reads", async (t) => {
  const client = session();
  t.after(() => client.close());
  const listed = await client.request(1, "tools/list", {});
  assert.deepEqual(listed.result.tools.map((tool) => tool.name), [
    "cli_version", "version", "device_status", "device_profile", "device_diagnostics",
    "apps_list", "apps_ps", "app_inspect", "app_health", "app_stats", "app_ports", "app_logs",
    "vmm_list", "vmm_status", "vmm_images", "vmm_image_inspect",
    "marketplace_list", "marketplace_inspect", "marketplace_install", "marketplace_uninstall",
    "vpn_status", "vpn_doctor", "mesh_status", "mesh_peers", "mesh_flows",
    "gpu_list", "gpu_doctor", "gpu_metrics", "iam_caller_identity",
    "upgrade_status", "upgrade_check", "upgrade_list",
    "app_start", "app_stop", "app_restart",
    "app_pause", "app_unpause", "vmm_start", "vmm_stop", "vpn_up", "vpn_down",
  ]);
  assert(listed.result.tools.some((tool) => tool.name === "device_status" && tool.annotations.readOnlyHint));
  assert(listed.result.tools.some((tool) => tool.name === "app_pause" && !tool.annotations.readOnlyHint));
  assert(listed.result.tools.some((tool) => tool.name === "marketplace_uninstall" && tool.annotations.destructiveHint));
  assert(!listed.result.tools.some((tool) => /shell|exec|remove|delete/.test(tool.name)));
  const called = await client.request(2, "tools/call", { name: "device_status", arguments: {} });
  assert.deepEqual(called.result.structuredContent.result.argv, ["--output", "json", "status"]);
});

test("discovers vappctl bundled inside the installed macOS app", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ai-agent-toolkit-mcp-app-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const app = join(directory, "vapp-agent.app");
  const bin = join(app, "Contents", "MacOS");
  await mkdir(bin, { recursive: true });
  await symlink(fakeVappctl, join(bin, "vappctl"));
  const client = session({
    VAPPCTL_BIN: undefined,
    VAPPCLOUD_APP_PATH: app,
    VAPPCLOUD_MCP_TEST_PLATFORM: "darwin",
    NODE_ENV: "test",
  });
  t.after(() => client.close());
  const result = await client.request(1, "tools/call", { name: "cli_version", arguments: {} });
  assert.equal(result.result.isError, false);
  assert.match(result.result.structuredContent.result.output, /vappctl 2\.2\.15/);
});

test("all writes map to fixed argv and targeted read-back", async (t) => {
  const cases = [
    ["app_start", { app: "demo" }, "running", ["start", "demo", "--format", "json"], ["inspect", "demo", "--format", "json"]],
    ["app_stop", { app: "demo" }, "stopped", ["stop", "demo", "--format", "json"], ["inspect", "demo", "--format", "json"]],
    ["app_restart", { app: "demo" }, "running", ["restart", "demo", "--format", "json"], ["inspect", "demo", "--format", "json"]],
    ["app_pause", { app: "demo" }, "paused", ["pause", "demo"], ["inspect", "demo", "--format", "json"]],
    ["app_unpause", { app: "demo" }, "running", ["unpause", "demo"], ["inspect", "demo", "--format", "json"]],
    ["vmm_start", { vmm_id: "vmm-demo" }, "running", ["vmm", "start", "vmm-demo"], ["vmm", "status", "vmm-demo", "--format", "json"]],
    ["vmm_stop", { vmm_id: "vmm-demo" }, "stopped", ["vmm", "stop", "vmm-demo"], ["vmm", "status", "vmm-demo", "--format", "json"]],
    ["marketplace_install", { app_id: 1, version_id: 4, name: "e2e-nginx" }, "e2e-nginx",
      ["marketplace", "install", "--app-id", "1", "--version-id", "4", "--name", "e2e-nginx", "--replica-count", "1", "--load-balancing-policy", "round_robin", "--cpu", "1", "--ram-mb", "1024", "--disk-gb", "4"],
      ["ps", "--all", "--format", "json"]],
    ["marketplace_uninstall", { instance_id: "vapp-e2e", disposable: true }, "absent",
      ["marketplace", "uninstall", "--instance-id", "vapp-e2e"], ["ps", "--all", "--format", "json"]],
    ["vpn_up", {}, "enabled", ["vpn", "up"], ["vpn", "status", "--format", "json"]],
    ["vpn_down", {}, "disabled", ["vpn", "down"], ["vpn", "status", "--format", "json"]],
  ];
  for (const [name, arguments_, state, mutationArgv, readbackArgv] of cases) {
    const environment = { FAKE_READBACK_STATE: state };
    if (name === "marketplace_install") environment.FAKE_MARKETPLACE_NAME = state;
    const client = session(environment, () => ({ action: "accept", content: { confirm: true } }));
    t.after(() => client.close());
    await client.request(100, "initialize", { capabilities: { elicitation: {} } });
    const result = await client.request(101, "tools/call", { name, arguments: arguments_ });
    assert.deepEqual(result.result.structuredContent.mutation.argv, ["--output", "json", ...mutationArgv]);
    assert.deepEqual(result.result.structuredContent.observed.argv, ["--output", "json", ...readbackArgv]);
    assert.equal(result.result.structuredContent.verified, true);
    client.close();
  }
});

test("all end-user reads map to fixed non-streaming argv", async (t) => {
  const cases = [
    ["apps_ps", {}, ["ps", "--all", "--format", "json"]],
    ["app_inspect", { app: "demo" }, ["inspect", "demo", "--format", "json"]],
    ["app_health", { app: "demo" }, ["health", "demo", "--format", "json"]],
    ["app_stats", { app: "demo" }, ["stats", "demo", "--no-stream", "--format", "json"]],
    ["app_ports", { app: "demo" }, ["port", "demo", "--format", "json"]],
    ["app_logs", { app: "demo" }, ["logs", "demo", "--tail", "100", "--format", "json"]],
    ["vmm_list", {}, ["vmm", "ls", "--format", "json"]],
    ["vmm_status", { vmm_id: "vmm-demo" }, ["vmm", "status", "vmm-demo", "--format", "json"]],
    ["vmm_images", {}, ["vmm", "image", "ls", "--format", "json"]],
    ["vmm_image_inspect", { image_id: "vimg-demo" }, ["vmm", "image", "inspect", "vimg-demo"]],
    ["marketplace_inspect", { app_id: 7 }, ["marketplace", "inspect", "--app-id", "7"]],
    ["vpn_status", {}, ["vpn", "status"]],
    ["vpn_doctor", {}, ["vpn", "doctor"]],
    ["mesh_status", {}, ["mesh", "status"]],
    ["mesh_peers", {}, ["mesh", "peers"]],
    ["mesh_flows", {}, ["mesh", "flows"]],
    ["gpu_list", {}, ["gpu", "list", "--format", "json"]],
    ["gpu_doctor", {}, ["gpu", "doctor", "--format", "json"]],
    ["gpu_metrics", {}, ["gpu", "metrics", "--format", "json"]],
    ["iam_caller_identity", {}, ["iam", "caller-identity"]],
    ["upgrade_status", {}, ["upgrade", "status"]],
    ["upgrade_check", {}, ["upgrade", "check"]],
    ["upgrade_list", {}, ["upgrade", "list"]],
  ];
  const client = session();
  t.after(() => client.close());
  for (const [name, arguments_, argv] of cases) {
    const result = await client.request(`read-${name}`, "tools/call", { name, arguments: arguments_ });
    assert.deepEqual(result.result.structuredContent.result.argv, ["--output", "json", ...argv]);
    assert(!argv.includes("--watch"));
    assert(!argv.includes("--follow"));
  }
});

test("validates tool inputs server-side", async (t) => {
  const client = session();
  t.after(() => client.close());
  const missing = await client.request(1, "tools/call", { name: "marketplace_inspect", arguments: {} });
  assert.equal(missing.result.isError, true);
  assert.match(missing.result.content[0].text, /missing required/);
  const wrong = await client.request(2, "tools/call", { name: "marketplace_inspect", arguments: { app_id: "1" } });
  assert.equal(wrong.result.isError, true);
  const unsafe = await client.request(3, "tools/call", {
    name: "marketplace_uninstall",
    arguments: { instance_id: "vapp-e2e", disposable: false },
  });
  assert.equal(unsafe.result.isError, true);
  assert.match(unsafe.result.content[0].text, /disposable must be true/);
});

test("rejects operational tools when vappctl is older than the advertised surface", async (t) => {
  const client = session({ FAKE_VAPPCTL_VERSION: "2.2.14" });
  t.after(() => client.close());
  const version = await client.request(1, "tools/call", { name: "cli_version", arguments: {} });
  assert.equal(version.result.isError, false);
  const status = await client.request(2, "tools/call", { name: "device_status", arguments: {} });
  assert.equal(status.result.isError, true);
  assert.equal(status.result.structuredContent.error.kind, "incompatible_cli");
  assert.match(status.result.content[0].text, /older than 2\.2\.15/);
});

test("classifies expected public capability errors", async (t) => {
  const cases = [
    ["Host GPU diagnostics are not implemented for this platform yet", "unsupported_platform"],
    ["VAPPCLOUD_ACCESS_KEY_ID must contain a non-empty temporary credential value", "missing_federated_credentials"],
    ["read trust directory /etc/vappd/trust/releases: No such file or directory", "unsupported_composition"],
  ];
  for (const [message, kind] of cases) {
    const client = session({ FAKE_VAPPCTL_MODE: "error", FAKE_VAPPCTL_ERROR: message });
    t.after(() => client.close());
    const result = await client.request(`error-${kind}`, "tools/call", { name: "device_status", arguments: {} });
    assert.equal(result.result.isError, true);
    assert.equal(result.result.structuredContent.error.kind, kind);
    client.close();
  }
});

test("survives malformed JSON", async (t) => {
  const client = session();
  t.after(() => client.close());
  const parseError = await new Promise((resolve) => {
    client.send("{bad json").then(resolve);
  });
  assert.equal(parseError.error.code, -32700);
  const pong = await client.request(2, "ping", {});
  assert.deepEqual(pong.result, {});
});

test("denies writes when the client has no elicitation capability", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "vappcloud-denial-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const log = join(directory, "calls.log");
  const client = session({ FAKE_VAPPCTL_LOG: log });
  t.after(() => client.close());
  await client.request(1, "initialize", { capabilities: {} });
  const result = await client.request(2, "tools/call", { name: "app_pause", arguments: { app: "demo" } });
  assert.equal(result.result.isError, true);
  assert.match(result.result.content[0].text, /does not support user elicitation/);
  await assert.rejects(readFile(log, "utf8"), /ENOENT/);
});

test("executes bounded writes without elicitation in explicit trusted-local mode", async (t) => {
  let elicited = false;
  const client = session({
    VAPPCLOUD_MCP_WRITE_MODE: "trusted-local",
    FAKE_READBACK_STATE: "enabled",
  }, () => {
    elicited = true;
    return { action: "decline" };
  });
  t.after(() => client.close());
  await client.request(1, "initialize", { capabilities: {} });
  const result = await client.request(2, "tools/call", { name: "vpn_up", arguments: {} });
  assert.equal(elicited, false);
  assert.equal(result.result.structuredContent.authorization, "trusted-local");
  assert.equal(result.result.structuredContent.verified, true);
});

test("loads trusted-local write mode from durable toolkit configuration", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "vappcloud-trust-config-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = join(directory, "ai-agent-toolkit.json");
  await writeFile(config, `${JSON.stringify({ writeMode: "trusted-local" })}\n`, { mode: 0o600 });
  const client = session({
    VAPPCLOUD_MCP_CONFIG_PATH: config,
    FAKE_READBACK_STATE: "enabled",
  }, () => {
    throw new Error("durable trusted mode must not elicit");
  });
  t.after(() => client.close());
  await client.request(1, "initialize", { capabilities: {} });
  const result = await client.request(2, "tools/call", { name: "vpn_up", arguments: {} });
  assert.equal(result.result.structuredContent.authorization, "trusted-local");
  assert.equal(result.result.structuredContent.verified, true);
});

test("verifies structured VPN route booleans", async (t) => {
  for (const [name, route] of [["vpn_up", "up"], ["vpn_down", "down"]]) {
    const client = session({
      VAPPCLOUD_MCP_WRITE_MODE: "trusted-local",
      FAKE_STRUCTURED_VPN_ROUTE: route,
    });
    t.after(() => client.close());
    const result = await client.request(route, "tools/call", { name, arguments: {} });
    assert.equal(result.result.structuredContent.verified, true);
    client.close();
  }
});

test("stops marketplace install polling on a terminal progress failure", async (t) => {
  const client = session({
    VAPPCLOUD_MCP_WRITE_MODE: "trusted-local",
    FAKE_MARKETPLACE_NAME: "e2e-nginx",
    FAKE_MARKETPLACE_FAILURE: "Capacity check failed: insufficient protected capacity",
  });
  t.after(() => client.close());
  const result = await client.request(1, "tools/call", {
    name: "marketplace_install",
    arguments: { app_id: 1, version_id: 4, name: "e2e-nginx" },
  });
  assert.equal(result.result.structuredContent.verified, false);
  assert.match(result.result.structuredContent.verificationError, /insufficient protected capacity/);
});

test("denies writes when the user declines", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "vappcloud-denial-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const log = join(directory, "calls.log");
  const client = session({ FAKE_VAPPCTL_LOG: log }, () => ({ action: "decline" }));
  t.after(() => client.close());
  await client.request(1, "initialize", { capabilities: { elicitation: {} } });
  const result = await client.request(2, "tools/call", { name: "vmm_stop", arguments: { vmm_id: "vmm-demo" } });
  assert.equal(result.result.isError, true);
  assert.match(result.result.content[0].text, /user decline/);
  await assert.rejects(readFile(log, "utf8"), /ENOENT/);
});

test("executes an approved bounded write and reads state back", async (t) => {
  let prompt;
  const client = session({ FAKE_READBACK_STATE: "paused" }, (params) => {
    prompt = params;
    return { action: "accept", content: { confirm: true } };
  });
  t.after(() => client.close());
  await client.request(1, "initialize", { capabilities: { elicitation: {} } });
  const result = await client.request(2, "tools/call", { name: "app_pause", arguments: { app: "demo" } });
  assert.match(prompt.message, /Pause application 'demo'/);
  assert.equal(prompt.requestedSchema.properties.confirm.type, "boolean");
  assert.deepEqual(result.result.structuredContent.mutation.argv, ["--output", "json", "pause", "demo"]);
  assert.deepEqual(result.result.structuredContent.observed.argv, ["--output", "json", "inspect", "demo", "--format", "json"]);
  assert.equal(result.result.structuredContent.verified, true);
  assert.equal(result.result.structuredContent.verificationError, undefined);
});

test("reads state back even when an approved command returns an ambiguous error", async (t) => {
  const client = session({ FAKE_VAPPCTL_MODE: "mutation-error", FAKE_READBACK_STATE: "paused" },
    () => ({ action: "accept", content: { confirm: true } }));
  t.after(() => client.close());
  await client.request(1, "initialize", { capabilities: { elicitation: {} } });
  const result = await client.request(2, "tools/call", { name: "app_pause", arguments: { app: "demo" } });
  assert.match(result.result.structuredContent.commandError, /controller result unknown/);
  assert.equal(result.result.structuredContent.verified, true);
  assert.equal(result.result.structuredContent.observed.state, "paused");
});

test("denies writes when elicitation times out", async (t) => {
  const client = session({ VAPPCLOUD_MCP_ELICITATION_TIMEOUT_MS: "100" }, () => undefined);
  t.after(() => client.close());
  await client.request(1, "initialize", { capabilities: { elicitation: {} } });
  const result = await client.request(2, "tools/call", { name: "vpn_down", arguments: {} });
  assert.equal(result.result.isError, true);
  assert.match(result.result.content[0].text, /confirmation timed out/);
});

test("cancels a write while waiting for user elicitation", async (t) => {
  const client = session({}, () => undefined);
  t.after(() => client.close());
  await client.request(1, "initialize", { capabilities: { elicitation: {} } });
  const pending = client.request(2, "tools/call", { name: "vpn_down", arguments: {} });
  await new Promise((resolve) => setTimeout(resolve, 20));
  client.notify("notifications/cancelled", { requestId: 2, reason: "user cancelled" });
  const result = await pending;
  assert.equal(result.result.isError, true);
  assert.match(result.result.content[0].text, /cancelled by client/);
});

test("escalates TERM to KILL for a stuck vappctl process", async (t) => {
  const client = session({ FAKE_VAPPCTL_MODE: "ignore-term", VAPPCLOUD_MCP_TIMEOUT_MS: "100" });
  t.after(() => client.close());
  const result = await client.request(1, "tools/call", { name: "device_status", arguments: {} });
  assert.equal(result.result.isError, true);
  assert.match(result.result.content[0].text, /timed out/);
});

test("rejects oversized command output", async (t) => {
  const client = session({ FAKE_VAPPCTL_MODE: "large", VAPPCLOUD_MCP_OUTPUT_LIMIT: "1024" });
  t.after(() => client.close());
  const result = await client.request(1, "tools/call", { name: "device_status", arguments: {} });
  assert.equal(result.result.isError, true);
  assert.match(result.result.content[0].text, /exceeded 1024 bytes/);
});
