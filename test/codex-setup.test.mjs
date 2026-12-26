import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { discover, inspectStatus } from "../scripts/accept-codex.mjs";

const status = (overrides = {}) => ({ data: [{
  name: "vappcloud-api", authStatus: "oAuth", toolsError: null,
  tools: { whoami: { name: "whoami" }, list_devices: { name: "list_devices" } },
  resources: [], resourceTemplates: [], ...overrides,
}] });

test("installed skills without authentication cannot pass setup", () => {
  assert.throws(() => inspectStatus(status({ authStatus: "notLoggedIn", tools: {} })), /Sign-in required.*setup:codex/);
  assert.throws(() => inspectStatus(status({ toolsError: "OAuth authorization required" })), /Sign-in required/);
  assert.throws(() => inspectStatus(status({ runtimeStatus: "authenticationRequired" })), /Sign-in required/);
});

test("distinguishes missing registration, transport failure and incomplete catalogs", () => {
  assert.throws(() => inspectStatus({ data: [] }), /not registered/);
  assert.throws(() => inspectStatus(status({ toolsError: "secret-bearing upstream error" })), /tool discovery failed/);
  assert.throws(() => inspectStatus(status({ tools: {} })), /has not passed/);
  assert.throws(() => inspectStatus(status({ tools: { whoami: { name: "whoami" } } })), /has not passed/);
});

test("successful discovery reports only acceptance metadata", () => {
  const result = inspectStatus(status({ serverInfo: { version: "1.2.3" }, serverCapabilities: { prompts: {} } }));
  assert.equal(result.authenticated_catalog, "passed");
  assert.equal(result.version, "1.2.3");
  assert.equal(result.tools, 2);
  assert.equal(result.prompts_advertised, true);
  assert.equal(inspectStatus(status()).version, null);
});

function fakeHost(reply) {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.killed = false;
  child.kill = () => { child.killed = true; };
  const requests = [];
  child.stdin.on("data", (data) => {
    const message = JSON.parse(data.toString());
    requests.push(message);
    if (message.id) queueMicrotask(() => reply(child, message));
  });
  return { child, requests, launch: () => child };
}

test("uses native host discovery, never a platform HTTP or write tool", async () => {
  const host = fakeHost((child, message) => child.stdout.write(`${JSON.stringify({
    id: message.id, result: message.method === "initialize" ? {} : status(),
  })}\n`));
  assert.equal((await discover({ launch: host.launch })).authenticated_catalog, "passed");
  assert.deepEqual(host.requests.map((request) => request.method), ["initialize", "initialized", "mcpServerStatus/list"]);
  assert.equal(host.requests[2].params.serverName, "vappcloud-api");
  assert.equal(host.child.killed, true);
});

test("host errors and timeouts fail acceptance and clean up the process", async () => {
  const rejected = fakeHost((child, message) => child.stdout.write(`${JSON.stringify({ id: message.id, error: { message: "private" } })}\n`));
  await assert.rejects(discover({ launch: rejected.launch }), /Codex rejected MCP discovery/);
  assert.equal(rejected.child.killed, true);
  const timeout = fakeHost(() => {});
  await assert.rejects(discover({ launch: timeout.launch, timeoutMs: 10 }), /timed out/);
  assert.equal(timeout.child.killed, true);
  const exited = fakeHost((child) => child.emit("exit", 1));
  await assert.rejects(discover({ launch: exited.launch }), /exited before/);
  const missing = fakeHost((child) => child.emit("error", new Error("ENOENT")));
  await assert.rejects(discover({ launch: missing.launch }), /Install the Codex CLI/);
});


test("upgrade discovery checks both status tools, actions and rollout constraints", () => {
  const properties = {
    action: { enum: ["device_apply_update", "device_retry_update", "vmm_update_release"] },
    expected_release: {}, expected_image_id: {}, affected_pool_ids: {},
  };
  const catalog = status();
  const tools = catalog.data[0].tools;
  tools.platform_action = { name: "platform_action", inputSchema: { properties } };
  const inspect = () => inspectStatus(catalog, { requireUpgrades: true });
  assert.throws(inspect, /get_device_update.*get_vmm_upgrade/);
  for (const name of ["get_device_update", "get_vmm_upgrade"]) tools[name] = { name };
  assert.equal(inspect().authenticated_catalog, "passed");
  delete properties.affected_pool_ids;
  properties.action.enum.pop();
  assert.throws(inspect, /vmm_update_release.*affected_pool_ids/);
});

