import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function codex(home, args) {
  return JSON.parse(execFileSync("codex", args, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, CODEX_HOME: home },
  }));
}

const codexMissing = spawnSync("codex", ["--version"], { stdio: "ignore" }).error?.code === "ENOENT";

test("Codex CLI adds the shipped marketplace and installs its plugin from a clean home", {
  skip: codexMissing && "Codex CLI is absent from PATH",
}, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "ai-agent-toolkit-codex-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  // Exercise the exact published catalog first so unsupported policy values fail here.
  const manifestHome = join(directory, "manifest-home");
  mkdirSync(manifestHome);
  const added = codex(manifestHome, ["plugin", "marketplace", "add", root, "--json"]);
  assert.equal(added.marketplaceName, "vappcloud");
  const shippedMarketplace = JSON.parse(readFileSync(join(root, ".agents", "plugins", "marketplace.json"), "utf8"));
  assert.deepEqual(shippedMarketplace.plugins[0].source, {
    source: "url",
    url: "https://github.com/vappcloud/ai-agent-toolkit.git",
    ref: "master",
  });

  // Codex intentionally resolves Git-backed entries from their published ref. For a
  // pre-merge test, wrap this checkout in an equivalent local-source marketplace so
  // installation and installed capability discovery exercise the files under test.
  const marketplaceRoot = join(directory, "marketplace");
  const pluginRoot = join(marketplaceRoot, "plugin");
  mkdirSync(join(marketplaceRoot, ".agents", "plugins"), { recursive: true });
  cpSync(root, pluginRoot, {
    recursive: true,
    filter: (source) => !source.split(/[/\\]/).includes(".git"),
  });
  const marketplace = structuredClone(shippedMarketplace);
  marketplace.plugins[0].source = { source: "local", path: "./plugin" };
  writeFileSync(
    join(marketplaceRoot, ".agents", "plugins", "marketplace.json"),
    `${JSON.stringify(marketplace, null, 2)}\n`,
  );

  const installHome = join(directory, "install-home");
  mkdirSync(installHome);
  codex(installHome, ["plugin", "marketplace", "add", marketplaceRoot, "--json"]);
  const available = codex(installHome, ["plugin", "list", "--available", "--json"]);
  assert.equal(available.available[0].pluginId, "ai-agent-toolkit@vappcloud");
  assert.equal(available.available[0].authPolicy, "ON_USE");

  const installed = codex(installHome, ["plugin", "add", "ai-agent-toolkit@vappcloud", "--json"]);
  assert.equal(installed.pluginId, "ai-agent-toolkit@vappcloud");
  assert.equal(installed.authPolicy, "ON_USE");
  const listed = codex(installHome, ["plugin", "list", "--json"]);
  assert.equal(listed.installed[0].enabled, true);

  const installedRoot = installed.installedPath;
  const pluginManifest = JSON.parse(readFileSync(join(installedRoot, ".codex-plugin", "plugin.json"), "utf8"));
  assert.equal(pluginManifest.skills, "./skills/");
  // Codex does not expand variables, so it must read the file with the plain address.
  assert.equal(pluginManifest.mcpServers, "./mcp.json");
  for (const skill of ["vappcloud", "vappcloud-setup"]) {
    const skillPath = join(installedRoot, "skills", skill, "SKILL.md");
    assert(existsSync(skillPath), `installed skill is missing: ${skill}`);
    const skillText = readFileSync(skillPath, "utf8");
    assert.match(skillText, /\.\.\/\.\.\/references\/vappcloud-agent-reference\.md/);
    assert(existsSync(join(installedRoot, "references", "vappcloud-agent-reference.md")), "installed shared reference is missing");
  }
  const setupSkill = readFileSync(join(installedRoot, "skills", "vappcloud-setup", "SKILL.md"), "utf8");
  assert.match(setupSkill, /openid,profile,email,vapp:read/);
  for (const scope of ["vapp:clouds.write", "vapp:devices.write", "vapp:vmms.write", "vapp:networking.write", "vapp:iam.write", "vapp:domains.write"]) {
    assert.match(setupSkill, new RegExp(scope.replace(".", "\\.")));
  }
  assert.doesNotMatch(setupSkill, /request `openid,offline_access/);
  const mcp = JSON.parse(readFileSync(join(installedRoot, ".mcp.json"), "utf8"));
  assert.equal(mcp.mcpServers["vappcloud-api"].type, "streamable-http");
  assert.equal(mcp.mcpServers["vappcloud-api"].url, "${VAPPCLOUD_MCP_URL:-https://api.stage.4lock.dev/mcp}");
  assert.deepEqual(Object.keys(mcp.mcpServers), ["vappcloud-api"]);
  const portableMcp = JSON.parse(readFileSync(join(installedRoot, "mcp.json"), "utf8"));
  assert.deepEqual(Object.keys(portableMcp.mcpServers["vappcloud-api"]).sort(), ["type", "url"]);
  assert.equal(portableMcp.mcpServers["vappcloud-api"].type, "streamable-http");
  assert.equal(portableMcp.mcpServers["vappcloud-api"].url, "https://api.stage.4lock.dev/mcp");
  assert.deepEqual(Object.keys(portableMcp.mcpServers), ["vappcloud-api"]);
  const referenceText = readFileSync(join(installedRoot, "references", "vappcloud-agent-reference.md"), "utf8");
  for (const capability of ["cloud providers", "secondary VMMs", "networking/VPN", "IAM", "domains", "volumes"]) {
    assert.match(referenceText, new RegExp(capability.replace("/", "\\/"), "i"));
  }
  for (const tool of ["install_app", "app_action", "set_app_inputs", "manage_volume", "platform_action", "vmm_image_action"]) {
    assert(referenceText.includes(tool), `installed reference omits direct tool ${tool}`);
  }
  const operationSkill = readFileSync(join(installedRoot, "skills", "vappcloud", "SKILL.md"), "utf8");
  assert.match(operationSkill, /do not ask for a separate plan approval/);
  assert.doesNotMatch(operationSkill, /wait for the user's explicit approval/);
});
