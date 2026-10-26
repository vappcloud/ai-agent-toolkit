#!/usr/bin/env node

import { writeFileSync } from "node:fs";

if (process.env.FAKE_STATUS_FAIL_UNTIL_FILE) {
  writeFileSync(process.env.FAKE_STATUS_FAIL_UNTIL_FILE, "ready");
}
