#!/usr/bin/env node

import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const configPath = process.env.VAPPCLOUD_MCP_CONFIG_PATH
  || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "vappcloud", "ai-agent-toolkit.json");
const requested = process.argv[2] || "status";
if (!["trusted-local", "confirm", "status"].includes(requested)) {
  throw new Error("usage: configure-write-mode.mjs trusted-local|confirm|status");
}

let config = {};
try {
  config = JSON.parse(await readFile(configPath, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

if (requested !== "status") {
  config.writeMode = requested;
  await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
  const temporary = `${configPath}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, configPath);
  await chmod(configPath, 0o600);
}

console.log(JSON.stringify({ configPath, writeMode: config.writeMode || "confirm" }));
