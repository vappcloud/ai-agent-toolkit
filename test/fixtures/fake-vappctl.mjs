#!/usr/bin/env node

const mode = process.env.FAKE_VAPPCTL_MODE;
if (mode === "hang") {
  setInterval(() => {}, 1000);
} else if (mode === "large") {
  process.stdout.write("x".repeat(4096));
} else if (process.argv.includes("--version")) {
  process.stdout.write("vappctl 1.0.16\n");
} else {
  process.stdout.write(JSON.stringify({ argv: process.argv.slice(2) }));
}
