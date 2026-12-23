import cfWasm from "../build/worker/bsignalr_cf.wasm";
import { decodeMsgPack, encodeMsgPackFrame } from "./msgpack";

// Minimal ambient Cloudflare Workers / SQLite DO types so this file needs no extra @types dep.
interface SqlCursor {
  toArray(): Record<string, unknown>[];
}

interface SqlStorage {
  exec(query: string, ...bindings: unknown[]): SqlCursor;
}

interface DoStorage {
  sql: SqlStorage;
  getAlarm(): Promise<number | null>;
  setAlarm(scheduledTime: number | Date): Promise<void>;
  deleteAlarm(): Promise<void>;
}

interface HibernationState {
  storage: DoStorage;
  acceptWebSocket(ws: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): WebSocket[];
  getTags(ws: WebSocket): string[];
  setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void;
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}

interface DoStub {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

interface DoId {
  toString(): string;
}

interface DoNamespace {
  idFromName(name: string): DoId;
  get(id: DoId): DoStub;
}

export interface Env {
  SIGNALR_HUB: DoNamespace;
  SIGNALR_COORDINATOR: DoNamespace;
}

interface CfWasmExports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc: (size: number, align: number) => number;
  blood_free: (ptr: number, size: number) => void;
  is_internal_dispatch_path: (ptr: number, len: number) => number;
  is_msgpack_ping: (ptr: number, len: number) => number;
  is_json_ping: (ptr: number, len: number) => number;
  is_attachment_within_limit: (size: number) => number;
  needs_attachment_spill: (size: number) => number;
  is_valid_ws_tag_count: (count: number) => number;
  is_valid_ws_tag_len: (len: number) => number;
  compute_frame_record_end: (ptr: number, len: number) => number;
  parse_varint_len: (ptr: number, len: number) => number;
  parse_varint_header_len: (ptr: number, len: number) => number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

const RS = "\u001e";
const JSON_PING = `{"type":6}${RS}`;
const MSGPACK_PING = new Uint8Array([0x02, 0x91, 0x06]);
const SIGNING_SECRET = "bsignalr-cloudflare-e2e-fixture-secret-key";
const E2E_TOKEN = "e2e-token";
const E2E_USER = "e2e-user";
const E2E_PASSWORD = "e2e-password";
const E2E_BEARER_USER = "e2e-bearer";
const HANDSHAKE_TIMEOUT_MS = 15_000;
const KNOWN_SHARDS = ["test", "test-connected", "test-auth", "default"];

// Instantiate the compiled Blood 0.0.19 WASM module once per isolate.
const wasmInstance = new WebAssembly.Instance(cfWasm, {});
const wasmExports = wasmInstance.exports as unknown as CfWasmExports;
if (typeof wasmExports.__wasm_call_ctors === "function") {
  wasmExports.__wasm_call_ctors();
}

function withWasmBytes<T>(data: Uint8Array, fn: (ptr: number, len: number) => T): T {
  if (data.byteLength === 0) {
    return fn(0, 0);
  }
  const ptr = wasmExports.blood_alloc(data.byteLength, 16) >>> 0;
  if (ptr === 0) {
    throw new Error("Blood WASM blood_alloc returned null");
  }
  try {
    // Always re-create view from memory.buffer in case allocator grew linear memory.
    new Uint8Array(wasmExports.memory.buffer, ptr, data.byteLength).set(data);
    return fn(ptr, data.byteLength);
  } finally {
    wasmExports.blood_free(ptr, data.byteLength);
  }
}

export const bsignalrEdgeWasm = {
  exports: [
    "is_internal_dispatch_path",
    "is_msgpack_ping",
    "is_json_ping",
    "is_attachment_within_limit",
    "needs_attachment_spill",
    "is_valid_ws_tag_count",
    "is_valid_ws_tag_len",
    "compute_frame_record_end",
    "parse_varint_len",
    "parse_varint_header_len",
  ],
  isInternalDispatchPath(path: string): boolean {
    return withWasmBytes(
      textEncoder.encode(path),
      (ptr, len) => (wasmExports.is_internal_dispatch_path(ptr, len) >>> 0) === 1,
    );
  },
  isMsgpackPing(frame: Uint8Array): boolean {
    return withWasmBytes(
      frame,
      (ptr, len) => (wasmExports.is_msgpack_ping(ptr, len) >>> 0) === 1,
    );
  },
  isJsonPing(frame: Uint8Array): boolean {
    return withWasmBytes(
      frame,
      (ptr, len) => (wasmExports.is_json_ping(ptr, len) >>> 0) === 1,
    );
  },
  isAttachmentWithinLimit(size: number): boolean {
    return (wasmExports.is_attachment_within_limit(size >>> 0) >>> 0) === 1;
  },
  needsAttachmentSpill(size: number): boolean {
    return (wasmExports.needs_attachment_spill(size >>> 0) >>> 0) === 1;
  },
  isValidWsTagCount(count: number): boolean {
    return (wasmExports.is_valid_ws_tag_count(count >>> 0) >>> 0) === 1;
  },
  isValidWsTagLen(len: number): boolean {
    return (wasmExports.is_valid_ws_tag_len(len >>> 0) >>> 0) === 1;
  },
  computeFrameRecordEnd(data: Uint8Array): number {
    return withWasmBytes(data, (ptr, len) => wasmExports.compute_frame_record_end(ptr, len));
  },
  parseVarintLen(data: Uint8Array): number {
    return withWasmBytes(data, (ptr, len) => wasmExports.parse_varint_len(ptr, len));
  },
  parseVarintHeaderLen(data: Uint8Array): number {
    return withWasmBytes(data, (ptr, len) => wasmExports.parse_varint_header_len(ptr, len));
  },
};

// ================================================================================================
// Stateless HMAC-SHA256 connection token signing via Web Crypto
// ================================================================================================

interface TokenClaims {
  cid: string;
  hub: string;
  uid?: string;
  authType?: string;
  authSource?: string;
  iat: number;
}

interface AuthResult {
  ok: boolean;
  userId?: string;
  authType?: string;
  authSource?: string;
  accessToken?: string;
  reason?: string;
}

let cachedHmacKey: Promise<CryptoKey> | null = null;

function getHmacKey(): Promise<CryptoKey> {
  if (!cachedHmacKey) {
    cachedHmacKey = crypto.subtle.importKey(
      "raw",
      textEncoder.encode(SIGNING_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
  }
  return cachedHmacKey;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function signConnectionToken(claims: TokenClaims): Promise<string> {
  const payload = base64UrlEncode(textEncoder.encode(JSON.stringify(claims)));
  const key = await getHmacKey();
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, textEncoder.encode(payload)));
  return `${payload}.${base64UrlEncode(sig)}`;
}

async function verifyConnectionToken(token: string): Promise<TokenClaims | null> {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot >= token.length - 1) return null;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  try {
    const key = await getHmacKey();
    const sigBytes = base64UrlDecode(sigB64);
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      textEncoder.encode(payloadB64),
    );
    if (!ok) return null;
    const claims = JSON.parse(textDecoder.decode(base64UrlDecode(payloadB64))) as TokenClaims;
    return typeof claims.cid === "string" && claims.cid.length > 0 ? claims : null;
  } catch {
    return null;
  }
}

function generateConnectionId(): string {
  const raw = new Uint8Array(16);
  crypto.getRandomValues(raw);
  return base64UrlEncode(raw);
}

// ================================================================================================
// CORS, Routing & Auth
// ================================================================================================

function applyCors(req: Request, headers: Headers): void {
  const origin = req.headers.get("origin");
  if (origin) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-credentials", "true");
    headers.set("vary", "Origin");
  } else {
    headers.set("access-control-allow-origin", "*");
  }
  headers.set(
    "access-control-allow-headers",
    "authorization, content-type, x-requested-with, x-signalr-user-agent",
  );
  headers.set("access-control-allow-methods", "GET, POST, OPTIONS, DELETE");
}

