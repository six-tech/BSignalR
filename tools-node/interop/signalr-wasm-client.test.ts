import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  BSignalRWasmClient,
  BSignalRWasmEngine,
} from "../../pkg/bsignalr_client_wasm/js/bsignalr-wasm-client.mjs";

const serviceUrl = process.env.BSIGNALR_E2E_SERVICE_URL;
const serverKind = process.env.BSIGNALR_E2E_SERVER ?? "blood";

if (!serviceUrl) {
  throw new Error(
    "BSIGNALR_E2E_SERVICE_URL is not set; pass BSIGNALR_E2E_SERVICE_URL and BSIGNALR_E2E_SERVER=blood|dotnet|cloudflare.",
  );
}

const wasmBytes = await readFile("../pkg/bsignalr_client_wasm/dist/bsignalr_client_wasm.wasm");
const engine = await BSignalRWasmEngine.load(wasmBytes);

function waitForEvent<T>(client: BSignalRWasmClient, target: string, timeoutMs = 10_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for '${target}'`)),
      timeoutMs,
    );
    client.on(target, (...args: unknown[]) => {
      clearTimeout(timer);
      resolve((args.length === 1 ? args[0] : args) as T);
    });
  });
}

describe(`BSignalR Blood WASM client (bsignalr_client_wasm.wasm) against ${serverKind}`, () => {
  for (const protocol of ["json", "messagepack"] as const) {
    it(`WebSockets invoke, errors, groups, broadcast & streaming (${protocol})`, async () => {
      const primary = new BSignalRWasmClient(engine, `${serviceUrl}/test`, {
        protocol,
        transport: "WebSockets",
      });
      const peer = new BSignalRWasmClient(engine, `${serviceUrl}/test`, {
        protocol,
        transport: "WebSockets",
      });

      const broadcastPromise = waitForEvent<string>(peer, "ReceiveBroadcast");
      const groupPromise = waitForEvent<[string, string]>(peer, "ReceiveGroupMessage");

      await primary.start();
      await peer.start();
      try {
        expect(await primary.invoke("Echo", `wasm-hello-${protocol}`)).toBe(
          `wasm-hello-${protocol}`,
        );
        expect(await primary.invoke("Add", 19, 23)).toBe(42);

        await expect(
          primary.invoke("ThrowHubException", "wasm-hub-error"),
        ).rejects.toThrow(/wasm-hub-error/);

        await peer.invoke("JoinGroup", `wasm-room-${protocol}`);
        await primary.invoke("SendToGroup", `wasm-room-${protocol}`, "hello-wasm-group");
        expect(await groupPromise).toEqual([`wasm-room-${protocol}`, "hello-wasm-group"]);

        await primary.invoke("BroadcastAll", `wasm-broadcast-${protocol}`);
        expect(await broadcastPromise).toBe(`wasm-broadcast-${protocol}`);

        const streamItems = await primary.stream("CounterStream", 5, 1).collect();
        expect(streamItems).toEqual([1, 2, 3, 4, 5]);
      } finally {
        await primary.stop();
        await peer.stop();
      }
    });

    it(`/test-auth Bearer token (${protocol})`, async () => {
      const auth = new BSignalRWasmClient(engine, `${serviceUrl}/test-auth`, {
        protocol,
        transport: "WebSockets",
        accessToken: "e2e-token",
      });
      await auth.start();
      try {
        expect(await auth.invoke("Echo", "wasm-auth-ok")).toBe("wasm-auth-ok");
      } finally {
        await auth.stop();
      }
    });
  }

  if (serverKind === "blood" || serverKind === "dotnet") {
    it(`Server-Sent Events and Long Polling transports against ${serverKind} server`, async () => {
      const sse = new BSignalRWasmClient(engine, `${serviceUrl}/test-no-websockets`, {
        protocol: "json",
        transport: "ServerSentEvents",
      });
      await sse.start();
      try {
        expect(await sse.invoke("Echo", "wasm-sse-ok")).toBe("wasm-sse-ok");
      } finally {
        await sse.stop();
      }

      const lp = new BSignalRWasmClient(engine, `${serviceUrl}/test-longpolling`, {
        protocol: "json",
        transport: "LongPolling",
      });
      await lp.start();
      try {
        expect(await lp.invoke("Add", 17, 25)).toBe(42);
      } finally {
        await lp.stop();
      }
    });
  }
});
