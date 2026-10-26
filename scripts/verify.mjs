import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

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

const agentGuidanceFiles = [
  "README.md",
  "references/vappcloud-agent-reference.md",
  "skills/vappcloud/SKILL.md",
  "skills/vappcloud-setup/SKILL.md",
];
const agentGuidance = agentGuidanceFiles.map((file) => readFileSync(file, "utf8")).join("\n");
if (!agentGuidance.includes("https://download.4lock.dev")) throw new Error("canonical vappctl download host is absent");
if (!agentGuidance.includes("desktop-stage-development")) throw new Error("macOS development channel is absent");
if (!agentGuidance.includes("not Apple-notarized")) throw new Error("development channel lacks notarization warning");
if (!agentGuidance.includes("never trust its certificate silently")) throw new Error("development certificate safety rule is absent");
if (agentGuidance.includes("github.com/vappcloud/vappctl/releases")) throw new Error("stale GitHub vappctl download source is present");

const reference = "references/vappcloud-agent-reference.md";
if (!existsSync(reference)) throw new Error(`canonical reference is missing: ${reference}`);
for (const skill of ["skills/vappcloud/SKILL.md", "skills/vappcloud-setup/SKILL.md"]) {
  const source = readFileSync(skill, "utf8");
  const expected = "../../references/vappcloud-agent-reference.md";
  if (!source.includes(expected)) throw new Error(`${skill} does not link to ${reference}`);
  if (!existsSync(resolve(dirname(skill), expected))) throw new Error(`${skill} has a broken reference link`);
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
  for (const required of [reference, "skills/vappcloud/SKILL.md", "skills/vappcloud-setup/SKILL.md"]) {
    if (!packedFiles.has(required)) throw new Error(`npm package omits ${required}`);
  }
  execFileSync("git", ["clone", "--quiet", "--local", ".", cleanRoot]);
  for (const relative of [reference, "skills/vappcloud/SKILL.md", "skills/vappcloud-setup/SKILL.md"]) {
    if (!existsSync(join(cleanRoot, relative))) throw new Error(`clean clone omits ${relative}`);
  }
} finally {
  rmSync(verificationRoot, { recursive: true, force: true });
}

execFileSync(process.execPath, ["--check", "mcp/server.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", "test/codex-marketplace.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", "test/mcp-server.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", "test/preflight.test.mjs"], { stdio: "inherit" });
execFileSync("git", ["diff", "--check"], { stdio: "inherit" });
console.log("ai-agent-toolkit verification passed");
