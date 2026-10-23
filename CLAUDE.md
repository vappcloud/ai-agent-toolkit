# vAppCloud AI Agent Toolkit

Public desktop/repository marketplace package for Codex and Claude Code. It
contains reusable skills and a local MCP server that invokes the public
`vappctl` CLI.

## Boundary

- Public inputs: MCP requests and documented `vappctl` commands.
- Public outputs: structured `vappctl` output and bounded diagnostics.
- Never add cloud credentials, private repository names, direct API endpoints,
  arbitrary shell execution, or arbitrary extension operations.
- MCP tools are read-only. State changes belong to the user's normal `vappctl`
  workflow and the host client's permission system.

## Verify

```bash
npm test
```

`npm test` validates manifests, skills, server syntax/behavior, and diff hygiene.
Also run `claude plugin validate .` when Claude Code is installed.
