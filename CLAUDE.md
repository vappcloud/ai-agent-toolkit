# vAppCloud AI Agent Toolkit

Public marketplace package for Codex and Claude Code. It contains reusable
skills and the official vAppCloud API MCP registration.

The packaged skills share
[`references/vappcloud-agent-reference.md`](references/vappcloud-agent-reference.md)
as their canonical runtime guidance. Update common agent procedures there rather
than duplicating them between skill files.

## Boundary

- Public inputs: official API MCP requests.
- Public outputs: official API MCP tools, resources, prompts, and results.
- Never add cloud credentials, private repository names, undocumented API
  endpoints, arbitrary shell execution, or arbitrary extension operations.
- The only executable integration is `scripts/mcp-headers.mjs`, the MCP
  `headersHelper`. It has two sources: the header file that the host names in
  `VAPPCLOUD_MCP_HEADERS_FILE`, or else one fixed `vappctl auth mcp-headers`
  call. The header is passed to the host and never stored, logged, or shown.
  `scripts/vappctl.mjs` only locates that CLI for the skills and the helper; it
  never executes it.
- Writes must use only tools advertised by the official API MCP, satisfy its
  authorization and validation schema, and be followed by a matching read.

## Verify

```bash
npm test
```

`npm test` validates manifests, skills, server syntax/behavior, and diff hygiene.
Also run `claude plugin validate .` when Claude Code is installed.
