#!/usr/bin/env node

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

if (process.env.FAKE_VAPPCTL_LOG) appendFileSync(process.env.FAKE_VAPPCTL_LOG, `${JSON.stringify(process.argv.slice(2))}\n`);
const mode = process.env.FAKE_VAPPCTL_MODE;
const argv = process.argv.slice(2);
if (mode === "hang") {
  setInterval(() => {}, 1000);
} else if (mode === "ignore-term") {
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1000);
} else if (mode === "large") {
  process.stdout.write("x".repeat(4096));
} else if (process.argv.includes("--version")) {
  process.stdout.write(`vappctl ${process.env.FAKE_VAPPCTL_VERSION || "2.2.15"}\n`);
} else if (mode === "error") {
  process.stderr.write(process.env.FAKE_VAPPCTL_ERROR || "command failed");
  process.exitCode = 1;
} else if (process.env.FAKE_STATUS_FAILURES_FILE && argv.includes("status")) {
  const remaining = Number.parseInt(readFileSync(process.env.FAKE_STATUS_FAILURES_FILE, "utf8"), 10);
  if (remaining > 0) {
    writeFileSync(process.env.FAKE_STATUS_FAILURES_FILE, String(remaining - 1));
    process.stderr.write("controller unavailable");
    process.exitCode = 1;
  } else {
    process.stdout.write(JSON.stringify({ argv }));
  }
} else if (process.env.FAKE_STATUS_FAIL_UNTIL_FILE && argv.includes("status") && !existsSync(process.env.FAKE_STATUS_FAIL_UNTIL_FILE)) {
  process.stderr.write("controller unavailable");
  process.exitCode = 1;
} else if (mode === "mutation-error" && process.argv.includes("pause")) {
  process.stderr.write("controller result unknown");
  process.exitCode = 1;
} else if (process.env.FAKE_STRUCTURED_VPN_ROUTE && argv.includes("vpn") && argv.includes("status")) {
  process.stdout.write(JSON.stringify({ nodes: [{ host_route: process.env.FAKE_STRUCTURED_VPN_ROUTE === "up" }] }));
} else if (process.env.FAKE_MARKETPLACE_NAME && argv.includes("ps")) {
  process.stdout.write(JSON.stringify({
    argv,
    apps: [{
      app_id: 410,
      name: process.env.FAKE_MARKETPLACE_NAME,
      state: process.env.FAKE_MARKETPLACE_FAILURE ? "installing" : "running",
      status: process.env.FAKE_MARKETPLACE_FAILURE ? "inProgress" : "success",
      message: process.env.FAKE_MARKETPLACE_FAILURE || "",
    }],
  }));
} else {
  if (process.env.FAKE_STATE_FILE && argv.includes("pause")) writeFileSync(process.env.FAKE_STATE_FILE, "paused");
  if (process.env.FAKE_STATE_FILE && argv.includes("unpause")) writeFileSync(process.env.FAKE_STATE_FILE, "running");
  const state = process.env.FAKE_STATE_FILE && existsSync(process.env.FAKE_STATE_FILE)
    ? readFileSync(process.env.FAKE_STATE_FILE, "utf8")
    : process.env.FAKE_READBACK_STATE;
  process.stdout.write(JSON.stringify({ argv, state }));
}
