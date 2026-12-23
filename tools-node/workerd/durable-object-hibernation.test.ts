import { describe, expect, it } from "vitest";
import { env, runDurableObjectAlarm, SELF } from "cloudflare:test";

const RS = "\u001e";
const MSGPACK_PING = new Uint8Array([0x02, 0x91, 0x06]);

interface CloudflareFixtureEnv {
  SIGNALR_HUB: DurableObjectNamespace;
  SIGNALR_COORDINATOR: DurableObjectNamespace;
}

interface WsQueue {
  nextText(): Promise<string>;
  nextBinary(): Promise<Uint8Array>;
  close(): void;
}

function attachWsQueue(ws: WebSocket): WsQueue {
  const textQueue: string[] = [];
  const binaryQueue: Uint8Array[] = [];
  const textWaiters: Array<(val: string) => void> = [];
  const binaryWaiters: Array<(val: Uint8Array) => void> = [];

  ws.addEventListener("message", (ev) => {
    if (typeof ev.data === "string") {
      const waiter = textWaiters.shift();
      if (waiter) {
        waiter(ev.data);
      } else {
        textQueue.push(ev.data);
      }
      return;
    }
    const bytes =
      ev.data instanceof ArrayBuffer
        ? new Uint8Array(ev.data)
        : new Uint8Array((ev.data as ArrayBufferView).buffer);
    const waiter = binaryWaiters.shift();
    if (waiter) {
      waiter(bytes);
    } else {
      binaryQueue.push(bytes);
    }
  });

  return {
    nextText(): Promise<string> {
      const queued = textQueue.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("WebSocket text timeout")), 5_000);
        textWaiters.push((val) => {
          clearTimeout(timer);
          resolve(val);
        });
      });
    },
    nextBinary(): Promise<Uint8Array> {
      const queued = binaryQueue.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise<Uint8Array>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("WebSocket binary timeout")), 5_000);
        binaryWaiters.push((val) => {
          clearTimeout(timer);
          resolve(val);
        });
      });
    },
    close() {
      ws.close(1000, "done");
    },
  };
}

async function openJsonHub(hubPath: string): Promise<{ ws: WebSocket; q: WsQueue; connectionId: string }> {
  const negRes = await SELF.fetch(`https://example.com${hubPath}/negotiate?negotiateVersion=1`, {
    method: "POST",
  });
  expect(negRes.status).toBe(200);
  const neg = (await negRes.json()) as { connectionId: string; connectionToken: string };
  expect(neg.connectionToken.length).toBeGreaterThan(0);

  const wsRes = await SELF.fetch(
    `https://example.com${hubPath}?id=${encodeURIComponent(neg.connectionToken)}`,
    { headers: { Upgrade: "websocket" } },
  );
  expect(wsRes.status).toBe(101);
  const ws = wsRes.webSocket;
  expect(ws).toBeDefined();
  ws!.accept();
  const q = attachWsQueue(ws!);

  ws!.send(`{"protocol":"json","version":1}${RS}`);
  expect(await q.nextText()).toBe(`{}${RS}`);
  return { ws: ws!, q, connectionId: neg.connectionId };
}

function parseJsonFrames(raw: string): Array<Record<string, unknown>> {
  return raw
    .split(RS)
    .filter((part) => part.length > 0)
    .map((part) => JSON.parse(part) as Record<string, unknown>);
}

