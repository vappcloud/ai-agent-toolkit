import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const candidates = [
  process.env.VAPPCTL,
  "/Applications/vapp-agent.app/Contents/MacOS/vappctl",
  "/Applications/VappCloud.app/Contents/MacOS/vappctl",
].filter(Boolean);
const vappctl = candidates.find((candidate) => existsSync(candidate));

if (process.platform !== "darwin") {
  throw new Error("runtime acceptance currently requires macOS");
}
if (!vappctl) {
  throw new Error("installed vAppCloud vappctl not found; set VAPPCTL to its absolute path");
}

const appBundle = vappctl.slice(0, vappctl.indexOf("/Contents/MacOS/"));
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const run = (args) => execFileSync(vappctl, args, { encoding: "utf8", timeout: 30_000 }).trim();

function vpnStatus() {
  try {
    return JSON.parse(run(["vpn", "status", "--format", "json"]));
  } catch {
    return null;
  }
}

if (!vpnStatus()) {
  const launched = spawnSync("open", ["-a", appBundle], { encoding: "utf8" });
  if (launched.status !== 0) {
    throw new Error(`failed to launch ${appBundle}: ${launched.stderr.trim()}`);
  }
}

const deadline = Date.now() + 180_000;
let lastError = "the local daemon is not ready";
while (Date.now() < deadline) {
  const status = vpnStatus();
  const running = status?.nodes?.some((node) => node.is_default && node.state === "running");
  if (running) {
    try {
      run(["vpn", "up"]);
      const ready = vpnStatus();
      const connected = ready?.nodes?.some((node) =>
        node.is_default && node.state === "running" && node.host_route === true && node.ssh_reachable === true
      );
      if (connected) {
        const doctor = run(["vpn", "doctor"]);
        if (/FAIL\s/u.test(doctor)) throw new Error(doctor);
        console.log(JSON.stringify({
          app: appBundle,
          vappctl,
          vpn: "enabled",
          nodes: ready.nodes,
          doctor: "passed",
        }, null, 2));
        process.exit(0);
      }
      lastError = "vpn up returned before the host route became reachable";
    } catch (error) {
      lastError = error.stderr?.toString().trim() || error.message;
    }
  } else {
    lastError = "waiting for the default VMM to reach running";
  }
  await sleep(5_000);
}

throw new Error(`vAppCloud runtime acceptance timed out after 180s: ${lastError}`);
