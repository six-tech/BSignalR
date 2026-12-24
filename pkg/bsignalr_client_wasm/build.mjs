import { existsSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkgDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(pkgDir, "..", "..");
const outDir = join(pkgDir, "dist");
const outWasm = join(outDir, "bsignalr_client_wasm.wasm");
const skipIfPresent = process.argv.includes("--skip-if-present");

if (skipIfPresent && existsSync(outWasm)) {
  console.log("Skipping rebuild: pkg/bsignalr_client_wasm/dist/bsignalr_client_wasm.wasm already exists.");
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });

const workDir = existsSync(join(repoRoot, "artifacts-temp", "win-ws", "workspace.blood")) && process.platform === "win32"
  ? join(repoRoot, "artifacts-temp", "win-ws")
  : repoRoot;

const res = spawnSync(
  "blood",
  [
    "build",
    "bsignalr_client_wasm",
    "--target",
    "wasm32-unknown-unknown",
    "--emit",
    "cdylib",
    "-o",
    outWasm,
  ],
  {
    cwd: workDir,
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
