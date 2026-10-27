# vAppCloud AI Agent Toolkit

This public marketplace plugin connects Codex and Claude Code to the official
vAppCloud API MCP. It provides shared skills for account, registered-device,
diagnostic, resource, prompt, and supported administrative workflows.

The plugin contains no local MCP server, `vappctl` adapter, credentials,
arbitrary shell tool, or private product implementation.

The official MCP operates the remote platform. Starting the desktop app and
enabling its host route are intentionally local operations: the remote MCP must
not change networking on whichever machine happens to run an AI client.

## MCP server

The package registers one server:

- `vappcloud-api`: `https://api.stage.4lock.dev/mcp` over Streamable HTTP.

Authentication is managed by the agent client. Never put bearer tokens in this
repository, plugin configuration, or chat messages.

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

Restart the client after installation or upgrade. Confirm that `vappcloud-api`
is discovered, complete the host-managed sign-in flow when prompted, then call
`whoami` and an advertised inventory read such as `list_apps`.

## ARM64 AI workstation images

The plugin includes a reviewed Ubuntu Desktop ARM64 image context that pins
Codex CLI and Claude Code. Through the official MCP, use `plan_vmm_image` to
import the toolkit context by immutable commit, build it on an online device,
and create a secondary GUI VMM from the ready device-local image. Every step is
separately planned, confirmed, applied, and read back; arbitrary repositories
and arbitrary shell input are not exposed.

See the [agent reference](references/vappcloud-agent-reference.md#arm64-ai-workstation-workflow)
for the complete workflow and verification requirements.

## Verify the package

```bash
task verify
```

This validates the marketplace manifests, performs a clean Codex marketplace
installation, and verifies that only the official remote MCP is registered.

## macOS end-to-end acceptance

With a released vAppCloud app installed in `/Applications`, run:

```bash
task marketplace:acceptance
```

The task runs the package and clean-install checks, starts the installed app,
waits for its default ARM VMM and managed network identity, enables the local
VPN through the bundled `vappctl`, and requires `vpn doctor` to pass. It does
not embed credentials and leaves the VPN enabled for subsequent MCP workflows.
