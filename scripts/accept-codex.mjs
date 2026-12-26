import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const serverName = "vappcloud-api";
const directTools = ["install_app", "app_action", "set_app_inputs", "manage_volume", "platform_action", "vmm_image_action", "deploy_custom_app", "connect_apps"];
const customAppTools = ["list_github_connections", "list_github_repositories", "list_app_runtimes", "deploy_custom_app", "list_canvas_connections", "connect_apps"];

export function inspectStatus(result, { requireNetworking = false, requireUpgrades = false, requireDirectActions = false, requireCustomApps = false } = {}) {
  const server = result.data?.find((entry) => entry.name === serverName);
  if (!server) throw new Error("vappcloud-api is not registered. Install ai-agent-toolkit@vappcloud first.");
  if (server.authStatus === "notLoggedIn" || server.runtimeStatus === "authenticationRequired"
      || /OAuth|reauthentication|authorization required/i.test(server.toolsError || "")) {
    throw new Error("Sign-in required. Run npm run setup:codex to use Codex-managed OAuth, then retry.");
  }
  if (server.toolsError) throw new Error("vappcloud-api tool discovery failed. Inspect its connection in Codex MCP settings.");
  const names = Object.values(server.tools || {}).map((tool) => tool.name);
  if (!names.includes("whoami") || !names.some((name) => ["list_apps", "list_devices"].includes(name))) {
    throw new Error("vappcloud-api did not advertise whoami and an inventory read; setup has not passed.");
  }
  if (requireUpgrades) {
    const platform = Object.values(server.tools || {}).find((tool) => tool.name === "platform_action");
    const properties = platform?.inputSchema?.properties || {};
    const actions = properties.action?.enum || [];
    const missing = [
      ...["get_device_update", "get_vmm_upgrade"].filter((name) => !names.includes(name)),
      ...["device_apply_update", "device_retry_update", "vmm_update_release"].filter((action) => !actions.includes(action)),
      ...["expected_release", "expected_image_id", "affected_pool_ids"].filter((field) => !properties[field]),
    ];
    if (missing.length) throw new Error(`Missing upgrade capabilities: ${missing.join(", ")}. Check the connected MCP version.`);
  }
  if (requireNetworking) {
    const platform = Object.values(server.tools || {}).find((tool) => tool.name === "platform_action");
    const actions = platform?.inputSchema?.properties?.action?.enum || [];
    const properties = platform?.inputSchema?.properties || {};
    if (["mesh_cidr", "meshCidr"].some((key) => key in properties)) {
      throw new Error("Networking setup still advertises a manual mesh CIDR. Deploy the official MCP update that derives it from the account's default VMM pool.");
    }
    const missing = ["cidr_pool_create", "cidr_pool_set_default", "rendezvous_create"]
      .filter((action) => !actions.includes(action));
    if (missing.length) throw new Error(`Networking setup actions not advertised: ${missing.join(", ")}. Deploy the official MCP update and retry.`);
  }
  if (requireDirectActions) {
    const catalog = Object.values(server.tools || {});
    const legacy = names.filter((name) => name.startsWith("plan_") || name === "apply_plan");
    if (legacy.length) throw new Error(`Removed plan/apply tools are still advertised: ${legacy.join(", ")}. Deploy the direct-only MCP update.`);
    const missing = directTools.filter((name) => !names.includes(name));
    if (missing.length) throw new Error(`Direct action tools not advertised: ${missing.join(", ")}. Deploy the official MCP update and retry.`);
    for (const tool of catalog.filter((tool) => directTools.includes(tool.name))) {
      const properties = tool.inputSchema?.properties;
      if (!properties || ["plan", "plan_token", "confirm", "confirmation"].some((key) => key in properties)) {
        throw new Error(`Direct action ${tool.name} must accept action inputs without a plan or confirmation argument.`);
      }
    }
  }
  if (requireCustomApps) {
    const missing = customAppTools.filter((name) => !names.includes(name));
    if (missing.length) throw new Error(`Custom Apps tools not advertised: ${missing.join(", ")}. Deploy the official MCP update and retry.`);
    for (const name of ["deploy_custom_app", "connect_apps"]) {
      const tool = Object.values(server.tools || {}).find((entry) => entry.name === name);
      const properties = tool.inputSchema?.properties;
      if (!properties || ["plan", "plan_token", "confirm", "confirmation"].some((key) => key in properties)) {
        throw new Error(`Direct action ${name} must accept action inputs without a plan or confirmation argument.`);
      }
    }
  }
  return {
    server: serverName,
    version: server.serverInfo?.version ?? null,
    authenticated_catalog: "passed",
    tools: names.length,
    resources: server.resources?.length ?? 0,
    resource_templates: server.resourceTemplates?.length ?? 0,
    prompts_advertised: server.serverCapabilities?.prompts != null,
    next: "Call whoami and an advertised inventory read in your Codex chat.",
  };
}

// Use the client's supported app-server API. Codex owns OAuth credentials and
// the MCP connection; this checker never reads tokens or calls platform HTTP.
export async function discover({ launch = spawn, timeoutMs = 45_000, requireNetworking = false, requireUpgrades = false, requireDirectActions = false, requireCustomApps = false } = {}) {
  const child = launch("codex", ["app-server", "--stdio"], { stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  let sequence = 0;
  let timer;
  const failPending = (error) => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  child.on("error", () => failPending(new Error("Could not start Codex. Install the Codex CLI and add it to PATH.")));
  child.stdin.on("error", () => failPending(new Error("Codex closed its input before MCP discovery completed.")));
  child.on("exit", () => failPending(new Error("Codex exited before MCP discovery completed.")));
  lines.on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error("Codex rejected MCP discovery. Update the Codex client and retry."));
    else request.resolve(message.result);
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
  try {
    timer = setTimeout(() => failPending(new Error("Codex MCP discovery timed out. Check connectivity and retry.")), timeoutMs);
    await request("initialize", {
      clientInfo: { name: "vappcloud-setup", version: "1" },
      capabilities: { experimentalApi: true },
    });
    child.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
    return inspectStatus(await request("mcpServerStatus/list", { serverName, detail: "full" }), { requireNetworking, requireUpgrades, requireDirectActions, requireCustomApps });
  } finally {
    clearTimeout(timer);
    lines.close();
    child.stdin.end();
    child.kill();
  }
}

export async function main(args = process.argv.slice(2)) {
  if (args.some((arg) => !["--login", "--networking", "--upgrades", "--direct-actions", "--custom-apps"].includes(arg))) throw new Error("Usage: node scripts/accept-codex.mjs [--login] [--networking] [--upgrades] [--direct-actions] [--custom-apps]");
  if (args.includes("--login")) {
    const login = spawnSync("codex", ["mcp", "login", serverName, "--scopes", "openid,profile,email,vapp:read"], {
      stdio: "inherit",
    });
    if (login.error || login.status !== 0) throw new Error("Codex-managed sign-in did not complete. Retry npm run setup:codex.");
  }
  console.log(JSON.stringify(await discover({ requireNetworking: args.includes("--networking"), requireUpgrades: args.includes("--upgrades"), requireDirectActions: args.includes("--direct-actions"), requireCustomApps: args.includes("--custom-apps") }), null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