function jsonResponse(req: Request, body: unknown, status = 200): Response {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8" });
  applyCors(req, headers);
  return new Response(JSON.stringify(body), { status, headers });
}

function textResponse(req: Request, body: string, status = 200): Response {
  const headers = new Headers({ "content-type": "text/plain; charset=utf-8" });
  applyCors(req, headers);
  return new Response(body, { status, headers });
}

function authenticateRequest(req: Request, url: URL): AuthResult {
  const auth = req.headers.get("authorization");
  if (auth) {
    if (auth.toLowerCase().startsWith("basic ")) {
      try {
        const decoded = atob(auth.slice(6).trim());
        if (decoded === `${E2E_USER}:${E2E_PASSWORD}`) {
          return { ok: true, userId: E2E_USER, authType: "Basic", authSource: "header" };
        }
        return { ok: false, reason: "Invalid Basic credentials" };
      } catch {
        return { ok: false, reason: "Malformed Basic header" };
      }
    }
    if (auth.toLowerCase().startsWith("bearer ")) {
      const token = auth.slice(7).trim();
      if (token === E2E_TOKEN) {
        return {
          ok: true,
          userId: E2E_BEARER_USER,
          authType: "Bearer",
          authSource: "header",
          accessToken: token,
        };
      }
      return { ok: false, reason: "Invalid bearer token" };
    }
  }
  const queryToken = url.searchParams.get("access_token");
  if (queryToken !== null) {
    if (queryToken === E2E_TOKEN) {
      return {
        ok: true,
        userId: E2E_BEARER_USER,
        authType: "Bearer",
        authSource: "access_token",
        accessToken: queryToken,
      };
    }
    return { ok: false, reason: "Invalid access_token" };
  }
  return { ok: false, reason: "Missing credentials" };
}

interface HubRoute {
  shard: string;
  hubPath: string;
  requireAuth: boolean;
  isNegotiate: boolean;
  isSharded: boolean;
}

function matchHubRoute(pathname: string): HubRoute | null {
  const trimmed = pathname.endsWith("/") && pathname.length > 1 ? pathname.slice(0, -1) : pathname;
  const isNegotiate = trimmed.endsWith("/negotiate");
  const base = isNegotiate ? trimmed.slice(0, -"/negotiate".length) || "/" : trimmed;

  if (base === "/test-connected") {
    return { shard: "test-connected", hubPath: base, requireAuth: false, isNegotiate, isSharded: false };
  }
  if (base === "/test-auth") {
    return { shard: "test-auth", hubPath: base, requireAuth: true, isNegotiate, isSharded: false };
  }
  if (base === "/test") {
    return { shard: "test", hubPath: base, requireAuth: false, isNegotiate, isSharded: false };
  }
  if (base.startsWith("/hubs/sharded/")) {
    const rest = base.slice("/hubs/sharded/".length);
    const shard = rest.split("/")[0] || "default";
    return { shard, hubPath: base, requireAuth: false, isNegotiate, isSharded: true };
  }
  return null;
}

// ================================================================================================
// Shared Hub Protocol Helpers
// ================================================================================================

type ProtocolKind = "json" | "messagepack";

interface ConnectionSnapshot {
  connectionId: string;
  userId: string | null;
  authType: string | null;
  authSource: string | null;
  accessToken: string | null;
  hubPath: string;
  shard: string;
  protocol: ProtocolKind | null;
  handshakeDone: boolean;
  itemsSpilled: boolean;
  items: Record<string, string>;
}

interface TestEntity {
  number: number;
  text: string;
}

interface ComplexEntity {
  entity_id: number;
  display_name: string;
  tags: string[];
  nested?: TestEntity | null;
  optional_note?: string | null;
}

interface DispatchCommand {
  action: "send_all" | "send_group" | "send_user" | "send_connection";
  target: string;
  args: unknown[];
  group?: string;
  user?: string;
  connectionId?: string;
}

interface CoordinatorCommand {
  action: "register_shard" | "group_add" | "group_remove" | "send_all" | "send_group" | "send_user" | "send_connection";
  shard?: string;
  group?: string;
  user?: string;
  connectionId?: string;
  target?: string;
  args?: unknown[];
}

function encodeInvocation(protocol: ProtocolKind, target: string, args: unknown[], invocationId: string | null = null): string | Uint8Array {
  if (protocol === "messagepack") {
    return encodeMsgPackFrame([1, {}, invocationId, target, args]);
  }
  const msg: Record<string, unknown> = { type: 1, target, arguments: args };
  if (invocationId !== null) {
    msg.invocationId = invocationId;
  }
  return `${JSON.stringify(msg)}${RS}`;
}

function encodeStreamItem(protocol: ProtocolKind, invocationId: string, item: unknown): string | Uint8Array {
  if (protocol === "messagepack") {
    return encodeMsgPackFrame([2, {}, invocationId, item]);
  }
  return `${JSON.stringify({ type: 2, invocationId, item })}${RS}`;
}

function encodeCompletionVoid(protocol: ProtocolKind, invocationId: string): string | Uint8Array {
  if (protocol === "messagepack") {
    return encodeMsgPackFrame([3, {}, invocationId, 2]);
  }
  return `${JSON.stringify({ type: 3, invocationId })}${RS}`;
}

function encodeCompletionResult(protocol: ProtocolKind, invocationId: string, result: unknown): string | Uint8Array {
  if (protocol === "messagepack") {
    return encodeMsgPackFrame([3, {}, invocationId, 3, result]);
  }
  return `${JSON.stringify({ type: 3, invocationId, result })}${RS}`;
}

function encodeCompletionError(protocol: ProtocolKind, invocationId: string, error: string): string | Uint8Array {
  if (protocol === "messagepack") {
    // 0x95 5-element error completion format matching SignalR spec.
    return encodeMsgPackFrame([3, {}, invocationId, 1, error]);
  }
  return `${JSON.stringify({ type: 3, invocationId, error })}${RS}`;
}

function buildImmutableTags(connectionId: string, userId: string | null): string[] {
  const tags = [`cid:${connectionId}`];
  if (userId) {
    tags.push(`uid:${userId}`);
  }
  if (!bsignalrEdgeWasm.isValidWsTagCount(tags.length)) {
    throw new Error(`WebSocket tag count ${tags.length} exceeds Cloudflare limit`);
  }
  for (const tag of tags) {
    if (!bsignalrEdgeWasm.isValidWsTagLen(textEncoder.encode(tag).byteLength)) {
      throw new Error(`WebSocket tag '${tag}' exceeds Cloudflare 256-byte limit`);
    }
  }
  return tags;
}

function splitJsonRecords(raw: string): { records: string[]; remainder: string } {
  const bytes = textEncoder.encode(raw);
  const records: string[] = [];
  let start = 0;
  while (start < bytes.byteLength) {
    const slice = bytes.subarray(start);
    const sep = bsignalrEdgeWasm.computeFrameRecordEnd(slice);
    if (sep < 0) {
      break;
    }
    records.push(textDecoder.decode(slice.subarray(0, sep)));
    start += sep + 1;
  }
  return {
    records,
    remainder: start < bytes.byteLength ? textDecoder.decode(bytes.subarray(start)) : "",
  };
}

function splitMsgPackFrames(data: Uint8Array): Uint8Array[] {
  const payloads: Uint8Array[] = [];
  let offset = 0;
  while (offset < data.byteLength) {
    const view = data.subarray(offset);
    const headerLen = bsignalrEdgeWasm.parseVarintHeaderLen(view);
    const bodyLen = bsignalrEdgeWasm.parseVarintLen(view);
    if (headerLen === -1 || bodyLen === -1) {
      break;
    }
    if (headerLen < 0 || bodyLen < 0) {
      throw new Error("Invalid SignalR MessagePack varint length prefix");
    }
    if (offset + headerLen + bodyLen > data.byteLength) {
      break;
    }
    payloads.push(data.subarray(offset + headerLen, offset + headerLen + bodyLen));
    offset += headerLen + bodyLen;
  }
  return payloads;
}

