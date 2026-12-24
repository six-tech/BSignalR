import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { expect, test } from "@playwright/test";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".wasm": "application/wasm",
};

async function startStaticHost(proxyTarget?: string): Promise<{ url: string; close(): Promise<void> }> {
  const hostDir = "wasm-host";
  const cfWasmPath = "../tests/cloudflare-fixture/build/worker/bsignalr_cf.wasm";
  const clientWasmPath = "../pkg/bsignalr_client_wasm/dist/bsignalr_client_wasm.wasm";
  const clientJsPath = "../pkg/bsignalr_client_wasm/js/bsignalr-wasm-client.mjs";

  const server = createServer(async (req, res) => {
    const reqUrl = req.url ?? "/";
    const reqPath = reqUrl.split("?")[0]!;
    if (proxyTarget && reqPath.startsWith("/test")) {
      try {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
        const upstream = await fetch(`${proxyTarget}${reqUrl}`, {
          method: req.method,
          headers: {
            accept: req.headers.accept ?? "*/*",
            "content-type": req.headers["content-type"] ?? "application/octet-stream",
          },
          body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
        });
        const hdrs: Record<string, string> = {};
        upstream.headers.forEach((v, k) => {
          if (k !== "transfer-encoding" && k !== "content-encoding") hdrs[k] = v;
        });
        res.writeHead(upstream.status, hdrs);
        if (upstream.body) {
          const reader = upstream.body.getReader();
          req.on("close", () => reader.cancel().catch(() => {}));
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            res.write(Buffer.from(value));
          }
        }
        res.end();
      } catch (e) {
        res.writeHead(502);
        res.end(String(e));
      }
      return;
    }
    try {
      let target: string;
      if (reqPath === "/bsignalr_cf.wasm") {
        target = cfWasmPath;
      } else if (reqPath === "/bsignalr_client_wasm.wasm") {
        target = clientWasmPath;
      } else if (reqPath === "/bsignalr-wasm-client.mjs") {
        target = clientJsPath;
      } else {
        target = join(hostDir, reqPath === "/" ? "index.html" : reqPath);
      }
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
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test("loads and runs Blood bsignalr_cf.wasm on main thread and inside module Worker", async ({
  page,
}) => {
  const host = await startStaticHost();
  try {
    await page.goto(`${host.url}/index.html`);
    await page.waitForFunction(() => document.body.dataset.bsignalrWasm === "ready");
    const result = await page.evaluate(() => {
      const w = (
        globalThis as unknown as {
          bsignalrWasm: {
            isInternalDispatchPath(p: string): boolean;
            isMsgpackPing(b: Uint8Array): boolean;
            isJsonPing(s: string): boolean;
            computeFrameRecordEnd(s: string): number;
            parseVarintLen(b: Uint8Array): number;
          };
        }
      ).bsignalrWasm;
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

test("loads and runs Blood bsignalr_client_wasm.wasm protocol engine in Chromium", async ({
  page,
}) => {
  const liveUrl = process.env.BSIGNALR_E2E_SERVICE_URL;
  const host = await startStaticHost(liveUrl);
  try {
    await page.goto(`${host.url}/client.html`);
    await page.waitForFunction(() => document.body.dataset.bsignalrClient === "ready");

    const engineResult = await page.evaluate(() => {
      const api = (
        globalThis as unknown as {
          bsignalrClientWasm: {
            engine: {
              encodeHandshake(p: number, v: number): Uint8Array;
              parseHandshakeResponse(b: Uint8Array): { complete: boolean; consumed: number };
              parseNegotiate(b: Uint8Array): { kind: string; connectionId?: string };
              encodeInvocation(p: number, id: string, t: string, a: unknown[]): Uint8Array;
              splitRecord(p: number, b: Uint8Array): number;
              decodeRecord(p: number, b: Uint8Array): Record<string, unknown>;
            };
            PROTO_JSON: number;
            PROTO_MSGPACK: number;
          };
        }
      ).bsignalrClientWasm;

      const hsJson = new TextDecoder().decode(api.engine.encodeHandshake(api.PROTO_JSON, 1));
      const hsParsed = api.engine.parseHandshakeResponse(new TextEncoder().encode("{}\u001e"));
      const neg = api.engine.parseNegotiate(
        new TextEncoder().encode(
          '{"negotiateVersion":1,"connectionId":"cid-1","connectionToken":"tok-1","availableTransports":[{"transport":"WebSockets","transferFormats":["Text","Binary"]}]}',
        ),
      );
      const mpWire = api.engine.encodeInvocation(api.PROTO_MSGPACK, "7", "Add", [19, 23]);
      const mpLen = api.engine.splitRecord(api.PROTO_MSGPACK, mpWire);
      const mpDecoded = api.engine.decodeRecord(api.PROTO_MSGPACK, mpWire.subarray(0, mpLen));

      return { hsJson, hsParsed, neg, mpLen, mpWireLen: mpWire.byteLength, mpDecoded };
    });

    expect(engineResult.hsJson).toBe('{"protocol":"json","version":1}\u001e');
    expect(engineResult.hsParsed).toEqual({ complete: true, consumed: 3 });
    expect(engineResult.neg.kind).toBe("v1");
    expect(engineResult.neg.connectionId).toBe("cid-1");
    expect(engineResult.mpLen).toBe(engineResult.mpWireLen);
    expect(engineResult.mpDecoded).toEqual({
      type: 1,
      invocationId: "7",
      target: "Add",
      arguments: [19, 23],
    });

    if (liveUrl) {
      const liveResult = await page.evaluate(async ({ directUrl, sameOriginUrl }) => {
        const api = (
          globalThis as unknown as {
            bsignalrClientWasm: {
              engine: unknown;
              BSignalRWasmClient: new (
                e: unknown,
                u: string,
                o?: Record<string, unknown>,
              ) => {
                start(): Promise<void>;
                invoke(t: string, ...a: unknown[]): Promise<unknown>;
                stream(t: string, ...a: unknown[]): { collect(): Promise<unknown[]> };
                stop(): Promise<void>;
              };
            };
          }
        ).bsignalrClientWasm;

        const out: Record<string, unknown> = {};
        for (const protocol of ["json", "messagepack"]) {
          const client = new api.BSignalRWasmClient(api.engine, `${directUrl}/test-direct`, {
            protocol,
            transport: "WebSockets",
            skipNegotiation: true,
          });
          await client.start();
          try {
            out[`echo_${protocol}`] = await client.invoke("Echo", `browser-${protocol}`);
            out[`add_${protocol}`] = await client.invoke("Add", 20, 22);
            out[`stream_${protocol}`] = await client.stream("CounterStream", 3, 1).collect();
          } finally {
            await client.stop();
          }
        }
        const sse = new api.BSignalRWasmClient(api.engine, `${sameOriginUrl}/test-no-websockets`, {
          protocol: "json",
          transport: "ServerSentEvents",
        });
        await sse.start();
        try {
          out.sse_echo = await sse.invoke("Echo", "browser-sse");
        } finally {
          await sse.stop();
        }
        const lp = new api.BSignalRWasmClient(api.engine, `${sameOriginUrl}/test-longpolling`, {
          protocol: "json",
          transport: "LongPolling",
        });
        await lp.start();
        try {
          out.lp_add = await lp.invoke("Add", 12, 30);
        } finally {
          await lp.stop();
        }
        return out;
      }, { directUrl: liveUrl, sameOriginUrl: host.url });

      expect(liveResult).toEqual({
        echo_json: "browser-json",
        add_json: 42,
        stream_json: [1, 2, 3],
        echo_messagepack: "browser-messagepack",
        add_messagepack: 42,
        stream_messagepack: [1, 2, 3],
        sse_echo: "browser-sse",
        lp_add: 42,
      });
    }
  } finally {
    await host.close();
  }
});
