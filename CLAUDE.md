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
- Writes must use only tools advertised by the official API MCP, satisfy its
  authorization and confirmation schema, and be followed by a matching read.

## Verify

```bash
npm test
```

`npm test` validates manifests, skills, server syntax/behavior, and diff hygiene.
Also run `claude plugin validate .` when Claude Code is installed.
