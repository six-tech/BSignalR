import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { expect, test } from "@playwright/test";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".wasm": "application/wasm",
};

async function startStaticHost(): Promise<{ url: string; close(): Promise<void> }> {
  const hostDir = "wasm-host";
  const wasmPath = "../tests/cloudflare-fixture/build/worker/bsignalr_cf.wasm";
  const server = createServer(async (req, res) => {
    const reqPath = (req.url ?? "/").split("?")[0]!;
    try {
      const target =
        reqPath === "/bsignalr_cf.wasm"
          ? wasmPath
          : join(hostDir, reqPath === "/" ? "index.html" : reqPath);
      const data = await readFile(target);
      res.writeHead(200, { "content-type": MIME[extname(target)] ?? "application/octet-stream" });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("Not Found");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test("loads and runs Blood bsignalr_cf.wasm on main thread and inside module Worker", async ({ page }) => {
  const host = await startStaticHost();
  try {
    await page.goto(`${host.url}/index.html`);
    await page.waitForFunction(() => document.body.dataset.bsignalrWasm === "ready");
    const result = await page.evaluate(() => {
      const w = (globalThis as unknown as {
        bsignalrWasm: {
          isInternalDispatchPath(p: string): boolean;
          isMsgpackPing(b: Uint8Array): boolean;
          isJsonPing(s: string): boolean;
          computeFrameRecordEnd(s: string): number;
          parseVarintLen(b: Uint8Array): number;
        };
      }).bsignalrWasm;
      return {
        blocksDispatch: w.isInternalDispatchPath("/__dispatch"),
        allowsTest: !w.isInternalDispatchPath("/test"),
        msgpackPing: w.isMsgpackPing(new Uint8Array([0x02, 0x91, 0x06])),
        jsonPing: w.isJsonPing('{"type":6}\u001e'),
        recordEnd: w.computeFrameRecordEnd("{}\u001e"),
        varint: w.parseVarintLen(new Uint8Array([0x80, 0x01])),
      };
    });
    expect(result).toEqual({
      blocksDispatch: true,
      allowsTest: true,
      msgpackPing: true,
      jsonPing: true,
      recordEnd: 2,
      varint: 128,
    });

    await page.goto(`${host.url}/worker.html`);
    await page.waitForFunction(() => document.body.dataset.bsignalrWorker === "ready");
    const workerOutcome = await page.evaluate(() =>
      JSON.parse(document.body.dataset.bsignalrWorkerOutcome ?? "{}"),
    );
    expect(workerOutcome.ok).toBe(true);
  } finally {
    await host.close();
  }
});
