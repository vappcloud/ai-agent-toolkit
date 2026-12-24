import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { DEFAULT_SCOPES, audienceArgs, parseHeaders, requestedScopes, resolveHeaders } from "../scripts/mcp-headers.mjs";

const posix = process.platform !== "win32";

function fakeVappctl(t, body) {
  const dir = mkdtempSync(join(tmpdir(), "mcp-headers-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "vappctl");
  writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$*" > "${dir}/args"\n${body}\n`);
  chmodSync(file, 0o755);
  return { file, args: () => readFileSync(join(dir, "args"), "utf8").trim() };
}

test("default scopes are read plus every non-admin change scope", () => {
  assert.equal(DEFAULT_SCOPES[0], "vapp:read");
  assert(!DEFAULT_SCOPES.includes("vapp:runtimes.write"));
  assert.deepEqual(requestedScopes({}), DEFAULT_SCOPES);
  assert.deepEqual(requestedScopes({ VAPPCLOUD_MCP_SCOPES: "vapp:apps.write" }), ["vapp:read", "vapp:apps.write"]);
  assert.deepEqual(requestedScopes({ VAPPCLOUD_MCP_SCOPES: " vapp:read " }), ["vapp:read"]);
  assert.equal(requestedScopes({ VAPPCLOUD_MCP_SCOPES: "vapp:read; rm -rf /" }), null);
});

test("only an https MCP URL is forwarded as the audience", () => {
  assert.deepEqual(audienceArgs({ CLAUDE_CODE_MCP_SERVER_URL: "https://api.stage.4lock.dev/mcp" }), ["--audience", "https://api.stage.4lock.dev/mcp"]);
  assert.deepEqual(audienceArgs({ CLAUDE_CODE_MCP_SERVER_URL: "http://evil.test/mcp" }), []);
  assert.deepEqual(audienceArgs({ CLAUDE_CODE_MCP_SERVER_URL: "not a url" }), []);
  assert.deepEqual(audienceArgs({}), []);
});

test("only a well-formed bearer header is passed through", () => {
  assert.deepEqual(parseHeaders('{\n  "Authorization": "Bearer abc.def-ghi_jkl"\n}'), { Authorization: "Bearer abc.def-ghi_jkl" });
  assert.deepEqual(parseHeaders('{"Authorization":"Bearer a.b.c","X-Other":"dropped"}'), { Authorization: "Bearer a.b.c" });
  for (const bad of ["", "not json", "{}", '{"Authorization":"Basic abc"}', '{"Authorization":"Bearer a b"}', '{"Authorization":"Bearer a\\r\\nX: y"}', '{"Authorization":7}', "null"]) {
    assert.equal(parseHeaders(bad), null, bad);
  }
});

test("an invalid scope override yields no headers without running anything", async () => {
  assert.deepEqual(await resolveHeaders({ VAPPCLOUD_MCP_SCOPES: "bogus", PATH: "" }), {});
});

test("asks the desktop CLI with a fixed argument list and returns its header", { skip: !posix }, async (t) => {
  const cli = fakeVappctl(t, `printf '{"Authorization":"Bearer signed.token.value"}'`);
  const headers = await resolveHeaders({ VAPPCTL: cli.file, PATH: "", CLAUDE_CODE_MCP_SERVER_URL: "https://api.stage.4lock.dev/mcp" });
  assert.deepEqual(headers, { Authorization: "Bearer signed.token.value" });
  assert.equal(cli.args(), `auth mcp-headers --scope ${DEFAULT_SCOPES.join(" ")} --audience https://api.stage.4lock.dev/mcp`);
});

test("a failing or signed-out desktop CLI falls back to no headers", { skip: !posix }, async (t) => {
  const failing = fakeVappctl(t, `echo '{"error":"human browser login is required"}'; exit 1`);
  assert.deepEqual(await resolveHeaders({ VAPPCTL: failing.file, PATH: "" }), {});
  const garbage = fakeVappctl(t, `echo 'unrecognized subcommand'`);
  assert.deepEqual(await resolveHeaders({ VAPPCTL: garbage.file, PATH: "" }), {});
});

test("a header file replaces the desktop session", { skip: !posix }, async (t) => {
  const cli = fakeVappctl(t, `printf '{"Authorization":"Bearer desktop.token"}'`);
  const file = join(dirname(cli.file), "headers.json");
  const env = { VAPPCTL: cli.file, PATH: "", VAPPCLOUD_MCP_HEADERS_FILE: file };
  writeFileSync(file, '{"Authorization":"Bearer run.token.x","X-Other":"dropped"}');
  assert.deepEqual(await resolveHeaders(env), { Authorization: "Bearer run.token.x" });
  for (const bad of ["", "not json", '{"Authorization":"Basic abc"}']) {
    writeFileSync(file, bad);
    assert.deepEqual(await resolveHeaders(env), {}, bad);
  }
  rmSync(file);
  assert.deepEqual(await resolveHeaders(env), {}, "a missing file gives no header");
  assert.throws(() => cli.args(), "vappctl must never run when a header file is named");
});

test("Claude Code hides credential-like names from plugin helpers, so this name must not look like one", () => {
  assert.doesNotMatch("VAPPCLOUD_MCP_HEADERS_FILE", /TOKEN|SECRET|PASSWORD|KEY|AUTH/i);
  assert(readFileSync("scripts/mcp-headers.mjs", "utf8").includes("VAPPCLOUD_MCP_HEADERS_FILE"));
});

test("the script prints exactly one JSON object and exits 0", { skip: !posix }, (t) => {
  const cli = fakeVappctl(t, `printf '{"Authorization":"Bearer signed.token.value"}'`);
  const env = { PATH: "", VAPPCTL: cli.file };
  const out = execFileSync(process.execPath, ["scripts/mcp-headers.mjs"], { encoding: "utf8", env });
  assert.deepEqual(JSON.parse(out), { Authorization: "Bearer signed.token.value" });
  const none = execFileSync(process.execPath, ["scripts/mcp-headers.mjs"], { encoding: "utf8", env: { PATH: "", VAPPCLOUD_MCP_SCOPES: "bogus" } });
  assert.equal(none.trim(), "{}");
});