test("networking acceptance requires the live direct setup actions", () => {
  assert.throws(() => inspectStatus(status(), { requireNetworking: true }), /Networking setup actions not advertised/);
  const networking = status({ tools: {
    whoami: { name: "whoami" }, list_devices: { name: "list_devices" },
    platform_action: { name: "platform_action", inputSchema: {
      properties: { action: { enum: ["cidr_pool_create", "cidr_pool_set_default", "rendezvous_create"] } },
    } },
  } });
  assert.equal(inspectStatus(networking, { requireNetworking: true }).authenticated_catalog, "passed");
  for (const field of ["mesh_cidr", "meshCidr"]) {
    networking.data[0].tools.platform_action.inputSchema.properties[field] = { type: "string" };
    assert.throws(() => inspectStatus(networking, { requireNetworking: true }), /manual mesh CIDR/);
    delete networking.data[0].tools.platform_action.inputSchema.properties[field];
    assert.equal(inspectStatus(networking, { requireNetworking: true }).authenticated_catalog, "passed");
  }
  networking.data[0].tools.platform_action.inputSchema.properties.action.enum.pop();
  assert.throws(() => inspectStatus(networking, { requireNetworking: true }), /rendezvous_create/);
});


test("direct acceptance rejects legacy-only catalogs and plan/confirmation inputs", () => {
  assert.throws(() => inspectStatus(status(), { requireDirectActions: true }), /Direct action tools not advertised/);
  const names = ["install_app", "app_action", "set_app_inputs", "manage_volume", "platform_action", "vmm_image_action", "deploy_custom_app", "connect_apps"];
  const tools = Object.fromEntries(names.map((name) => [name, { name, inputSchema: { properties: { account_id: {} } } }]));
  const direct = status({ tools: { whoami: { name: "whoami" }, list_devices: { name: "list_devices" }, ...tools } });
  assert.equal(inspectStatus(direct, { requireDirectActions: true }).authenticated_catalog, "passed");
  for (const field of ["plan", "plan_token", "confirm", "confirmation"]) {
    tools.platform_action.inputSchema.properties[field] = {};
    assert.throws(() => inspectStatus(direct, { requireDirectActions: true }), /without a plan or confirmation/);
    delete tools.platform_action.inputSchema.properties[field];
  }
});


test("direct-only acceptance refuses an advertised plan/apply protocol", () => {
  const names = ["install_app", "app_action", "set_app_inputs", "manage_volume", "platform_action", "vmm_image_action", "deploy_custom_app", "connect_apps"];
  const tools = Object.fromEntries(names.map((name) => [name, { name, inputSchema: { properties: { account_id: {} } } }]));
  for (const name of ["plan_install", "plan_platform_action", "apply_plan"]) {
    const result = status({ tools: { whoami: { name: "whoami" }, list_devices: { name: "list_devices" }, ...tools, [name]: { name } } });
    assert.throws(() => inspectStatus(result, { requireDirectActions: true }), /Removed plan\/apply tools are still advertised/);
  }
});


test("Custom Apps acceptance requires discovery reads and both direct actions", () => {
  assert.throws(() => inspectStatus(status(), { requireCustomApps: true }), /Custom Apps tools not advertised/);
  const names = ["list_github_connections", "list_github_repositories", "list_app_runtimes", "deploy_custom_app", "list_canvas_connections", "connect_apps"];
  const tools = Object.fromEntries(names.map((name) => [name, { name, inputSchema: { properties: { account_id: {} } } }]));
  const custom = status({ tools: { whoami: { name: "whoami" }, list_devices: { name: "list_devices" }, ...tools } });
  assert.equal(inspectStatus(custom, { requireCustomApps: true }).authenticated_catalog, "passed");
  for (const name of names) {
    const saved = custom.data[0].tools[name];
    delete custom.data[0].tools[name];
    assert.throws(() => inspectStatus(custom, { requireCustomApps: true }), /Custom Apps tools not advertised/);
    custom.data[0].tools[name] = saved;
  }
  for (const name of ["deploy_custom_app", "connect_apps"]) {
    tools[name].inputSchema.properties.confirm = {};
    assert.throws(() => inspectStatus(custom, { requireCustomApps: true }), /without a plan or confirmation/);
    delete tools[name].inputSchema.properties.confirm;
  }
});

test("native discovery forwards the Custom Apps acceptance requirement", async () => {
  const host = fakeHost((child, message) => child.stdout.write(`${JSON.stringify({
    id: message.id, result: message.method === "initialize" ? {} : status(),
  })}\n`));
  await assert.rejects(discover({ launch: host.launch, requireCustomApps: true }), /Custom Apps tools not advertised/);
  assert.equal(host.child.killed, true);
});
