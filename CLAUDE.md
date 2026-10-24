# vAppCloud AI Agent Toolkit

Public desktop/repository marketplace package for Codex and Claude Code. It
contains reusable skills and a local MCP server that invokes the public
`vappctl` CLI.

The packaged skills share
[`references/vappcloud-agent-reference.md`](references/vappcloud-agent-reference.md)
as their canonical runtime guidance. Update common agent procedures there rather
than duplicating them between skill files.

## Boundary

- Public inputs: MCP requests and documented `vappctl` commands.
- Public outputs: structured `vappctl` output and bounded diagnostics.
- Never add cloud credentials, private repository names, direct API endpoints,
  arbitrary shell execution, or arbitrary extension operations.
- MCP writes are limited to reversible application pause/resume, VMM start/stop,
  and VPN up/down operations. Each write must use MCP elicitation so the host
  obtains fresh user confirmation, followed by a bounded read-back.

## Verify

```bash
npm test
```

`npm test` validates manifests, skills, server syntax/behavior, and diff hygiene.
Also run `claude plugin validate .` when Claude Code is installed.
