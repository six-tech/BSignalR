import { existsSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const fixtureDir = dirname(fileURLToPath(import.meta.url));
const outDir = join(fixtureDir, "build", "worker");
const outWasm = join(outDir, "bsignalr_cf.wasm");
const skipIfPresent = process.argv.includes("--skip-if-present");

if (skipIfPresent && existsSync(outWasm)) {
  console.log("Skipping rebuild: build/worker/bsignalr_cf.wasm already exists.");
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });

const res = spawnSync(
  "blood",
  [
    "build",
    "bsignalr_cf_wasm",
    "--target",
    "wasm32-unknown-unknown",
    "--emit",
    "cdylib",
    "-o",
    "build/worker/bsignalr_cf.wasm",
  ],
  {
    cwd: fixtureDir,
    stdio: "inherit",
  },
);

if (res.error) {
  console.error(`Failed to run blood build: ${res.error.message}`);
  process.exit(1);
}
if (res.status !== 0) {
  process.exit(res.status ?? 1);
}
