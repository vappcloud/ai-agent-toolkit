const endpoint = process.env.VAPPCLOUD_MCP_URL || "https://api.stage.4lock.dev/mcp";
const timeoutMs = 30_000;

async function request(url, init = {}) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`${url} returned non-JSON (${response.status})`);
  }
  return { response, body };
}

const initialize = await request(endpoint, {
  method: "POST",
  headers: {
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "ai-agent-toolkit-acceptance", version: "1" },
    },
  }),
});

if (initialize.response.status !== 401 || initialize.body.error !== "unauthorized") {
  throw new Error(`MCP initialize must require OAuth; received ${initialize.response.status}`);
}

const challenge = initialize.response.headers.get("www-authenticate") || "";
const metadataMatch = challenge.match(/resource_metadata="([^"]+)"/u);
if (!metadataMatch) throw new Error("MCP OAuth challenge omits resource_metadata");

const protectedResource = await request(metadataMatch[1]);
if (!protectedResource.response.ok || protectedResource.body.resource !== endpoint) {
  throw new Error("MCP protected-resource metadata does not identify the configured endpoint");
}
if (!Array.isArray(protectedResource.body.authorization_servers)
    || protectedResource.body.authorization_servers.length !== 1) {
  throw new Error("MCP protected-resource metadata must advertise one authorization server");
}

const issuer = protectedResource.body.authorization_servers[0];
const oidc = await request(`${issuer}/.well-known/openid-configuration`);
if (!oidc.response.ok || oidc.body.issuer !== issuer || !oidc.body.authorization_endpoint
    || !oidc.body.token_endpoint || !oidc.body.client_id_metadata_document_supported) {
  throw new Error("authorization-server metadata is incomplete for an MCP OAuth client");
}

console.log(JSON.stringify({
  endpoint,
  oauth_challenge: "passed",
  protected_resource_metadata: "passed",
  authorization_server_metadata: "passed",
  authenticated_catalog: "verify from the installed Codex MCP connection",
}, null, 2));
