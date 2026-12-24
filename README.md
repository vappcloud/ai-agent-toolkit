# vAppCloud AI Agent Toolkit

This public marketplace plugin connects Codex and Claude Code to the official
vAppCloud API MCP. It provides shared skills for account, registered-device,
diagnostic, resource, prompt, and supported administrative workflows.

The plugin contains no local MCP server, credentials, arbitrary shell tool, or
private product implementation. Its one executable integration is
`scripts/mcp-headers.mjs`, a sign-in helper that asks the installed vAppCloud
desktop app for a short-lived MCP header through a fixed `vappctl auth
mcp-headers` call, or reads the header file that its host names. It stores and
logs nothing. `scripts/vappctl.mjs` only
locates that CLI (`VAPPCTL`, then PATH, then the shipped install location) and
prints how to put it on PATH; it never runs it.

The official MCP operates the remote platform. Starting the desktop app and
enabling its host route are intentionally local operations: the remote MCP must
not change networking on whichever machine happens to run an AI client.

## MCP server

The package registers one server:

- `vappcloud-api`: `https://api.stage.4lock.dev/mcp` over Streamable HTTP.

Authentication is managed by the agent client. Never put bearer tokens in this
repository, plugin configuration, or chat messages.

On Claude Code the server also declares a `headersHelper`. When the vAppCloud
desktop app is installed and signed in, the helper obtains a five-minute MCP
access token from that session and the server connects with no browser step.
The desktop session's own tokens never leave the app. The helper requests read
plus every non-administrative change scope; set `VAPPCLOUD_MCP_SCOPES` (for
example `vapp:read`) to narrow it. Without a signed-in desktop app, or with a
desktop app older than the `auth mcp-headers` command, the helper returns no
header and the client-managed browser sign-in below applies unchanged.

A host can set two variables for Claude Code. You do not need them on your own
computer.

| Variable | Meaning | Default | Set by |
|---|---|---|---|
| `VAPPCLOUD_MCP_URL` | Address of the MCP server | `https://api.stage.4lock.dev/mcp` | The AI Studio sandbox, for a task started from the console |
| `VAPPCLOUD_MCP_HEADERS_FILE` | Absolute path of a private file with `{"Authorization":"Bearer …"}` | Not set: the desktop session is used | The AI Studio sandbox, for a task started from the console |

When `VAPPCLOUD_MCP_HEADERS_FILE` is set, the helper reads only this file. If the
file is missing or wrong, the helper returns no header and does not ask the
desktop app. Codex does not expand variables in a plugin file, so `mcp.json`
keeps the plain address. A host sets another address for Codex with `--config`.

## Install

Codex:

```text
codex plugin marketplace add vappcloud/ai-agent-toolkit
codex plugin add ai-agent-toolkit@vappcloud
```

Claude Code:

```text
/plugin marketplace add vappcloud/ai-agent-toolkit
/plugin install ai-agent-toolkit@vappcloud
```

Restart the client after installation or upgrade if it does not list
`vappcloud-api`. Confirm that the server is discovered, complete the
host-managed sign-in flow, then call `whoami` and an advertised inventory read
such as `list_apps`.

With a signed-in desktop app nothing more is needed. Otherwise Claude Code
shows no sign-in popup: type `/mcp`, select `vappcloud-api`, choose
the authenticate action, and approve the request in the browser. Until then the
server is listed as needing authentication and its tools are absent. The agent
resumes the task once sign-in completes.

If tools are missing in Claude Code, check the interactive `/mcp` status before
reinstalling. The source checkout also declares `vappcloud-api` in its own
`.mcp.json`. Inside that checkout, verify which server entry the session is
using. A plugin entry and a project entry can have separate sign-in state.

From a checkout, Codex users can start and verify browser sign-in with:

```bash
npm run setup:codex
```

Run this from the plugin root. It starts Codex-managed browser sign-in with read
scopes, then requires the live MCP catalog to include `whoami` and an inventory
tool. Credentials stay with Codex. For lifecycle work, request only the additional
capability scopes described in the setup skill. To check an existing connection
without starting sign-in, run `npm run acceptance:codex`. To check support for
[host and pool upgrades](references/vappcloud-agent-reference.md#host-and-pool-upgrades),
run `npm run acceptance:codex -- --upgrades`. Discovery makes no changes and
does not establish write permission or release availability. For account networking
setup capabilities, run `npm run acceptance:codex -- --networking`; follow the
[networking setup workflow](references/vappcloud-agent-reference.md#networking-setup)
for authorized direct actions and live readiness checks.

The authenticated catalog check is separate from package installation and the
unauthenticated OAuth transport probe. Complete acceptance also requires calling
`whoami` and an advertised inventory read in the chat.

## Direct actions

An authorized task executes through `install_app`, `app_action`,
`set_app_inputs`, `manage_volume`, `platform_action`, `vmm_image_action`,
`deploy_custom_app`, or `connect_apps`.
The server validates the account, permissions, current state, and request before
writing. There is no required plan/approve/apply exchange. Verify results through the
matching read tools; an accepted asynchronous operation is still pending.

Check live discovery with `npm run acceptance:codex -- --direct-actions`.

## Custom Apps and canvas

Use the official GitHub connection and repository discovery tools, select a
runtime from `list_app_runtimes`, pick a node pool from `list_node_pools`, and
deploy with `deploy_custom_app`. Replicas are placed on pool members, never on a
named VMM. Move an app to another repository, branch, or connection with
`app_action` `rebind_source`, and rebuild its pinned commit with `rebuild`. Connect
apps with `connect_apps` using binding IDs from `get_app_interface`, then verify
the exact edges with `list_canvas_connections`. Database credentials can be wired
server-side without exposing their values.

Check discovery with `npm run acceptance:codex -- --custom-apps --direct-actions`.
See the [Custom Apps workflow](references/vappcloud-agent-reference.md#custom-apps-and-canvas-wiring)
for template pins, placement, manifest contracts, readiness, and application tests.

## ARM64 AI workstation images

The plugin includes a reviewed Ubuntu Desktop ARM64 image context that pins
Codex CLI and Claude Code. Through the official MCP, use `vmm_image_action` to
import the toolkit context by immutable commit, build it on an online device,
and create a secondary GUI VMM from the ready device-local image. Each authorized step runs
in one call and is read back; arbitrary repositories
and arbitrary shell input are not exposed.

See the [agent reference](references/vappcloud-agent-reference.md#arm64-ai-workstation-workflow)
for the complete workflow and verification requirements.

## Verify the package

```bash
task verify
```

This validates the marketplace manifests and verifies that only the official
remote MCP is registered. It also tests clean installation when the Codex CLI
is on PATH. The shared package checks run with `npm test` on a Claude Code-only
machine.

Each change outside `test/` and `.github/` needs a new version in all five
manifests, because installed plugins update only when the version changes. CI
checks this with `node scripts/check-version.mjs origin/master`.

## macOS end-to-end acceptance

With a released vAppCloud app installed in `/Applications`, run:

```bash
task marketplace:acceptance
```

The task runs the package and clean-install checks, starts the installed app,
waits for its default ARM VMM and managed network identity, enables the local
VPN through the bundled `vappctl`, and requires `vpn doctor` to pass. It does
not embed credentials and leaves the VPN enabled for subsequent MCP workflows.
