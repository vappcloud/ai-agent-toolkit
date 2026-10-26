# vAppCloud AI Agent Toolkit

This public marketplace plugin connects Codex and Claude Code to the official
vAppCloud API MCP. It provides shared skills for account, registered-device,
diagnostic, resource, prompt, and supported administrative workflows.

The plugin contains no local MCP server, `vappctl` adapter, credentials,
arbitrary shell tool, or private product implementation.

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

## Verify the package

```bash
task verify
```

This validates the marketplace manifests, performs a clean Codex marketplace
installation, and verifies that only the official remote MCP is registered.
