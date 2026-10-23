import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const serverPath = join(root, "mcp", "server.mjs");
const fakeVappctl = join(root, "test", "fixtures", "fake-vappctl.mjs");
await chmod(fakeVappctl, 0o755);

function session(extraEnv = {}) {
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, VAPPCTL_BIN: fakeVappctl, ...extraEnv },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const pending = [];
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) pending.shift()?.(JSON.parse(line));
  });
  return {
    send(value) {
      return new Promise((resolve) => {
        pending.push(resolve);
        child.stdin.write(`${typeof value === "string" ? value : JSON.stringify(value)}\n`);
      });
    },
    request(id, method, params) { return this.send({ jsonrpc: "2.0", id, method, params }); },
    close() { child.kill(); },
  };
}

test("lists only bounded read tools and executes structured reads", async (t) => {
  const client = session();
  t.after(() => client.close());
  const listed = await client.request(1, "tools/list", {});
  assert(listed.result.tools.every((tool) => tool.annotations.readOnlyHint));
  assert(!listed.result.tools.some((tool) => /install|uninstall|shell/.test(tool.name)));
  const called = await client.request(2, "tools/call", { name: "device_status", arguments: {} });
  assert.deepEqual(called.result.structuredContent.result.argv, ["--output", "json", "status"]);
});

test("validates tool inputs server-side", async (t) => {
  const client = session();
  t.after(() => client.close());
  const missing = await client.request(1, "tools/call", { name: "marketplace_inspect", arguments: {} });
  assert.equal(missing.result.isError, true);
  assert.match(missing.result.content[0].text, /missing required/);
  const wrong = await client.request(2, "tools/call", { name: "marketplace_inspect", arguments: { app_id: "1" } });
  assert.equal(wrong.result.isError, true);
});

test("survives malformed JSON", async (t) => {
  const client = session();
  t.after(() => client.close());
  const parseError = await client.send("{bad json");
  assert.equal(parseError.error.code, -32700);
  const pong = await client.request(2, "ping", {});
  assert.deepEqual(pong.result, {});
});

test("times out a stuck vappctl process", async (t) => {
  const client = session({ FAKE_VAPPCTL_MODE: "hang", VAPPCLOUD_MCP_TIMEOUT_MS: "100" });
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