function extractClientResultMessage(msg: unknown): {
  kind: "error" | "void" | "result";
  value: unknown;
} {
  if (Array.isArray(msg)) {
    const resultKind = Number(msg[3] ?? 2);
    if (resultKind === 1) return { kind: "error", value: String(msg[4] ?? "Client error") };
    if (resultKind === 3) return { kind: "result", value: msg[4] };
    return { kind: "void", value: null };
  }
  const obj = msg as Record<string, unknown>;
  if (typeof obj.error === "string") return { kind: "error", value: obj.error };
  if ("result" in obj) return { kind: "result", value: obj.result };
  return { kind: "void", value: null };
}

function sendSafe(ws: WebSocket, payload: string | Uint8Array): void {
  try {
    ws.send(payload);
  } catch {
    // Ignore closed sockets during fan-out.
  }
}

// ================================================================================================
// Public Edge Worker Fetch Entrypoint
// ================================================================================================

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const pathname = url.pathname;

    // 1. Strictly block public access to internal DO dispatch / coordinator paths (Blood WASM guard!).
    if (bsignalrEdgeWasm.isInternalDispatchPath(pathname)) {
      return textResponse(req, "Forbidden", 403);
    }

    if (req.method === "OPTIONS") {
      const headers = new Headers();
      applyCors(req, headers);
      return new Response(null, { status: 204, headers });
    }

    // 2. Health check.
    if (req.method === "GET" && pathname === "/health") {
      return jsonResponse(req, { status: "ready" });
    }

    // 3. Diagnostic endpoint exercising Blood WASM exports live inside workerd.
    if (req.method === "GET" && pathname === "/e2e/wasm-info") {
      return jsonResponse(req, {
        ok: true,
        exports: bsignalrEdgeWasm.exports,
        probes: {
          blocksDispatch: bsignalrEdgeWasm.isInternalDispatchPath("/__dispatch"),
          blocksCoordinator: bsignalrEdgeWasm.isInternalDispatchPath("/foo/__coordinator/"),
          allowsTest: !bsignalrEdgeWasm.isInternalDispatchPath("/test"),
          msgpackPing: bsignalrEdgeWasm.isMsgpackPing(MSGPACK_PING),
          jsonPing: bsignalrEdgeWasm.isJsonPing(textEncoder.encode(JSON_PING)),
          attach16k: bsignalrEdgeWasm.isAttachmentWithinLimit(16384),
          attachOver: !bsignalrEdgeWasm.isAttachmentWithinLimit(16385),
          spill12k: !bsignalrEdgeWasm.needsAttachmentSpill(12288),
          spillOver: bsignalrEdgeWasm.needsAttachmentSpill(12289),
          tags10: bsignalrEdgeWasm.isValidWsTagCount(10),
          tags11: !bsignalrEdgeWasm.isValidWsTagCount(11),
          tagLen256: bsignalrEdgeWasm.isValidWsTagLen(256),
          tagLen257: !bsignalrEdgeWasm.isValidWsTagLen(257),
          recordEnd: bsignalrEdgeWasm.computeFrameRecordEnd(textEncoder.encode(`{}${RS}`)),
          varintOk: bsignalrEdgeWasm.parseVarintLen(new Uint8Array([0x80, 0x01])),
          varint5bMax: bsignalrEdgeWasm.parseVarintLen(new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x07])),
          varint5bBad: bsignalrEdgeWasm.parseVarintLen(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x08])),
          varint6bBad: bsignalrEdgeWasm.parseVarintLen(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x01])),
        },
      });
    }

    // 4. Test state reset.
    if (req.method === "POST" && pathname === "/e2e/reset") {
      const coordStub = env.SIGNALR_COORDINATOR.get(env.SIGNALR_COORDINATOR.idFromName("default"));
      await coordStub.fetch("https://signalr.internal/__reset", { method: "POST" });
      await Promise.all(
        KNOWN_SHARDS.map((shard) =>
          env.SIGNALR_HUB.get(env.SIGNALR_HUB.idFromName(shard)).fetch(
            "https://signalr.internal/__reset",
            { method: "POST" },
          ),
        ),
      );
      return textResponse(req, "ok");
    }

    // 5. External HubContext broadcast endpoint (`POST /e2e/hub-context/broadcast`).
    if (req.method === "POST" && pathname === "/e2e/hub-context/broadcast") {
      const body = (await req.json()) as {
        shard?: string | null;
        global?: boolean;
        group?: string | null;
        user?: string | null;
        connectionId?: string | null;
        target?: string;
        method?: string;
        message?: unknown;
        args?: unknown[];
        arguments?: unknown[];
      };
      const target = body.method ?? body.target ?? "ReceiveBroadcast";
      const args =
        body.arguments && body.arguments.length > 0
          ? body.arguments
          : body.args && body.args.length > 0
            ? body.args
            : body.message !== undefined
              ? [body.message]
              : [];

      const action: DispatchCommand["action"] = body.group
        ? "send_group"
        : body.user
          ? "send_user"
          : body.connectionId
            ? "send_connection"
            : "send_all";

      if (!body.global && body.shard) {
        const stub = env.SIGNALR_HUB.get(env.SIGNALR_HUB.idFromName(body.shard));
        const res = await stub.fetch("https://signalr.internal/__dispatch", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action,
            target,
            args,
            group: body.group ?? undefined,
            user: body.user ?? undefined,
            connectionId: body.connectionId ?? undefined,
          } satisfies DispatchCommand),
        });
        return res.ok
          ? textResponse(req, "ok")
          : textResponse(req, await res.text(), res.status);
      }

      const coordStub = env.SIGNALR_COORDINATOR.get(env.SIGNALR_COORDINATOR.idFromName("default"));
      const res = await coordStub.fetch("https://signalr.internal/__dispatch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          target,
          args,
          group: body.group ?? undefined,
          user: body.user ?? undefined,
          connectionId: body.connectionId ?? undefined,
        } satisfies CoordinatorCommand),
      });
      return res.ok
        ? textResponse(req, "ok")
        : textResponse(req, await res.text(), res.status);
    }

    // 6. Hub negotiate & WebSocket upgrade routes.
    const route = matchHubRoute(pathname);
    if (!route) {
      return textResponse(req, "Not Found", 404);
    }

    if (route.isNegotiate) {
      if (req.method !== "POST") {
        return textResponse(req, "Method Not Allowed", 405);
      }
      let auth: AuthResult = { ok: true };
      if (route.requireAuth) {
        auth = authenticateRequest(req, url);
        if (!auth.ok) {
          return jsonResponse(req, { error: auth.reason ?? "Unauthorized" }, 401);
        }
      }
      const negotiateVersion = Number(url.searchParams.get("negotiateVersion") ?? "0");
      const connectionId = generateConnectionId();
      const claims: TokenClaims = {
        cid: connectionId,
        hub: route.hubPath,
        uid: auth.userId,
        authType: auth.authType,
        authSource: auth.authSource,
        iat: Date.now(),
      };
      const connectionToken = await signConnectionToken(claims);
      const responseBody =
        negotiateVersion >= 1
          ? {
              negotiateVersion: 1,
              connectionId,
              connectionToken,
              availableTransports: [
                { transport: "WebSockets", transferFormats: ["Text", "Binary"] },
              ],
            }
          : {
              connectionId: connectionToken,
              availableTransports: [
                { transport: "WebSockets", transferFormats: ["Text", "Binary"] },
              ],
            };
      return jsonResponse(req, responseBody, 200);
    }

    // WebSocket upgrade path.
    const upgradeHeader = req.headers.get("upgrade");
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
      return textResponse(req, "Expected WebSocket upgrade", 426);
    }

    let connectionId = generateConnectionId();
    let userId = "";
    let authType = "";
    let authSource = "";
    let accessToken = "";

    const tokenParam = url.searchParams.get("id");
    if (tokenParam) {
      const claims = await verifyConnectionToken(tokenParam);
      if (!claims) {
        return jsonResponse(req, { error: "Invalid connectionToken" }, 401);
      }
      connectionId = claims.cid;
      userId = claims.uid ?? "";
      authType = claims.authType ?? "";
      authSource = claims.authSource ?? "";
    }

    if (route.requireAuth) {
      const liveAuth = authenticateRequest(req, url);
      if (liveAuth.ok) {
        userId = liveAuth.userId ?? userId;
        authType = liveAuth.authType ?? authType;
        authSource = liveAuth.authSource ?? authSource;
        accessToken = liveAuth.accessToken ?? "";
      } else if (!userId) {
        return jsonResponse(req, { error: liveAuth.reason ?? "Unauthorized" }, 401);
      }
    }

    const forwardHeaders = new Headers(req.headers);
    forwardHeaders.set("x-bsignalr-cid", connectionId);
    forwardHeaders.set("x-bsignalr-hub", route.hubPath);
    forwardHeaders.set("x-bsignalr-shard", route.shard);
    if (userId) forwardHeaders.set("x-bsignalr-uid", userId);
    if (authType) forwardHeaders.set("x-bsignalr-auth-type", authType);
    if (authSource) forwardHeaders.set("x-bsignalr-auth-source", authSource);
    if (accessToken) forwardHeaders.set("x-bsignalr-access-token", accessToken);

    const stub = env.SIGNALR_HUB.get(env.SIGNALR_HUB.idFromName(route.shard));
    return stub.fetch(new Request(req.url, { method: "GET", headers: forwardHeaders }));
  },
};

