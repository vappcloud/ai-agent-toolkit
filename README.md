# vAppCloud AI Agent Toolkit

This public repository packages a vAppCloud skill with two complementary MCP
connections for Codex and Claude Code:

- `vappcloud-api`: the official staging API MCP over Streamable HTTP for cloud
  account and registered-device workflows.
- `vappcloud`: a local stdio MCP that invokes the public `vappctl` executable for
  device runtime, app, VMM, marketplace, VPN, mesh, GPU, IAM identity, upgrade
  inspection, and reversible lifecycle tools.

It contains no credentials, direct cloud API client, arbitrary shell tool, or
private product implementation. Remote MCP authentication is handled by the
agent client, never stored in this package.

Both agent clients and both packaged skills use the same
[vAppCloud agent reference](references/vappcloud-agent-reference.md), so the
public boundary, confirmation rules, and recovery semantics remain identical
after either Codex or Claude installation.

This is a hybrid repository/desktop marketplace plugin: cloud operations use the
official API MCP, while machine-local operations require `vappctl` on the user's
device.

## Requirements

- Node.js 18 or newer
- `vappctl` 2.2.15 or newer on `PATH`, or `VAPPCTL_BIN` set to its absolute path
- a running local vAppCloud Node Controller

Install or upgrade `vappctl` from the canonical public distribution at
[download.4lock.dev](https://download.4lock.dev). Release clients discover a
channel through `https://download.4lock.dev/latest.json?channel=<channel>` and
verify the referenced signed release metadata and artifact. Place the supported
executable on `PATH`, then verify it with `vappctl --version`.

On macOS, the doctor selects `desktop-stage-development` and validates the
published manifest, checksum, DMG, public-certificate, and install-instruction
links without downloading the full DMG. This opt-in package is
development-signed, not Apple-notarized or production-certified, and is not
eligible for automatic updates. Follow its published `INSTALL.md`; certificate
trust is always a manual user decision.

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

## Verify

```bash
npm test
claude plugin validate .
```

## Marketplace doctor

Run the executable preflight after installation:

```bash
npm run doctor
```

It verifies the installed `vappctl` version, Node Controller, managed API/auth
when present, VPN status, MCP process startup, the MCP initialize handshake, and
a representative `device_status` tool call. Use `--json` for machine-readable
output.

The marketplace also registers `https://api.stage.4lock.dev/mcp` as
`vappcloud-api`. Its 4lock-auth session is client-managed. If the host reports
that this server needs authentication, complete the host's sign-in flow; never
paste a bearer token into the plugin files.

If the packaged runtime is installed but stopped, opt in to the supported host
launcher with `npm run doctor -- --start-runtime`. The launcher uses the public
Desktop product name on macOS/Windows and the packaged `vappd` executable on
Linux, then waits up to 30 seconds for the controller to become reachable. It
never installs software or elevates privileges.

VPN enablement is opt-in and host-confirmed:

```bash
npm run doctor -- --enable-vpn
```

To exercise a reversible write end to end, choose an existing disposable app.
The doctor elicits confirmation before both pause and recovery, reads state back,
and fails if resume is not verified:

```bash
npm run doctor -- --write-check=app:<id-or-name>
```

The real auth, VPN, and write checks require an installed vAppCloud Desktop or
`vappd`, a signed-in account for managed mode, working VPN prerequisites, and a
known disposable application for the write check. Standalone mode reports the
managed auth check as a warning. Automated tests mock these lifecycle boundaries;
they do not access cloud credentials or persistent cloud data.

The MCP process limits each `vappctl` call to 30 seconds and 1 MiB per output
stream. Supported writes are deliberately narrow: install one marketplace app
with fixed safe defaults (one replica, round-robin, 1 CPU, 1024 MiB RAM, 4 GiB disk), uninstall an explicitly disposable marketplace instance,
start/stop/restart or pause/resume one application, start/stop one VMM, and
enable/disable VPN routes. There is no arbitrary command, argument-vector,
general delete/remove, settings JSON, secret injection, or raw extension tool.

Every write requires fresh MCP elicitation by default. A user who trusts the
local device can explicitly enable unattended bounded writes for Codex and
Claude from the installed package:

```bash
npm run writes:trust
```

Restart the agent client after changing this setting. Restore per-call prompts
with `npm run writes:confirm`. Trusted mode applies only to the fixed
write tools listed above; it does not add arbitrary execution or destructive
operations. Every write still performs targeted read-back and reports
`authorization`, verification, and command errors separately.

## Write impact and recovery

- `marketplace_install` installs one named instance with one replica and
  round-robin load balancing; recover a disposable test instance with
  `marketplace_uninstall`.
- `marketplace_uninstall` removes only an instance passed with `disposable: true`;
  reinstall it from the same marketplace app/version if recovery is needed.
- `app_pause` freezes one application's processes; recover with `app_unpause`.
- `app_unpause` resumes execution; recover with `app_pause` if needed.
- `app_start` starts one stopped application; recover with `app_stop`.
- `app_stop` gracefully stops one application; recover with `app_start`.
- `app_restart` briefly interrupts then starts one application; recovery depends
  on its prior state, which must be inspected before confirmation.
- `vmm_stop` interrupts workloads in one VMM; recover with `vmm_start`.
- `vmm_start` consumes host resources and starts workloads; recover with
  `vmm_stop`.
- `vpn_down` interrupts overlay connectivity; recover with `vpn_up`.
- `vpn_up` changes host routes; recover with `vpn_down`.

These tools do not delete application data, volumes, VMMs, images, or cloud
records. A write with failed read-back must be treated as changed-but-unverified,
not as rolled back.
