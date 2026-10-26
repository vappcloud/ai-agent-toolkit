---
name: vappcloud-setup
description: Check discovery, authentication, and readiness of the official vAppCloud API MCP after installing the plugin or when its tools are unavailable.
---

# Set up vAppCloud API MCP

Read the canonical [vAppCloud agent reference](../../references/vappcloud-agent-reference.md)
before setup.

1. Verify that the host discovered the `vappcloud-api` Streamable HTTP server.
2. If the host reports that authentication is required, use its client-managed
   sign-in flow. Never ask the user to paste a bearer token into chat or plugin
   files.
3. Call `health_check`, then `list_accounts` as a representative authenticated
   read. Distinguish an authentication failure from server unavailability.
4. Report the server version when available and whether account/device tools,
   resources, and prompts were discovered. Do not mutate platform state during
   setup.
