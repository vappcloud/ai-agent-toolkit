# vAppCloud plugin for Codex and Claude Code

This public repository packages a vAppCloud skill and a local MCP server for
Codex and Claude Code. The server invokes the public `vappctl` executable and
exposes bounded, read-only inspection tools. It contains no credentials, direct
cloud API client, arbitrary shell tool, or private product implementation.

This is a repository/desktop marketplace plugin because it must run `vappctl` on
the user's device. It is not a remote MCP listing for browser-only clients.

## Requirements

- Node.js 18 or newer
- `vappctl` 1.0.16 or newer on `PATH`, or `VAPPCTL_BIN` set to its absolute path
- a running local vAppCloud Node Controller

Install or upgrade `vappctl` from the public
[vappcloud/vappctl releases](https://github.com/vappcloud/vappctl/releases).
Choose the archive for the host operating system and architecture, place the
executable on `PATH`, then verify it with `vappctl --version`.

## Install

Codex:

```text
codex plugin marketplace add vappcloud/vappcloud-agent-plugin
codex plugin add vappcloud@vappcloud
```

Claude Code:

```text
/plugin marketplace add vappcloud/vappcloud-agent-plugin
/plugin install vappcloud@vappcloud
```

## Verify

```bash
npm test
claude plugin validate .
```

The MCP process limits each `vappctl` call to 30 seconds and 1 MiB per output
stream. It exposes no state-changing tools; lifecycle actions remain in the
normal `vappctl` workflow and host permission system.
