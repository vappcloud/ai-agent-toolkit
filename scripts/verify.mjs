import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const jsonFiles = [
  "plugin.json",
  "mcp.json",
  ".codex-plugin/plugin.json",
  ".claude-plugin/plugin.json",
  ".claude-plugin/marketplace.json",
  ".agents/plugins/marketplace.json",
  ".mcp.json",
  "package.json",
];

for (const file of jsonFiles) JSON.parse(readFileSync(file, "utf8"));

const manifests = jsonFiles.map((file) => readFileSync(file, "utf8")).join("\n");
if (manifests.includes("vappcloud/vappctl")) throw new Error("manifest points at the vappctl repository");
if (manifests.includes("vappcloud-agent-plugin")) throw new Error("retired repository name is still present");
if (!manifests.includes("vappcloud/ai-agent-toolkit")) throw new Error("canonical repository URL is absent");
if (!manifests.includes("ai-agent-toolkit")) throw new Error("canonical plugin identifier is absent");

execFileSync(process.execPath, ["--check", "mcp/server.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", "test/mcp-server.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", "test/preflight.test.mjs"], { stdio: "inherit" });
execFileSync("git", ["diff", "--check"], { stdio: "inherit" });
console.log("ai-agent-toolkit verification passed");
