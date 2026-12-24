#!/usr/bin/env node
// headersHelper for the vappcloud-api MCP server.
//
// Asks the signed-in vAppCloud desktop app for a short-lived MCP Authorization
// header through its bundled `vappctl auth mcp-headers`, so the MCP connects
// without a browser sign-in. The desktop session's own tokens never leave the
// app; this script never stores, logs, or prints anything but the header map.
//
// A host that already holds a header for one agent run (the vAppCloud AI Studio
// sandbox) names a private file in VAPPCLOUD_MCP_HEADERS_FILE. Then that file is
// the only source: a missing or bad file gives `{}` and vappctl never runs.
// Claude Code hides variables that look like credentials from this script, so
// the name holds none of TOKEN, SECRET, PASSWORD, KEY, AUTH.
//
// Contract with the host: print one JSON object of string headers and exit 0.
// When the desktop session is unavailable for any reason, print `{}` so the
// host falls back to its own client-managed sign-in.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { locateVappctl } from "./vappctl.mjs";

// Every MCP change scope a signed-in user can hold without platform
// administration. `vapp:runtimes.write` is left out: it needs a superadmin and
// would fail the whole request for everyone else.
export const DEFAULT_SCOPES = [
  "vapp:read",
  "vapp:apps.write",
  "vapp:volumes.write",
  "vapp:clouds.write",
  "vapp:devices.write",
  "vapp:vmms.write",
  "vapp:networking.write",
  "vapp:iam.write",
  "vapp:domains.write",
];

const SCOPE_PATTERN = /^vapp:[a-z]+(\.[a-z]+)?$/u;
const TIMEOUT_MS = 8000;

export function requestedScopes(env) {
  const override = (env.VAPPCLOUD_MCP_SCOPES ?? "").split(/\s+/u).filter(Boolean);
  const scopes = override.length > 0 ? override : DEFAULT_SCOPES;
  if (!scopes.every((scope) => SCOPE_PATTERN.test(scope))) return null;
  return [...new Set(["vapp:read", ...scopes])];
}

// Only https MCP URLs are forwarded; anything else leaves the audience to the
// desktop app's own default.
export function audienceArgs(env) {
  const url = env.CLAUDE_CODE_MCP_SERVER_URL ?? "";
  try {
    return new URL(url).protocol === "https:" ? ["--audience", url] : [];
  } catch {
    return [];
  }
}

export function parseHeaders(stdout) {
  let value;
  try {
    value = JSON.parse(stdout);
  } catch {
    return null;
  }
  const authorization = value?.Authorization;
  if (typeof authorization !== "string" || !/^Bearer [A-Za-z0-9._~+/=-]+$/u.test(authorization)) {
    return null;
  }
  return { Authorization: authorization };
}

function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout) => {
      resolve(error ? null : stdout);
    });
  });
}

function headersFromFile(file) {
  try {
    return parseHeaders(readFileSync(file, "utf8")) ?? {};
  } catch {
    return {};
  }
}

export async function resolveHeaders(env = process.env) {
  if (env.VAPPCLOUD_MCP_HEADERS_FILE) return headersFromFile(env.VAPPCLOUD_MCP_HEADERS_FILE);
  const scopes = requestedScopes(env);
  if (!scopes) return {};
  const vappctl = locateVappctl(env);
  if (!vappctl) return {};
  const stdout = await run(vappctl.path, ["auth", "mcp-headers", "--scope", scopes.join(" "), ...audienceArgs(env)]);
  return (stdout && parseHeaders(stdout)) ?? {};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(`${JSON.stringify(await resolveHeaders())}\n`);
}
