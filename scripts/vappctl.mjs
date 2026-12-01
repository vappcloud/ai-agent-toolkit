#!/usr/bin/env node
// Locates the vAppCloud desktop app's `vappctl` for the setup and diagnostics
// skills and for the MCP headersHelper.
//
// Order: an explicit VAPPCTL override, then PATH, then the locations the signed
// installers actually use. This script only reports a path; it never runs the
// CLI. Run it as `node scripts/vappctl.mjs` from the plugin root: it prints one
// JSON object and exits 0 when vappctl was found, 1 otherwise.
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const MACOS_BUNDLE_CLI = "vapp-agent.app/Contents/MacOS/vappctl";

// Install locations per host OS, taken from the release packaging:
// - macOS: the signed `vapp-agent.app` bundle carries `Contents/MacOS/vappctl`.
// - Linux: the desktop .deb installs `/usr/bin/vappctl`; native Linux nodes and
//   workstations install `/usr/local/bin/vappctl`.
// - Windows: the desktop MSI does not ship vappctl, so there is no location to
//   probe; only PATH or VAPPCTL can provide it.
export function knownLocations(platform = process.platform, home = homedir()) {
  if (platform === "darwin") return [join("/Applications", MACOS_BUNDLE_CLI), join(home, "Applications", MACOS_BUNDLE_CLI)];
  if (platform === "linux") return ["/usr/bin/vappctl", "/usr/local/bin/vappctl"];
  return [];
}

export function vappctlCandidates(env = process.env, platform = process.platform, home = homedir()) {
  const name = platform === "win32" ? "vappctl.exe" : "vappctl";
  const candidates = [];
  if (env.VAPPCTL) candidates.push({ path: env.VAPPCTL, source: "VAPPCTL" });
  for (const dir of (env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : delimiter).filter(Boolean)) {
    candidates.push({ path: join(dir, name), source: "PATH" });
  }
  for (const path of knownLocations(platform, home)) candidates.push({ path, source: "install-location" });
  return candidates;
}

function isExecutable(path, platform = process.platform) {
  try {
    if (!statSync(path).isFile()) return false;
    if (platform !== "win32") accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function locateVappctl(env = process.env, { platform = process.platform, home = homedir(), executable = isExecutable } = {}) {
  const match = vappctlCandidates(env, platform, home).find(({ path }) => executable(path, platform));
  return match ? { path: match.path, source: match.source, on_path: match.source === "PATH" } : null;
}

const quote = (value) => (/^[A-Za-z0-9_./:-]+$/u.test(value) ? value : `"${value}"`);

/** A one-paragraph remedy for a missing or off-PATH vappctl; null when nothing needs fixing. */
export function fixFor(found, platform = process.platform) {
  if (found?.on_path || found?.source === "VAPPCTL") return null;
  if (found) {
    const dir = dirname(found.path);
    if (platform === "darwin") {
      return `vappctl is installed at ${found.path} but is not on PATH. Use that absolute path, or link it once: ` +
        `mkdir -p ~/.local/bin && ln -sf ${quote(found.path)} ~/.local/bin/vappctl, and add ~/.local/bin to PATH ` +
        `in your shell profile (for zsh: echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zprofile).`;
    }
    return `vappctl is installed at ${found.path} but ${dir} is not on PATH for this process. Use that absolute path, ` +
      `or add ${dir} to PATH in your shell profile (export PATH="${dir}:$PATH").`;
  }
  if (platform === "darwin") {
    return `vappctl was not found on PATH or in /Applications/${MACOS_BUNDLE_CLI}. Install the vAppCloud desktop app ` +
      `(vapp-agent.app) into /Applications, or set VAPPCTL to the absolute path of its bundled vappctl.`;
  }
  if (platform === "linux") {
    return "vappctl was not found on PATH, /usr/bin/vappctl, or /usr/local/bin/vappctl. Install the vAppCloud desktop " +
      "package or native node, or set VAPPCTL to the absolute path of an installed vappctl.";
  }
  return "The vAppCloud desktop installer for this OS does not ship vappctl, and none was found on PATH. Desktop-session " +
    "sign-in and local CLI diagnostics are unavailable here; use the host's MCP sign-in flow, or set VAPPCTL to the " +
    "absolute path of a vappctl.exe you already have.";
}

export function report(env = process.env, options = {}) {
  const platform = options.platform ?? process.platform;
  const found = locateVappctl(env, { ...options, platform });
  return { found: found !== null, path: found?.path ?? null, source: found?.source ?? null, on_path: found?.on_path ?? false, fix: fixFor(found, platform) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = report();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = result.found ? 0 : 1;
}