// ================================================================================================
// SQLite-backed Hibernation-First SignalRHubDO
// ================================================================================================

export class SignalRHubDO {
  private readonly ctx: HibernationState;
  private readonly env: Env;

  constructor(ctx: HibernationState, env: Env) {
    this.ctx = ctx;
    this.env = env;

    // Register JSON Ping auto-response so idle heartbeats never wake the Durable Object.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(JSON_PING, JSON_PING));

    this.initSchema();
  }

  private initSchema(): void {
    const sql = this.ctx.storage.sql;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS signalr_groups (" +
        "group_name TEXT NOT NULL, " +
        "connection_id TEXT NOT NULL, " +
        "PRIMARY KEY (group_name, connection_id)) WITHOUT ROWID",
    );
    sql.exec(
      "CREATE INDEX IF NOT EXISTS idx_signalr_groups_conn ON signalr_groups (connection_id)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS signalr_connection_items (" +
        "connection_id TEXT NOT NULL, " +
        "item_key TEXT NOT NULL, " +
        "item_value TEXT NOT NULL, " +
        "PRIMARY KEY (connection_id, item_key)) WITHOUT ROWID",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS signalr_timers (" +
        "timer_id TEXT PRIMARY KEY, " +
        "kind TEXT NOT NULL, " +
        "connection_id TEXT NOT NULL, " +
        "fire_at_ms INTEGER NOT NULL, " +
        "payload BLOB NOT NULL)",
    );
    sql.exec(
      "CREATE INDEX IF NOT EXISTS idx_signalr_timers_fire ON signalr_timers (fire_at_ms)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS signalr_upload_streams (" +
        "connection_id TEXT NOT NULL, " +
        "stream_id TEXT NOT NULL, " +
        "seq INTEGER NOT NULL, " +
        "payload TEXT NOT NULL, " +
        "PRIMARY KEY (connection_id, stream_id, seq)) WITHOUT ROWID",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS signalr_pending_results (" +
        "invocation_id TEXT PRIMARY KEY, " +
        "connection_id TEXT NOT NULL, " +
        "origin_invocation_id TEXT NOT NULL, " +
        "expires_at_ms INTEGER NOT NULL)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS signalr_probes (" +
        "connection_id TEXT NOT NULL, " +
        "kind TEXT NOT NULL, " +
        "seq INTEGER NOT NULL, " +
        "value TEXT NOT NULL, " +
        "PRIMARY KEY (connection_id, kind, seq)) WITHOUT ROWID",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS signalr_meta (" +
        "key TEXT PRIMARY KEY, " +
        "value TEXT NOT NULL)",
    );
  }

  private getMeta(key: string): string | null {
    const rows = this.ctx.storage.sql
      .exec("SELECT value FROM signalr_meta WHERE key = ?", key)
      .toArray();
    return rows.length > 0 ? String(rows[0]!.value) : null;
  }

  private setMeta(key: string, value: string): void {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO signalr_meta (key, value) VALUES (?, ?)",
      key,
      value,
    );
  }

  private async ensureShardRegistered(shard: string): Promise<void> {
    if (this.getMeta("shard_registered") === shard) return;
    this.setMeta("shard_name", shard);
    this.setMeta("shard_registered", shard);
    const coordStub = this.env.SIGNALR_COORDINATOR.get(
      this.env.SIGNALR_COORDINATOR.idFromName("default"),
    );
    await coordStub.fetch("https://signalr.internal/__dispatch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "register_shard", shard } satisfies CoordinatorCommand),
    });
  }

  private saveSnapshot(ws: WebSocket, snapshot: ConnectionSnapshot): void {
    const serialized = JSON.stringify(snapshot);
    const byteLen = textEncoder.encode(serialized).byteLength;
    if (bsignalrEdgeWasm.needsAttachmentSpill(byteLen) && Object.keys(snapshot.items).length > 0) {
      const sql = this.ctx.storage.sql;
      for (const [k, v] of Object.entries(snapshot.items)) {
        sql.exec(
          "INSERT OR REPLACE INTO signalr_connection_items (connection_id, item_key, item_value) VALUES (?, ?, ?)",
          snapshot.connectionId,
          k,
          v,
        );
      }
      const slim: ConnectionSnapshot = { ...snapshot, itemsSpilled: true, items: {} };
      const slimBytes = textEncoder.encode(JSON.stringify(slim)).byteLength;
      if (!bsignalrEdgeWasm.isAttachmentWithinLimit(slimBytes)) {
        throw new Error(`Attachment still exceeds 16 KiB after spill (${slimBytes} bytes)`);
      }
      ws.serializeAttachment(slim);
      return;
    }
    if (!bsignalrEdgeWasm.isAttachmentWithinLimit(byteLen)) {
      throw new Error(`Attachment exceeds 16 KiB Cloudflare limit (${byteLen} bytes)`);
    }
    ws.serializeAttachment(snapshot);
  }

  private loadSnapshot(ws: WebSocket): ConnectionSnapshot | null {
    const raw = ws.deserializeAttachment() as ConnectionSnapshot | null;
    if (!raw) return null;
    if (raw.itemsSpilled) {
      const rows = this.ctx.storage.sql
        .exec(
          "SELECT item_key, item_value FROM signalr_connection_items WHERE connection_id = ?",
          raw.connectionId,
        )
        .toArray();
      const items: Record<string, string> = {};
      for (const row of rows) {
        items[String(row.item_key)] = String(row.item_value);
      }
      return { ...raw, items };
    }
    return raw;
  }

  private async scheduleTimer(
    timerId: string,
    kind: string,
    connectionId: string,
    fireAtMs: number,
    payload: string,
  ): Promise<void> {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO signalr_timers (timer_id, kind, connection_id, fire_at_ms, payload) VALUES (?, ?, ?, ?, ?)",
      timerId,
      kind,
      connectionId,
      fireAtMs,
      textEncoder.encode(payload),
    );
    const current = await this.ctx.storage.getAlarm();
    if (current === null || fireAtMs < current) {
      await this.ctx.storage.setAlarm(fireAtMs);
    }
  }

