import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { manifestVersions } from "./check-version.mjs";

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
if (!manifests.includes("https://api.stage.4lock.dev/mcp")) throw new Error("official staging API MCP is absent");

const versions = manifestVersions(".");
if (new Set(versions).size !== 1) throw new Error(`manifests have different versions: ${versions.join(", ")}`);

const agentGuidanceFiles = [
  "README.md",
  "references/vappcloud-agent-reference.md",
  "skills/vappcloud/SKILL.md",
  "skills/vappcloud-setup/SKILL.md",
];
const agentGuidance = agentGuidanceFiles.map((file) => readFileSync(file, "utf8")).join("\n");
if (!agentGuidance.includes("vappcloud-api")) throw new Error("official API MCP guidance is absent");
if (agentGuidance.includes("local stdio MCP")) throw new Error("removed local MCP is still documented");
if (agentGuidance.includes("writes:trust")) throw new Error("removed local write mode is still documented");

const reference = "references/vappcloud-agent-reference.md";
if (!existsSync(reference)) throw new Error(`canonical reference is missing: ${reference}`);
for (const skill of ["skills/vappcloud/SKILL.md", "skills/vappcloud-setup/SKILL.md"]) {
  const source = readFileSync(skill, "utf8");
  const expected = "../../references/vappcloud-agent-reference.md";
  if (!source.includes(expected)) throw new Error(`${skill} does not link to ${reference}`);
  if (!existsSync(resolve(dirname(skill), expected))) throw new Error(`${skill} has a broken reference link`);
}

for (const required of [
  "vmm-images/codex-claude-arm64/image.toml",
  "vmm-images/codex-claude-arm64/scripts/install-ai-agents.sh",
]) {
  if (!existsSync(required)) throw new Error(`curated VMM image context is missing: ${required}`);
}
const imageSpec = readFileSync("vmm-images/codex-claude-arm64/image.toml", "utf8");
const installer = readFileSync("vmm-images/codex-claude-arm64/scripts/install-ai-agents.sh", "utf8");
if (!imageSpec.includes('name = "ubuntu-vapp-desktop"')) throw new Error("AI workstation is not an Ubuntu Desktop image");
if (!imageSpec.includes('script = "scripts/install-ai-agents.sh"')) throw new Error("AI workstation installer is not wired");
if (!/CODEX_VERSION=[0-9]+\.[0-9]+\.[0-9]+/u.test(installer) || !installer.includes('@openai/codex@${CODEX_VERSION}')) {
  throw new Error("Codex CLI is not pinned");
}
if (!/CLAUDE_CODE_VERSION=[0-9]+\.[0-9]+\.[0-9]+/u.test(installer) || !installer.includes('@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}')) {
  throw new Error("Claude Code is not pinned");
}

for (const markdown of ["AGENTS.md", "CLAUDE.md", "README.md", reference]) {
  const source = readFileSync(markdown, "utf8");
  for (const match of source.matchAll(/\[[^\]]+\]\((?!https?:|#)([^)]+\.md(?:#[^)]+)?)\)/g)) {
    const target = match[1].split("#", 1)[0];
    if (!existsSync(resolve(dirname(markdown), target))) throw new Error(`${markdown} has broken link: ${match[1]}`);
  }
}

const verificationRoot = mkdtempSync(join(tmpdir(), "ai-agent-toolkit-verify-"));
const cleanRoot = join(verificationRoot, "clone");
try {
  const packed = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json"], {
    encoding: "utf8",
    env: { ...process.env, npm_config_cache: join(verificationRoot, "npm-cache") },
  }));
  const packedFiles = new Set(packed[0].files.map(({ path }) => path));
  for (const required of [reference, "skills/vappcloud/SKILL.md", "skills/vappcloud-setup/SKILL.md", "scripts/accept-codex.mjs", "scripts/mcp-headers.mjs", "scripts/vappctl.mjs",
    "vmm-images/codex-claude-arm64/image.toml", "vmm-images/codex-claude-arm64/scripts/install-ai-agents.sh"]) {
    if (!packedFiles.has(required)) throw new Error(`npm package omits ${required}`);
  }
  execFileSync("git", ["clone", "--quiet", "--local", ".", cleanRoot]);
  for (const relative of [reference, "skills/vappcloud/SKILL.md", "skills/vappcloud-setup/SKILL.md"]) {
    if (!existsSync(join(cleanRoot, relative))) throw new Error(`clean clone omits ${relative}`);
  }
} finally {
  rmSync(verificationRoot, { recursive: true, force: true });
}

execFileSync(process.execPath, ["--test", "test/ai-image-presets.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", "test/codex-marketplace.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", "test/codex-setup.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", "test/mcp-headers.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", "test/vappctl.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", "test/check-version.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--check", "scripts/mcp-headers.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--check", "scripts/vappctl.mjs"], { stdio: "inherit" });
if (agentGuidance.includes("VappCloud.app")) throw new Error("nonexistent VappCloud.app bundle is documented");
if (!agentGuidance.includes("scripts/vappctl.mjs")) throw new Error("vappctl locator guidance is absent");
for (const term of ["list_node_pools", "node_pool_id", "rebind_source", "`rebuild`"]) {
  if (!readFileSync(reference, "utf8").includes(term)) throw new Error(`reference omits ${term}`);
}
const claudeServer = JSON.parse(readFileSync(".mcp.json", "utf8")).mcpServers["vappcloud-api"];
const plainAddress = JSON.parse(readFileSync("mcp.json", "utf8")).mcpServers["vappcloud-api"].url;
if (claudeServer.url !== `\${VAPPCLOUD_MCP_URL:-${plainAddress}}`) throw new Error(".mcp.json and mcp.json have different default addresses");
const helper = claudeServer.headersHelper;
if (helper !== 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mcp-headers.mjs"') throw new Error("unexpected MCP headersHelper command");
execFileSync(process.execPath, ["--check", "scripts/accept-mcp.mjs"], { stdio: "inherit" });
execFileSync("git", ["diff", "--check"], { stdio: "inherit" });
console.log("ai-agent-toolkit verification passed");
