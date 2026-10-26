---
name: vappcloud-setup
description: "Check both vAppCloud MCP connections: the official API MCP plus the public vappctl-backed local MCP and Node Controller. Use after installing the plugin or when either tool set is unavailable."
---

# Set up vAppCloud

Read the canonical [vAppCloud agent reference](../../references/vappcloud-agent-reference.md)
before setup. It is packaged with both Codex and Claude installations and owns
the shared safety, lifecycle, confirmation, and recovery guidance.

First verify that the host discovered both `vappcloud-api` and `vappcloud`.
Call API `health_check`; if authentication is required, use the host-managed
sign-in flow and never request or store a bearer token. Then prefer the packaged
`npm run doctor` entrypoint for the local installation check. It can optionally
start an installed runtime (`--start-runtime`), enable
VPN after MCP elicitation (`--enable-vpn`), and pause/resume a disposable app as
a reversible write check (`--write-check=app:<id-or-name>`).

1. Call `cli_version`. Require `vappctl` 2.2.15 or newer; if the returned version
   is older or cannot be parsed, report the compatibility problem before using
   other tools.
2. If `vappctl` is missing, ask the user to install the supported CLI from the
   canonical distribution at `https://download.4lock.dev` and ensure it is on
   `PATH`. Channel discovery uses
   `https://download.4lock.dev/latest.json?channel=<channel>` and signed release
   metadata. Do not direct users to GitHub releases. A nonstandard installation
   may set `VAPPCTL_BIN` to the absolute executable path in the MCP server
   environment.
   On macOS, `npm run doctor` selects the `desktop-stage-development` channel
   and validates its package, checksum, public-certificate, and install links.
   This channel is development-signed, not Apple-notarized, manual opt-in only,
   and must not be used for production or automatic updates. Follow the
   published `INSTALL.md`; never trust its certificate silently.
3. Call `version` and `device_status`. If the CLI exists but the Node Controller is unavailable, report that the
   local vAppCloud runtime must be running. `--start-runtime` launches the
   supported product and waits up to 30 seconds for controller readiness; a
   launcher invocation alone is not runtime success. Do not request cloud
   secrets or a direct API token.
4. Finish with the remote API MCP authentication/readiness result, detected
   local versions, and whether both read-only tool sets are ready. Do not
   perform a mutation during setup.