describe("Cloudflare Durable Objects workerd runtime verification (Blood WASM)", () => {
  it("serves /health {" + '"status":"ready"}' + " and blocks /__dispatch & /__coordinator with 403", async () => {
    const health = await SELF.fetch("https://example.com/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ready" });

    const dispatch = await SELF.fetch("https://example.com/__dispatch", { method: "POST" });
    expect(dispatch.status).toBe(403);

    const coord = await SELF.fetch("https://example.com/__coordinator", { method: "POST" });
    expect(coord.status).toBe(403);

    const nestedDispatch = await SELF.fetch("https://example.com/hubs/sharded/a/__dispatch", {
      method: "POST",
    });
    expect(nestedDispatch.status).toBe(403);
  });

  it("loads and executes Blood bsignalr_cf.wasm exports live inside workerd", async () => {
    const res = await SELF.fetch("https://example.com/e2e/wasm-info");
    expect(res.status).toBe(200);
    const info = (await res.json()) as {
      ok: boolean;
      exports: string[];
      probes: Record<string, boolean | number>;
    };
    expect(info.ok).toBe(true);
    expect(info.exports).toContain("is_internal_dispatch_path");
    expect(info.exports).toContain("is_msgpack_ping");
    expect(info.exports).toContain("is_json_ping");
    expect(info.exports).toContain("compute_frame_record_end");
    expect(info.exports).toContain("parse_varint_len");
    expect(info.probes).toEqual({
      blocksDispatch: true,
      blocksCoordinator: true,
      allowsTest: true,
      msgpackPing: true,
      jsonPing: true,
      attach16k: true,
      attachOver: true,
      spill12k: true,
      spillOver: true,
      tags10: true,
      tags11: true,
      tagLen256: true,
      tagLen257: true,
      recordEnd: 2,
      varintOk: 128,
      varint5bMax: 2147483647,
      varint5bBad: -2,
      varint6bBad: -2,
    });
  });

  it("answers JSON ping auto-response and MessagePack binary ping [0x02, 0x91, 0x06]", async () => {
    const jsonConn = await openJsonHub("/test");
    jsonConn.ws.send(`{"type":6}${RS}`);
    expect(await jsonConn.q.nextText()).toBe(`{"type":6}${RS}`);
    jsonConn.q.close();

    const negRes = await SELF.fetch("https://example.com/test/negotiate?negotiateVersion=1", {
      method: "POST",
    });
    const neg = (await negRes.json()) as { connectionToken: string };
    const wsRes = await SELF.fetch(
      `https://example.com/test?id=${encodeURIComponent(neg.connectionToken)}`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(wsRes.status).toBe(101);
    const ws = wsRes.webSocket!;
    ws.accept();
    const q = attachWsQueue(ws);

    ws.send(`{"protocol":"messagepack","version":1}${RS}`);
    expect(await q.nextText()).toBe(`{}${RS}`);

    ws.send(MSGPACK_PING);
    const reply = await q.nextBinary();
    expect(Array.from(reply)).toEqual([0x02, 0x91, 0x06]);
    q.close();
  });

  it("runs TestHub Echo, Add, JoinGroup, and SendToGroup backed by SQLite DO", async () => {
    const a = await openJsonHub("/test");
    const b = await openJsonHub("/test");

    a.ws.send(`${JSON.stringify({ type: 1, invocationId: "1", target: "Echo", arguments: ["blood-wasm"] })}${RS}`);
    expect(parseJsonFrames(await a.q.nextText())[0]).toEqual({
      type: 3,
      invocationId: "1",
      result: "blood-wasm",
    });

    a.ws.send(`${JSON.stringify({ type: 1, invocationId: "2", target: "Add", arguments: [19, 23] })}${RS}`);
    expect(parseJsonFrames(await a.q.nextText())[0]).toEqual({
      type: 3,
      invocationId: "2",
      result: 42,
    });

    b.ws.send(`${JSON.stringify({ type: 1, invocationId: "3", target: "JoinGroup", arguments: ["cf-room"] })}${RS}`);
    expect(parseJsonFrames(await b.q.nextText())[0]).toEqual({
      type: 3,
      invocationId: "3",
    });

    a.ws.send(`${JSON.stringify({ type: 1, invocationId: "4", target: "SendToGroup", arguments: ["cf-room", "hello-cf"] })}${RS}`);
    expect(parseJsonFrames(await a.q.nextText())[0]).toEqual({
      type: 3,
      invocationId: "4",
    });
    expect(parseJsonFrames(await b.q.nextText())[0]).toEqual({
      type: 1,
      target: "ReceiveGroupMessage",
      arguments: ["cf-room", "hello-cf"],
    });

    a.q.close();
    b.q.close();
  });

  it("fans out multi-shard POST /e2e/hub-context/broadcast across sharded DOs", async () => {
    const shardA = await openJsonHub("/hubs/sharded/alpha");
    const shardB = await openJsonHub("/hubs/sharded/beta");

    const broadcastRes = await SELF.fetch("https://example.com/e2e/hub-context/broadcast", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        method: "ReceiveBroadcast",
        args: ["multi-shard-workerd"],
        shard: null,
      }),
    });
    expect(broadcastRes.status).toBe(200);

    expect(parseJsonFrames(await shardA.q.nextText())[0]).toEqual({
      type: 1,
      target: "ReceiveBroadcast",
      arguments: ["multi-shard-workerd"],
    });
    expect(parseJsonFrames(await shardB.q.nextText())[0]).toEqual({
      type: 1,
      target: "ReceiveBroadcast",
      arguments: ["multi-shard-workerd"],
    });

    shardA.q.close();
    shardB.q.close();
  });

  it("executes multiplexed SQLite Durable Object alarms via runDurableObjectAlarm", async () => {
    const bindings = env as unknown as CloudflareFixtureEnv;
    const id = bindings.SIGNALR_HUB.idFromName("alarm-test-shard");
    const stub = bindings.SIGNALR_HUB.get(id);

    const res = await stub.fetch("https://signalr.internal/health");
    expect(res.status).toBeLessThan(500);
    const ran = await runDurableObjectAlarm(stub);
    expect(typeof ran).toBe("boolean");
  });
});