  private cancelTimer(timerId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM signalr_timers WHERE timer_id = ?", timerId);
  }

  private findWebSocketByConnectionId(connectionId: string): WebSocket | null {
    const sockets = this.ctx.getWebSockets(`cid:${connectionId}`);
    return sockets.length > 0 ? sockets[0]! : null;
  }

  private getProtocol(ws: WebSocket): ProtocolKind {
    const snap = ws.deserializeAttachment() as ConnectionSnapshot | null;
    return snap?.protocol === "messagepack" ? "messagepack" : "json";
  }

  private sendToSocket(ws: WebSocket, target: string, args: unknown[]): void {
    const snap = ws.deserializeAttachment() as ConnectionSnapshot | null;
    if (!snap?.handshakeDone) return;
    sendSafe(ws, encodeInvocation(snap.protocol ?? "json", target, args));
  }

  private handleDispatch(cmd: DispatchCommand): void {
    if (cmd.action === "send_all") {
      for (const ws of this.ctx.getWebSockets()) {
        this.sendToSocket(ws, cmd.target, cmd.args);
      }
      return;
    }
    if (cmd.action === "send_group" && cmd.group) {
      const rows = this.ctx.storage.sql
        .exec("SELECT connection_id FROM signalr_groups WHERE group_name = ?", cmd.group)
        .toArray();
      for (const row of rows) {
        const ws = this.findWebSocketByConnectionId(String(row.connection_id));
        if (ws) this.sendToSocket(ws, cmd.target, cmd.args);
      }
      return;
    }
    if (cmd.action === "send_user" && cmd.user) {
      for (const ws of this.ctx.getWebSockets(`uid:${cmd.user}`)) {
        this.sendToSocket(ws, cmd.target, cmd.args);
      }
      return;
    }
    if (cmd.action === "send_connection" && cmd.connectionId) {
      const ws = this.findWebSocketByConnectionId(cmd.connectionId);
      if (ws) this.sendToSocket(ws, cmd.target, cmd.args);
    }
  }

  private cleanupConnection(connectionId: string): void {
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM signalr_groups WHERE connection_id = ?", connectionId);
    sql.exec("DELETE FROM signalr_connection_items WHERE connection_id = ?", connectionId);
    sql.exec("DELETE FROM signalr_timers WHERE connection_id = ?", connectionId);
    sql.exec("DELETE FROM signalr_upload_streams WHERE connection_id = ?", connectionId);
    sql.exec("DELETE FROM signalr_pending_results WHERE connection_id = ?", connectionId);
    sql.exec("DELETE FROM signalr_probes WHERE connection_id = ?", connectionId);
  }

  private nextProbeSeq(connectionId: string, kind: string): number {
    const rows = this.ctx.storage.sql
      .exec(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM signalr_probes WHERE connection_id = ? AND kind = ?",
        connectionId,
        kind,
      )
      .toArray();
    return rows.length > 0 ? Number(rows[0]!.next_seq) : 1;
  }

  private appendProbe(connectionId: string, kind: string, value: string): void {
    const seq = this.nextProbeSeq(connectionId, kind);
    this.ctx.storage.sql.exec(
      "INSERT INTO signalr_probes (connection_id, kind, seq, value) VALUES (?, ?, ?, ?)",
      connectionId,
      kind,
      seq,
      value,
    );
  }

