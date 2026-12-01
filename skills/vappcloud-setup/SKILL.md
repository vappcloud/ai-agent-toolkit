---
name: vappcloud-setup
description: Check discovery, authentication, and readiness of the official vAppCloud API MCP after installing the plugin or when its tools are unavailable.
---

# Set up vAppCloud API MCP

Read the canonical [vAppCloud agent reference](../../references/vappcloud-agent-reference.md)
before setup.

1. Verify that the host discovered the `vappcloud-api` Streamable HTTP server.
   Missing tools alone do not prove a registration failure: OAuth can prevent
   catalog discovery while skills remain available. On Codex, run
   `node scripts/accept-codex.mjs` from the plugin root to inspect the host's
   actual MCP discovery status without reading credentials.
2. If the host reports that authentication is required, use its client-managed
   sign-in flow and follow the reference's
   [sign-in procedure](../../references/vappcloud-agent-reference.md#sign-in).
   Never ask the user to paste a bearer token into chat or plugin
   files. On Claude Code a signed-in vAppCloud desktop app signs the server in
   by itself; check the desktop session first. Locate the CLI with
   `node scripts/vappctl.mjs` from the plugin root (PATH, then the installed
   app), run `auth status` with the returned absolute `path`, and relay its
   `fix` text when it is set. Do not report "vappctl not found" while the
   locator finds the installed app. Without a desktop session, no popup appears
   and the agent cannot start the browser flow:
   tell the user to type `/mcp`, select `vappcloud-api`, and authenticate in the
   browser, then continue with step 3 as soon as they confirm, without asking
   again and without a new session. On Codex, start the supported flow with
   `codex mcp login vappcloud-api --scopes openid,profile,email,vapp:read`
   (or run `npm run setup:codex` from the plugin root). Let the user complete
   sign-in and consent in the browser, then retry discovery and the live reads.
   Do not stop at missing tools or recommend a restart before checking auth.
   For Codex, request `openid,profile,email,vapp:read` plus only the capability
   scopes needed for the user's intended workflows: `vapp:apps.write`,
   `vapp:volumes.write`, `vapp:clouds.write`, `vapp:devices.write`,
   `vapp:vmms.write`, `vapp:networking.write`, `vapp:iam.write`, and
   `vapp:domains.write`. Do not request `offline_access` explicitly:
   4lock-auth issues a refresh token to registered refresh-capable clients, while
   OIDC excludes `offline_access` from the refresh token's reusable scope set.
   Repeating it during refresh causes a standards-compliant `invalid_scope` error.
3. Call `whoami`, then an advertised inventory tool such as `list_apps` or
   `list_devices` as a representative authenticated read. Distinguish an
   authentication failure from server unavailability.
4. Report the server version when available and whether inventory/diagnostic tools,
   resources, and prompts were discovered. Do not mutate platform state during
   setup.

For networking setup acceptance, run `npm run acceptance:codex -- --networking`
from the toolkit checkout. It checks that the live host advertises pool creation,
default selection, and rendezvous provisioning. Follow the canonical reference's
networking setup workflow for direct actions and live readiness verification.
A capability-discovery pass alone does not mean account networking is ready.

Run `npm run acceptance:codex -- --direct-actions` when accepting direct-write
capabilities. It requires the advertised direct tools and checks that their
inputs do not require a plan token or a separate confirmation argument. OAuth
consent remains client-managed; it is distinct from repeated action approval.


Run `npm run acceptance:codex -- --custom-apps --direct-actions` for Custom Apps
and canvas acceptance. It requires GitHub connection/repository discovery,
runtime discovery, Git-backed deployment, canvas connection reads, and direct
input/output wiring. Follow the canonical reference for live deployment and
application tests; discovering these tools alone does not verify a deployment.