  private setSingleProbe(connectionId: string, kind: string, value: string): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM signalr_probes WHERE connection_id = ? AND kind = ?",
      connectionId,
      kind,
    );
    this.ctx.storage.sql.exec(
      "INSERT INTO signalr_probes (connection_id, kind, seq, value) VALUES (?, ?, 1, ?)",
      connectionId,
      kind,
      value,
    );
  }

  private getSingleProbe(connectionId: string, kind: string): string | null {
    const rows = this.ctx.storage.sql
      .exec(
        "SELECT value FROM signalr_probes WHERE connection_id = ? AND kind = ? ORDER BY seq DESC LIMIT 1",
        connectionId,
        kind,
      )
      .toArray();
    return rows.length > 0 ? String(rows[0]!.value) : null;
  }

  private async notifyCoordinatorGroup(
    action: "group_add" | "group_remove",
    group: string,
    shard: string,
  ): Promise<void> {
    const coordStub = this.env.SIGNALR_COORDINATOR.get(
      this.env.SIGNALR_COORDINATOR.idFromName("default"),
    );
    await coordStub.fetch("https://signalr.internal/__dispatch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, group, shard } satisfies CoordinatorCommand),
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/health") {
      return new Response("ok", { status: 200 });
    }
    if (req.method === "POST" && url.pathname === "/__dispatch") {
      const cmd = (await req.json()) as DispatchCommand;
      this.handleDispatch(cmd);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (req.method === "POST" && url.pathname === "/__reset") {
      const sql = this.ctx.storage.sql;
      sql.exec("DELETE FROM signalr_groups");
      sql.exec("DELETE FROM signalr_connection_items");
      sql.exec("DELETE FROM signalr_timers");
      sql.exec("DELETE FROM signalr_upload_streams");
      sql.exec("DELETE FROM signalr_pending_results");
      sql.exec("DELETE FROM signalr_probes");
      sql.exec("DELETE FROM signalr_meta");
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(1000, "reset");
        } catch {
          // ignore
        }
      }
      await this.ctx.storage.deleteAlarm();
      return new Response("ok", { status: 200 });
    }

    const connectionId = req.headers.get("x-bsignalr-cid") ?? generateConnectionId();
    const userId = req.headers.get("x-bsignalr-uid");
    const hubPath = req.headers.get("x-bsignalr-hub") ?? "/test";
    const shard = req.headers.get("x-bsignalr-shard") ?? "test";

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    const tags = buildImmutableTags(connectionId, userId);

    this.ctx.acceptWebSocket(server, tags);
    const snapshot: ConnectionSnapshot = {
      connectionId,
      userId,
      authType: req.headers.get("x-bsignalr-auth-type"),
      authSource: req.headers.get("x-bsignalr-auth-source"),
      accessToken: req.headers.get("x-bsignalr-access-token"),
      hubPath,
      shard,
      protocol: null,
      handshakeDone: false,
      itemsSpilled: false,
      items: {},
    };
    this.saveSnapshot(server, snapshot);
    await this.scheduleTimer(
      `hs:${connectionId}`,
      "handshake",
      connectionId,
      Date.now() + HANDSHAKE_TIMEOUT_MS,
      "",
    );
    await this.ensureShardRegistered(shard);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // 1. Zero-SQL MessagePack binary ping fast-path guarded by Blood WASM.
    if (message instanceof ArrayBuffer) {
      const rawBytes = new Uint8Array(message);
      if (bsignalrEdgeWasm.isMsgpackPing(rawBytes)) {
        sendSafe(ws, MSGPACK_PING);
        return;
      }
    } else if (bsignalrEdgeWasm.isJsonPing(textEncoder.encode(message))) {
      // Fallback in case auto-response did not intercept (e.g. direct tests).
      sendSafe(ws, JSON_PING);
      return;
    }

    const snapshot = this.loadSnapshot(ws);
    if (!snapshot) return;

    // 2. Complete SignalR handshake first using Blood WASM 0x1E record framing.
    let trailingBytes: Uint8Array | null = null;
    if (!snapshot.handshakeDone) {
      const rawStr =
        typeof message === "string" ? message : textDecoder.decode(new Uint8Array(message));
      const rawBytes = textEncoder.encode(rawStr);
      const sep = bsignalrEdgeWasm.computeFrameRecordEnd(rawBytes);
      if (sep < 0) return;

      const handshakeJson = textDecoder.decode(rawBytes.subarray(0, sep));
      let parsed: { protocol?: string; version?: number };
      try {
        parsed = JSON.parse(handshakeJson) as { protocol?: string; version?: number };
      } catch {
        sendSafe(ws, `${JSON.stringify({ error: "Invalid handshake JSON" })}${RS}`);
        ws.close(1002, "Invalid handshake");
        return;
      }

      if (parsed.protocol !== "json" && parsed.protocol !== "messagepack") {
        sendSafe(ws, `${JSON.stringify({ error: `Unsupported protocol '${parsed.protocol}'` })}${RS}`);
        ws.close(1002, "Unsupported protocol");
        return;
      }

      snapshot.protocol = parsed.protocol;
      snapshot.handshakeDone = true;
      this.saveSnapshot(ws, snapshot);
      this.cancelTimer(`hs:${snapshot.connectionId}`);
      sendSafe(ws, `{}${RS}`);

      if (snapshot.hubPath.startsWith("/test-connected")) {
        sendSafe(ws, encodeInvocation(snapshot.protocol, "connected", [snapshot.connectionId]));
      }

      if (sep + 1 < rawBytes.byteLength) {
        trailingBytes = rawBytes.subarray(sep + 1);
      } else {
        return;
      }
    }

    const protocol = snapshot.protocol ?? "json";
    if (protocol === "messagepack") {
      const bytes =
        trailingBytes ?? (message instanceof ArrayBuffer ? new Uint8Array(message) : textEncoder.encode(message));
      const frames = splitMsgPackFrames(bytes);
      for (const frame of frames) {
        await this.handleHubMessage(ws, snapshot, protocol, decodeMsgPack(frame));
      }
      return;
    }

    const text =
      trailingBytes !== null
        ? textDecoder.decode(trailingBytes)
        : typeof message === "string"
          ? message
          : textDecoder.decode(new Uint8Array(message));
    const { records } = splitJsonRecords(text);
    for (const record of records) {
      if (!record) continue;
      await this.handleHubMessage(ws, snapshot, protocol, JSON.parse(record));
    }
  }

  private async handleHubMessage(
    ws: WebSocket,
    snapshot: ConnectionSnapshot,
    protocol: ProtocolKind,
    decoded: unknown,
  ): Promise<void> {
    let type: number;
    let invocationId: string | null = null;
    let target = "";
    let args: unknown[] = [];
    let streamIds: string[] = [];
    let streamItem: unknown = undefined;

    if (Array.isArray(decoded)) {
      type = Number(decoded[0]);
      if (type === 6) {
        sendSafe(ws, MSGPACK_PING);
        return;
      }
      if (type === 1 || type === 4) {
        invocationId = decoded[2] !== null && decoded[2] !== undefined ? String(decoded[2]) : null;
        target = String(decoded[3] ?? "");
        args = Array.isArray(decoded[4]) ? decoded[4] : [];
        streamIds = Array.isArray(decoded[5]) ? decoded[5].map(String) : [];
      } else if (type === 2) {
        invocationId = String(decoded[2] ?? "");
        streamItem = decoded[3];
      } else if (type === 3) {
        invocationId = String(decoded[2] ?? "");
      } else if (type === 7) {
        ws.close(1000, "client close");
        return;
      } else {
        return;
      }
    } else {
      const obj = decoded as Record<string, unknown>;
      type = Number(obj.type);
      if (type === 6) {
        sendSafe(ws, JSON_PING);
        return;
      }
      if (type === 1 || type === 4) {
        invocationId =
          obj.invocationId !== null && obj.invocationId !== undefined
            ? String(obj.invocationId)
            : null;
        target = String(obj.target ?? "");
        args = Array.isArray(obj.arguments) ? obj.arguments : [];
        streamIds = Array.isArray(obj.streamIds) ? obj.streamIds.map(String) : [];
      } else if (type === 2) {
        invocationId = String(obj.invocationId ?? "");
        streamItem = obj.item;
      } else if (type === 3) {
        invocationId = String(obj.invocationId ?? "");
      } else if (type === 7) {
        ws.close(1000, "client close");
        return;
      } else {
        return;
      }
    }

    // Handle incoming client-to-server upload stream items.
    if (type === 2 && invocationId) {
      const seqRows = this.ctx.storage.sql
        .exec(
          "SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM signalr_upload_streams WHERE connection_id = ? AND stream_id = ?",
          snapshot.connectionId,
          invocationId,
        )
        .toArray();
      const seq = seqRows.length > 0 ? Number(seqRows[0]!.next_seq) : 1;
      this.ctx.storage.sql.exec(
        "INSERT INTO signalr_upload_streams (connection_id, stream_id, seq, payload) VALUES (?, ?, ?, ?)",
        snapshot.connectionId,
        invocationId,
        seq,
        JSON.stringify(streamItem),
      );
      return;
    }

    // Handle client completion: either completes an upload stream OR resolves a server RequestClientResult.
    if (type === 3 && invocationId) {
      const uploadRows = this.ctx.storage.sql
        .exec(
          "SELECT origin_invocation_id, connection_id FROM signalr_pending_results WHERE invocation_id = ?",
          invocationId,
        )
        .toArray();
      if (uploadRows.length > 0) {
        const originId = String(uploadRows[0]!.origin_invocation_id);
        this.ctx.storage.sql.exec(
          "DELETE FROM signalr_pending_results WHERE invocation_id = ?",
          invocationId,
        );
        if (originId.startsWith("upload:")) {
          const [, clientInvId, offsetStr] = originId.split(":");
          const offset = Number(offsetStr ?? "0");
          const items = this.ctx.storage.sql
            .exec(
              "SELECT payload FROM signalr_upload_streams WHERE connection_id = ? AND stream_id = ? ORDER BY seq ASC",
              snapshot.connectionId,
              invocationId,
            )
            .toArray();
          this.ctx.storage.sql.exec(
            "DELETE FROM signalr_upload_streams WHERE connection_id = ? AND stream_id = ?",
            snapshot.connectionId,
            invocationId,
          );
          const completion = extractClientResultMessage(decoded);
          if (completion.kind === "error") {
            this.setSingleProbe(snapshot.connectionId, "stream_outcome", `error:${completion.value}`);
            if (clientInvId) {
              sendSafe(ws, encodeCompletionError(protocol, clientInvId, String(completion.value)));
            }
            return;
          }
          let sum = offset;
          for (const row of items) {
            sum += Number(JSON.parse(String(row.payload)));
          }
          this.setSingleProbe(snapshot.connectionId, "stream_outcome", `completed:${sum}`);
          if (clientInvId) {
            sendSafe(ws, encodeCompletionResult(protocol, clientInvId, sum));
          }
          return;
        }

        // Server-to-client RequestClientResult completion.
        const outcome = extractClientResultMessage(decoded);
        if (outcome.kind === "error") {
          const errMsg = String(outcome.value);
          this.setSingleProbe(snapshot.connectionId, "client_result_error", errMsg);
          sendSafe(ws, encodeCompletionError(protocol, originId, errMsg));
        } else {
          if (typeof outcome.value === "number") {
            this.setSingleProbe(snapshot.connectionId, "client_result", String(outcome.value));
          }
          sendSafe(ws, encodeCompletionResult(protocol, originId, outcome.value));
        }
      }
      return;
    }

    // Handle StreamInvocation (type 4).
    if (type === 4 && invocationId) {
      await this.dispatchStreamInvocation(ws, protocol, invocationId, target, args);
      return;
    }

    // Handle Invocation (type 1).
    if (type === 1) {
      await this.dispatchInvocation(ws, snapshot, protocol, invocationId, target, args, streamIds);
    }
  }

  private async dispatchStreamInvocation(
    ws: WebSocket,
    protocol: ProtocolKind,
    invocationId: string,
    target: string,
    args: unknown[],
  ): Promise<void> {
    if (target === "CounterStream" || target === "OrderedSequence") {
      const count = Number(args[0] ?? 5);
      for (let i = 1; i <= count; i++) {
        sendSafe(ws, encodeStreamItem(protocol, invocationId, i));
      }
      sendSafe(ws, encodeCompletionVoid(protocol, invocationId));
      return;
    }
    if (target === "HundredEntities") {
      for (let i = 1; i <= 100; i++) {
        sendSafe(ws, encodeStreamItem(protocol, invocationId, { number: i, text: `test ${i}` }));
      }
      sendSafe(ws, encodeCompletionVoid(protocol, invocationId));
      return;
    }
    if (target === "FailingSequence") {
      const count = Number(args[0] ?? 5);
      const failAfter = Number(args[1] ?? 2);
      for (let i = 1; i <= count; i++) {
        if (i > failAfter) {
          sendSafe(
            ws,
            encodeCompletionError(
              protocol,
              invocationId,
              `FailingSequence failed after ${failAfter} items`,
            ),
          );
          return;
        }
        sendSafe(ws, encodeStreamItem(protocol, invocationId, i));
      }
      sendSafe(ws, encodeCompletionVoid(protocol, invocationId));
      return;
    }
    sendSafe(ws, encodeCompletionError(protocol, invocationId, `Unknown stream method '${target}'`));
  }

  private async dispatchInvocation(
    ws: WebSocket,
    snapshot: ConnectionSnapshot,
    protocol: ProtocolKind,
    invocationId: string | null,
    target: string,
    args: unknown[],
    streamIds: string[],
  ): Promise<void> {
    const replyVoid = () => {
      if (invocationId) sendSafe(ws, encodeCompletionVoid(protocol, invocationId));
    };
    const replyResult = (val: unknown) => {
      if (invocationId) sendSafe(ws, encodeCompletionResult(protocol, invocationId, val));
    };
    const replyError = (err: string) => {
      if (invocationId) sendSafe(ws, encodeCompletionError(protocol, invocationId, err));
    };

    try {
      switch (target) {
        case "Echo":
        case "EchoText":
          replyResult(args[0] ?? null);
          return;
        case "TextLength":
          replyResult(textEncoder.encode(String(args[0] ?? "")).byteLength);
          return;
        case "LargeText":
          replyResult("x".repeat(Number(args[0] ?? 0)));
          return;
        case "Add":
          replyResult(Number(args[0] ?? 0) + Number(args[1] ?? 0));
          return;
        case "ThrowHubException":
          replyError(String(args[0] ?? "Hub error"));
          return;
        case "ThrowError":
          replyError(String(args[0] ?? "Internal failure"));
          return;
        case "Fail":
          replyError(String(args[0] ?? "Failure"));
          return;
        case "ConnectionIdentity":
          replyResult(snapshot.connectionId);
          return;
        case "SingleEntity":
          replyResult({ number: 1, text: "test" } satisfies TestEntity);
          return;
        case "EchoComplex": {
          const entity = args[0] as ComplexEntity;
          replyResult({
            entity_id: Number(entity.entity_id) + 1,
            display_name: String(entity.display_name).toUpperCase(),
            tags: [...(entity.tags ?? []), "server"],
            nested: entity.nested
              ? { text: entity.nested.text, number: Number(entity.nested.number) * 2 }
              : null,
            optional_note: entity.optional_note ?? null,
          } satisfies ComplexEntity);
          return;
        }
        case "DescribeComplex": {
          const e = args[0] as ComplexEntity;
          const nested = e.nested ? `${e.nested.text}:${e.nested.number}` : ":";
          replyResult(
            `${e.entity_id}|${e.display_name}|${(e.tags ?? []).join(",")}|${nested}|${e.optional_note ?? "null"}`,
          );
          return;
        }
        case "PushEntity":
          replyResult(true);
          return;
        case "PushTwoEntities": {
          const e1 = args[0] as TestEntity;
          const e2 = args[1] as TestEntity;
          replyResult({ text: `${e1.text}_${e2.text}`, number: Number(e1.number) + Number(e2.number) });
          return;
        }
        case "VoidCall":
          this.appendProbe(snapshot.connectionId, "recorded", "void-call");
          replyVoid();
          return;
        case "Record":
          this.appendProbe(snapshot.connectionId, "recorded", String(args[0] ?? ""));
          replyVoid();
          return;
        case "RecordPair":
          this.appendProbe(snapshot.connectionId, "recorded", `${String(args[0] ?? "")}:${Number(args[1] ?? 0)}`);
          replyVoid();
          return;
        case "RecordedSends": {
          const rows = this.ctx.storage.sql
            .exec(
              "SELECT value FROM signalr_probes WHERE connection_id = ? AND kind = 'recorded' ORDER BY seq ASC",
              snapshot.connectionId,
            )
            .toArray();
          replyResult(rows.map((r) => String(r.value)));
          return;
        }
        case "JoinGroup": {
          const group = String(args[0] ?? "");
          const before = this.ctx.storage.sql
            .exec("SELECT COUNT(*) AS cnt FROM signalr_groups WHERE group_name = ?", group)
            .toArray();
          const hadAny = Number(before[0]?.cnt ?? 0) > 0;
          this.ctx.storage.sql.exec(
            "INSERT OR IGNORE INTO signalr_groups (group_name, connection_id) VALUES (?, ?)",
            group,
            snapshot.connectionId,
          );
          if (!hadAny) {
            await this.notifyCoordinatorGroup("group_add", group, snapshot.shard);
          }
          replyVoid();
          return;
        }
        case "LeaveGroup": {
          const group = String(args[0] ?? "");
          this.ctx.storage.sql.exec(
            "DELETE FROM signalr_groups WHERE group_name = ? AND connection_id = ?",
            group,
            snapshot.connectionId,
          );
          const after = this.ctx.storage.sql
            .exec("SELECT COUNT(*) AS cnt FROM signalr_groups WHERE group_name = ?", group)
            .toArray();
          if (Number(after[0]?.cnt ?? 0) === 0) {
            await this.notifyCoordinatorGroup("group_remove", group, snapshot.shard);
          }
          replyVoid();
          return;
        }
        case "SendToGroup": {
          const group = String(args[0] ?? "");
          if (args.length >= 3) {
            this.handleDispatch({
              action: "send_group",
              group,
              target: String(args[1]),
              args: args.slice(2),
            });
          } else {
            this.handleDispatch({
              action: "send_group",
              group,
              target: "ReceiveGroupMessage",
              args: [group, args[1] ?? ""],
            });
          }
          replyVoid();
          return;
        }
        case "BroadcastAll": {
          if (args.length >= 2) {
            this.handleDispatch({
              action: "send_all",
              target: String(args[0]),
              args: args.slice(1),
            });
          } else if (args.length === 1) {
            this.handleDispatch({
              action: "send_all",
              target: "ReceiveBroadcast",
              args: [args[0]],
            });
          }
          replyVoid();
          return;
        }
        case "SendToUser": {
          const user = String(args[0] ?? "");
          if (args.length >= 3) {
            this.handleDispatch({
              action: "send_user",
              user,
              target: String(args[1]),
              args: args.slice(2),
            });
          } else {
            this.handleDispatch({
              action: "send_user",
              user,
              target: "UserMessage",
              args: args.slice(1),
            });
          }
          replyVoid();
          return;
        }
        case "TriggerCallback":
          sendSafe(ws, encodeInvocation(protocol, String(args[0]), args.slice(1)));
          replyVoid();
          return;
        case "TriggerEntityCallback":
          sendSafe(
            ws,
            encodeInvocation(protocol, String(args[0]), [{ number: 1, text: "callback" }]),
          );
          replyVoid();
          return;
        case "TriggerMultiArgumentCallback":
          sendSafe(
            ws,
            encodeInvocation(protocol, String(args[0]), [
              "alpha",
              42,
              { text: "multi", number: 7 },
            ]),
          );
          replyVoid();
          return;
        case "TriggerOrderedCallbacks": {
          const cb = String(args[0]);
          const count = Number(args[1] ?? 0);
          for (let i = 1; i <= count; i++) {
            sendSafe(ws, encodeInvocation(protocol, cb, [i]));
          }
          replyVoid();
          return;
        }
        case "RequestClientResult": {
          if (!invocationId) return;
          const callback = String(args[0] ?? "");
          const value = args[1] ?? 0;
          const serverInvId = `cr-${generateConnectionId()}`;
          this.ctx.storage.sql.exec(
            "INSERT OR REPLACE INTO signalr_pending_results (invocation_id, connection_id, origin_invocation_id, expires_at_ms) VALUES (?, ?, ?, ?)",
            serverInvId,
            snapshot.connectionId,
            invocationId,
            Date.now() + 30_000,
          );
          sendSafe(ws, encodeInvocation(protocol, callback, [value], serverInvId));
          return;
        }
        case "ClientResult": {
          const stored = this.getSingleProbe(snapshot.connectionId, "client_result");
          replyResult(stored !== null ? Number(stored) : null);
          return;
        }
        case "TakeClientResultError": {
          const err = this.getSingleProbe(snapshot.connectionId, "client_result_error");
          this.ctx.storage.sql.exec(
            "DELETE FROM signalr_probes WHERE connection_id = ? AND kind = 'client_result_error'",
            snapshot.connectionId,
          );
          replyResult(err);
          return;
        }
        case "SumStream":
        case "SumChannel":
        case "SumWithOffset":
        case "ObserveStream": {
          if (!invocationId || streamIds.length === 0) {
            replyError(`${target} requires one upload streamId`);
            return;
          }
          const offset = target === "SumWithOffset" ? Number(args[0] ?? 0) : 0;
          this.ctx.storage.sql.exec(
            "INSERT OR REPLACE INTO signalr_pending_results (invocation_id, connection_id, origin_invocation_id, expires_at_ms) VALUES (?, ?, ?, ?)",
            streamIds[0]!,
            snapshot.connectionId,
            `upload:${invocationId}:${offset}`,
            Date.now() + 60_000,
          );
          return;
        }
        case "StreamOutcome":
          replyResult(this.getSingleProbe(snapshot.connectionId, "stream_outcome") ?? "none");
          return;
        case "AuthenticatedIdentity":
          replyResult(`${snapshot.authType ?? ""}:${snapshot.userId ?? ""}`);
          return;
        case "AuthenticationSource":
          replyResult(snapshot.authSource ?? "token-binding");
          return;
        case "AccessTokenProbe":
          replyResult(snapshot.accessToken ?? "");
          return;
        default:
          replyError(`Unknown hub method '${target}'`);
      }
    } catch (err) {
      replyError(err instanceof Error ? err.message : String(err));
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const snap = ws.deserializeAttachment() as ConnectionSnapshot | null;
    if (snap) {
      this.cleanupConnection(snap.connectionId);
    }
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const snap = ws.deserializeAttachment() as ConnectionSnapshot | null;
    if (snap) {
      this.cleanupConnection(snap.connectionId);
    }
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const expired = this.ctx.storage.sql
      .exec(
        "SELECT timer_id, kind, connection_id FROM signalr_timers WHERE fire_at_ms <= ? ORDER BY fire_at_ms ASC",
        now,
      )
      .toArray();
    for (const row of expired) {
      const timerId = String(row.timer_id);
      const kind = String(row.kind);
      const connId = String(row.connection_id);
      this.ctx.storage.sql.exec("DELETE FROM signalr_timers WHERE timer_id = ?", timerId);
      if (kind === "handshake") {
        const ws = this.findWebSocketByConnectionId(connId);
        if (ws) {
          const snap = ws.deserializeAttachment() as ConnectionSnapshot | null;
          if (snap && !snap.handshakeDone) {
            try {
              ws.close(1002, "Handshake timed out");
            } catch {
              // ignore
            }
          }
        }
      }
    }
    const nextRows = this.ctx.storage.sql
      .exec("SELECT MIN(fire_at_ms) AS next_fire FROM signalr_timers")
      .toArray();
    const nextFire = nextRows[0]?.next_fire;
    if (nextFire !== null && nextFire !== undefined) {
      await this.ctx.storage.setAlarm(Number(nextFire));
    }
  }
}

// ================================================================================================
// SQLite-backed SignalRCoordinatorDO (multi-shard directory & fan-out)
// ================================================================================================

export class SignalRCoordinatorDO {
  private readonly ctx: HibernationState;
  private readonly env: Env;

  constructor(ctx: HibernationState, env: Env) {
    this.ctx = ctx;
    this.env = env;
    const sql = this.ctx.storage.sql;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS signalr_shards (" +
        "shard_name TEXT PRIMARY KEY, " +
        "last_seen_ms INTEGER NOT NULL)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS signalr_shard_groups (" +
        "group_name TEXT NOT NULL, " +
        "shard_name TEXT NOT NULL, " +
        "PRIMARY KEY (group_name, shard_name)) WITHOUT ROWID",
    );
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/health") {
      return new Response("ok", { status: 200 });
    }
    if (req.method === "POST" && url.pathname === "/__reset") {
      this.ctx.storage.sql.exec("DELETE FROM signalr_shards");
      this.ctx.storage.sql.exec("DELETE FROM signalr_shard_groups");
      return new Response("ok", { status: 200 });
    }

    const cmd = (await req.json()) as CoordinatorCommand;
    const sql = this.ctx.storage.sql;

    if (cmd.action === "register_shard" && cmd.shard) {
      sql.exec(
        "INSERT OR REPLACE INTO signalr_shards (shard_name, last_seen_ms) VALUES (?, ?)",
        cmd.shard,
        Date.now(),
      );
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "content-type": "application/json" },
      });
    }
    if (cmd.action === "group_add" && cmd.group && cmd.shard) {
      sql.exec(
        "INSERT OR IGNORE INTO signalr_shard_groups (group_name, shard_name) VALUES (?, ?)",
        cmd.group,
        cmd.shard,
      );
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "content-type": "application/json" },
      });
    }
    if (cmd.action === "group_remove" && cmd.group && cmd.shard) {
      sql.exec(
        "DELETE FROM signalr_shard_groups WHERE group_name = ? AND shard_name = ?",
        cmd.group,
        cmd.shard,
      );
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "content-type": "application/json" },
      });
    }

    let targetShards: string[];
    if (cmd.action === "send_group" && cmd.group) {
      const rows = sql
        .exec("SELECT shard_name FROM signalr_shard_groups WHERE group_name = ?", cmd.group)
        .toArray();
      targetShards =
        rows.length > 0
          ? rows.map((r) => String(r.shard_name))
          : sql
              .exec("SELECT shard_name FROM signalr_shards")
              .toArray()
              .map((r) => String(r.shard_name));
    } else {
      targetShards = sql
        .exec("SELECT shard_name FROM signalr_shards")
        .toArray()
        .map((r) => String(r.shard_name));
    }

    const dispatchBody: DispatchCommand = {
      action: cmd.action as DispatchCommand["action"],
      target: cmd.target ?? "ReceiveBroadcast",
      args: cmd.args ?? [],
      group: cmd.group,
      user: cmd.user,
      connectionId: cmd.connectionId,
    };

    await Promise.all(
      targetShards.map((shard) =>
        this.env.SIGNALR_HUB.get(this.env.SIGNALR_HUB.idFromName(shard)).fetch(
          "https://signalr.internal/__dispatch",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(dispatchBody),
          },
        ),
      ),
    );

    return new Response(JSON.stringify({ ok: true, shards: targetShards.length }), {
      headers: { "content-type": "application/json" },
    });
  }
}
