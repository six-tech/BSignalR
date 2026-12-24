/**
 * BSignalR Browser / WebAssembly SignalR Client
 *
 * Drives the compiled Blood `bsignalr_client_wasm.wasm` protocol engine (`bsignalr_protocol` +
 * `bsignalr_msgpack`, zero `unsafe`) over native browser/Web-Worker/Node24 transports:
 *   - WebSockets (JSON & MessagePack)
 *   - Server-Sent Events (JSON)
 *   - Long Polling (JSON)
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export const PROTO_JSON = 0;
export const PROTO_MSGPACK = 1;

export class BSignalRWasmEngine {
  constructor(exports) {
    this.e = exports;
    if (typeof this.e.__wasm_call_ctors === "function") {
      this.e.__wasm_call_ctors();
    }
  }

  static async load(wasmBytesOrUrl) {
    let bytes;
    if (wasmBytesOrUrl instanceof ArrayBuffer || ArrayBuffer.isView(wasmBytesOrUrl)) {
      bytes = wasmBytesOrUrl;
    } else {
      const resp = await fetch(wasmBytesOrUrl);
      if (!resp.ok) throw new Error(`Failed to fetch WASM module: HTTP ${resp.status}`);
      bytes = await resp.arrayBuffer();
    }
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new BSignalRWasmEngine(instance.exports);
  }

  _alloc(len) {
    if (len === 0) return 0;
    const ptr = this.e.blood_alloc(len, 16) >>> 0;
    if (!ptr) throw new Error("WASM blood_alloc failed");
    return ptr;
  }

  _free(ptr, len) {
    if (ptr && len > 0) this.e.blood_free(ptr, len);
  }

  _writeBytes(input) {
    const arr = typeof input === "string" ? enc.encode(input) : input;
    const len = arr.byteLength;
    const ptr = this._alloc(len);
    if (len > 0) new Uint8Array(this.e.memory.buffer, ptr, len).set(arr);
    return { ptr, len };
  }

  _callWithOut(initialCap, invokeFn) {
    let cap = initialCap;
    for (let attempt = 0; attempt < 2; attempt++) {
      const outPtr = this._alloc(cap);
      try {
        const rc = invokeFn(outPtr, cap);
        if (rc >= 0) {
          return new Uint8Array(this.e.memory.buffer, outPtr, rc).slice();
        }
        if (rc < -1 && attempt === 0) {
          cap = -rc;
          continue;
        }
        throw new Error(`BSignalR WASM protocol error (code=${rc})`);
      } finally {
        this._free(outPtr, cap);
      }
    }
    throw new Error("BSignalR WASM buffer resize failed");
  }

  encodeHandshake(protoCode, version = 1) {
    return this._callWithOut(128, (p, c) => this.e.bsignalr_wasm_encode_handshake(protoCode, version, p, c));
  }

  parseHandshakeResponse(bytes) {
    const inp = this._writeBytes(bytes);
    const errCap = 256;
    const errPtr = this._alloc(errCap);
    try {
      const rc = this.e.bsignalr_wasm_parse_handshake_response(inp.ptr, inp.len, errPtr, errCap);
      if (rc === 0) return { complete: false, consumed: 0 };
      if (rc > 0) return { complete: true, consumed: rc };
      const errBytes = new Uint8Array(this.e.memory.buffer, errPtr, errCap);
      const nul = errBytes.indexOf(0);
      const msg = dec.decode(nul >= 0 ? errBytes.subarray(0, nul) : errBytes).trim();
      throw new Error(`SignalR handshake failed: ${msg || "invalid response"}`);
    } finally {
      this._free(inp.ptr, inp.len);
      this._free(errPtr, errCap);
    }
  }

  parseNegotiate(bytes) {
    const inp = this._writeBytes(bytes);
    try {
      const out = this._callWithOut(1024, (p, c) =>
        this.e.bsignalr_wasm_parse_negotiate(inp.ptr, inp.len, p, c),
      );
      return JSON.parse(dec.decode(out));
    } finally {
      this._free(inp.ptr, inp.len);
    }
  }

  splitRecord(protoCode, bytes) {
    const inp = this._writeBytes(bytes);
    try {
      return this.e.bsignalr_wasm_split_record(protoCode, inp.ptr, inp.len);
    } finally {
      this._free(inp.ptr, inp.len);
    }
  }

  encodeInvocation(protoCode, invId, target, args) {
    const idBuf = this._writeBytes(invId ?? "");
    const tgtBuf = this._writeBytes(target);
    const argsBuf = this._writeBytes(JSON.stringify(args ?? []));
    try {
      return this._callWithOut(512, (p, c) =>
        this.e.bsignalr_wasm_encode_invocation(
          protoCode,
          idBuf.ptr,
          idBuf.len,
          tgtBuf.ptr,
          tgtBuf.len,
          argsBuf.ptr,
          argsBuf.len,
          p,
          c,
        ),
      );
    } finally {
      this._free(idBuf.ptr, idBuf.len);
      this._free(tgtBuf.ptr, tgtBuf.len);
      this._free(argsBuf.ptr, argsBuf.len);
    }
  }

  encodeStreamInvocation(protoCode, invId, target, args) {
    const idBuf = this._writeBytes(invId);
    const tgtBuf = this._writeBytes(target);
    const argsBuf = this._writeBytes(JSON.stringify(args ?? []));
    try {
      return this._callWithOut(512, (p, c) =>
        this.e.bsignalr_wasm_encode_stream_invocation(
          protoCode,
          idBuf.ptr,
          idBuf.len,
          tgtBuf.ptr,
          tgtBuf.len,
          argsBuf.ptr,
          argsBuf.len,
          p,
          c,
        ),
      );
    } finally {
      this._free(idBuf.ptr, idBuf.len);
      this._free(tgtBuf.ptr, tgtBuf.len);
      this._free(argsBuf.ptr, argsBuf.len);
    }
  }

  encodePing(protoCode) {
    return this._callWithOut(32, (p, c) => this.e.bsignalr_wasm_encode_ping(protoCode, p, c));
  }

  encodeClose(protoCode, allowReconnect = false) {
    return this._callWithOut(64, (p, c) =>
      this.e.bsignalr_wasm_encode_close(protoCode, allowReconnect ? 1 : 0, p, c),
    );
  }

  decodeRecord(protoCode, recordBytes) {
    const inp = this._writeBytes(recordBytes);
    try {
      const out = this._callWithOut(1024, (p, c) =>
        this.e.bsignalr_wasm_decode_record(protoCode, inp.ptr, inp.len, p, c),
      );
      return JSON.parse(dec.decode(out));
    } finally {
      this._free(inp.ptr, inp.len);
    }
  }
}

function concatBytes(a, b) {
  if (a.byteLength === 0) return b;
  if (b.byteLength === 0) return a;
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

function appendQuery(url, key, val) {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}${encodeURIComponent(key)}=${encodeURIComponent(val)}`;
}

export class BSignalRWasmClient {
  constructor(engine, url, options = {}) {
    this.engine = engine;
    this.url = url.replace(/\/+$/, "");
    this.protocol = options.protocol === "messagepack" ? "messagepack" : "json";
    this.protoCode = this.protocol === "messagepack" ? PROTO_MSGPACK : PROTO_JSON;
    this.transport = options.transport ?? "WebSockets"; // "WebSockets" | "ServerSentEvents" | "LongPolling"
    this.skipNegotiation = options.skipNegotiation === true;
    this.accessToken = options.accessToken ?? null;
    this.headers = options.headers ?? {};

    this.connectionId = null;
    this.connectionToken = null;
    this.nextId = 1;
    this.pending = new Map();
    this.streams = new Map();
    this.handlers = new Map();
    this.rxBuf = new Uint8Array(0);
    this.handshakeDone = false;
    this._handshakeResolve = null;
    this._handshakeReject = null;
    this._ws = null;
    this._sseAbort = null;
    this._lpAbort = null;
    this._httpUrl = null;
    this._stopped = false;
  }

  on(target, fn) {
    const key = target.toLowerCase();
    const list = this.handlers.get(key) ?? [];
    list.push(fn);
    this.handlers.set(key, list);
  }

  _buildHeaders(extra = {}) {
    const h = { ...this.headers, ...extra };
    if (this.accessToken && !h.Authorization && !h.authorization) {
      h.Authorization = `Bearer ${this.accessToken}`;
    }
    return h;
  }

  async _negotiate(baseUrl, hops = 0) {
    if (hops > 5) throw new Error("Too many negotiate redirects");
    const negUrl = appendQuery(`${baseUrl}/negotiate`, "negotiateVersion", "1");
    const resp = await fetch(negUrl, { method: "POST", headers: this._buildHeaders() });
    if (!resp.ok) throw new Error(`Negotiate failed: HTTP ${resp.status}`);
    const body = new Uint8Array(await resp.arrayBuffer());
    const parsed = this.engine.parseNegotiate(body);
    if (parsed.kind === "error") throw new Error(parsed.error);
    if (parsed.kind === "redirect") {
      if (parsed.accessToken) this.accessToken = parsed.accessToken;
      return this._negotiate(parsed.url.replace(/\/+$/, ""), hops + 1);
    }
    return { baseUrl, parsed };
  }

  async start() {
    this._stopped = false;
    let baseUrl = this.url;
    if (this.skipNegotiation) {
      if (this.transport !== "WebSockets") {
        throw new Error("skipNegotiation is only supported with WebSockets");
      }
      this._httpUrl = baseUrl;
    } else {
      const neg = await this._negotiate(this.url);
      baseUrl = neg.baseUrl;
      this.connectionId = neg.parsed.connectionId;
      this.connectionToken = neg.parsed.connectionToken;
      this._httpUrl = appendQuery(baseUrl, "id", this.connectionToken);
    }

    const hsPromise = new Promise((resolve, reject) => {
      this._handshakeResolve = resolve;
      this._handshakeReject = reject;
    });

    if (this.transport === "WebSockets") {
      let wsUrl = this._httpUrl.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
      if (this.accessToken) wsUrl = appendQuery(wsUrl, "access_token", this.accessToken);
      await this._startWebSocket(wsUrl);
    } else if (this.transport === "ServerSentEvents") {
      if (this.protocol === "messagepack") {
        throw new Error("ServerSentEvents supports Text (json) protocol only");
      }
      await this._startSse();
    } else if (this.transport === "LongPolling") {
      await this._startLongPolling();
    } else {
      throw new Error(`Unsupported transport: ${this.transport}`);
    }

    const hsBytes = this.engine.encodeHandshake(this.protoCode, 1);
    await this._sendWire(hsBytes, true);
    await hsPromise;
  }

  async _startWebSocket(wsUrl) {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        this._ws = ws;
        resolve();
      };
      ws.onerror = () => reject(new Error("WebSocket connection error"));
      ws.onmessage = (ev) => {
        const chunk =
          typeof ev.data === "string"
            ? enc.encode(ev.data)
            : new Uint8Array(ev.data);
        this._onBytes(chunk);
      };
      ws.onclose = () => {
        this._failAll(new Error("WebSocket closed"));
      };
    });
  }

  async _startSse() {
    const controller = new AbortController();
    this._sseAbort = controller;
    const resp = await fetch(this._httpUrl, {
      method: "GET",
      headers: this._buildHeaders({ Accept: "text/event-stream" }),
      signal: controller.signal,
    });
    if (!resp.ok || !resp.body) throw new Error(`SSE connect failed: HTTP ${resp.status}`);
    const reader = resp.body.getReader();
    let buf = "";
    let dataLines = [];
    (async () => {
      try {
        while (!this._stopped) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf("\n")) >= 0) {
            let line = buf.slice(0, idx);
            buf = buf.slice(idx + 1);
            if (line.endsWith("\r")) line = line.slice(0, -1);
            if (line === "") {
              if (dataLines.length > 0) {
                const payload = dataLines.join("\n");
                dataLines = [];
                this._onBytes(enc.encode(payload));
              }
            } else if (line.startsWith("data:")) {
              let v = line.slice(5);
              if (v.startsWith(" ")) v = v.slice(1);
              dataLines.push(v);
            }
          }
        }
      } catch {
        // Closed or aborted.
      }
    })();
  }

  async _startLongPolling() {
    const controller = new AbortController();
    this._lpAbort = controller;
    // Initial empty 200 GET activates the server connection.
    const init = await fetch(this._httpUrl, {
      method: "GET",
      headers: this._buildHeaders(),
      signal: controller.signal,
    });
    if (!init.ok) throw new Error(`LongPolling init failed: HTTP ${init.status}`);
    const initBytes = new Uint8Array(await init.arrayBuffer());
    if (initBytes.byteLength > 0) this._onBytes(initBytes);
    (async () => {
      try {
        while (!this._stopped) {
          const resp = await fetch(this._httpUrl, {
            method: "GET",
            headers: this._buildHeaders(),
            signal: controller.signal,
          });
          if (resp.status === 204) break;
          if (!resp.ok) break;
          const bytes = new Uint8Array(await resp.arrayBuffer());
          if (bytes.byteLength > 0) this._onBytes(bytes);
        }
      } catch {
        // Closed or aborted.
      }
    })();
  }

  async _sendWire(bytes, forceText = false) {
    if (this._ws) {
      if (forceText || this.protocol === "json") {
        this._ws.send(dec.decode(bytes));
      } else {
        this._ws.send(bytes);
      }
      return;
    }
    const resp = await fetch(this._httpUrl, {
      method: "POST",
      headers: this._buildHeaders({ "Content-Type": "application/octet-stream" }),
      body: bytes,
    });
    if (!resp.ok) throw new Error(`HTTP POST send failed: HTTP ${resp.status}`);
  }

  _onBytes(chunk) {
    this.rxBuf = concatBytes(this.rxBuf, chunk);
    if (!this.handshakeDone) {
      try {
        const res = this.engine.parseHandshakeResponse(this.rxBuf);
        if (!res.complete) return;
        this.rxBuf = this.rxBuf.subarray(res.consumed);
        this.handshakeDone = true;
        this._handshakeResolve?.();
      } catch (err) {
        this._handshakeReject?.(err);
        return;
      }
    }
    while (this.rxBuf.byteLength > 0) {
      const recLen = this.engine.splitRecord(this.protoCode, this.rxBuf);
      if (recLen === 0) break;
      if (recLen < 0) {
        this._failAll(new Error("Malformed SignalR frame"));
        break;
      }
      const frame = this.rxBuf.subarray(0, recLen);
      this.rxBuf = this.rxBuf.subarray(recLen);
      const msg = this.engine.decodeRecord(this.protoCode, frame);
      this._dispatchMessage(msg);
    }
  }

  _dispatchMessage(msg) {
    switch (msg.type) {
      case 1: {
        const list = this.handlers.get((msg.target ?? "").toLowerCase()) ?? [];
        for (const fn of list) fn(...(msg.arguments ?? []));
        break;
      }
      case 2: {
        const st = this.streams.get(msg.invocationId);
        if (st) st.onItem(msg.item);
        break;
      }
      case 3: {
        const p = this.pending.get(msg.invocationId);
        if (p) {
          this.pending.delete(msg.invocationId);
          if (msg.error !== undefined) p.reject(new Error(msg.error));
          else p.resolve(msg.hasResult ? msg.result : undefined);
        }
        const st = this.streams.get(msg.invocationId);
        if (st) {
          this.streams.delete(msg.invocationId);
          if (msg.error !== undefined) st.onError(new Error(msg.error));
          else st.onComplete();
        }
        break;
      }
      case 6:
        break;
      case 7:
        this._failAll(new Error(msg.error ?? "Server closed connection"));
        break;
      default:
        break;
    }
  }

  _failAll(err) {
    if (!this.handshakeDone) this._handshakeReject?.(err);
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    for (const s of this.streams.values()) s.onError(err);
    this.streams.clear();
  }

  async invoke(target, ...args) {
    const id = String(this.nextId++);
    const wire = this.engine.encodeInvocation(this.protoCode, id, target, args);
    const promise = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    await this._sendWire(wire);
    return promise;
  }

  async send(target, ...args) {
    const wire = this.engine.encodeInvocation(this.protoCode, "", target, args);
    await this._sendWire(wire);
  }

  stream(target, ...args) {
    const id = String(this.nextId++);
    const wire = this.engine.encodeStreamInvocation(this.protoCode, id, target, args);
    const items = [];
    let finished = false;
    let streamErr = null;
    let notify = null;
    this.streams.set(id, {
      onItem: (v) => {
        items.push(v);
        notify?.();
      },
      onComplete: () => {
        finished = true;
        notify?.();
      },
      onError: (e) => {
        streamErr = e;
        finished = true;
        notify?.();
      },
    });
    const sent = this._sendWire(wire);
    return {
      async collect() {
        await sent;
        const out = [];
        while (true) {
          while (items.length > 0) out.push(items.shift());
          if (streamErr) throw streamErr;
          if (finished) return out;
          await new Promise((r) => {
            notify = r;
          });
          notify = null;
        }
      },
    };
  }

  async stop() {
    this._stopped = true;
    try {
      if (this._ws && this._ws.readyState === WebSocket.OPEN) {
        const closeWire = this.engine.encodeClose(this.protoCode, false);
        await this._sendWire(closeWire);
        this._ws.close(1000);
      } else if (this._httpUrl) {
        this._sseAbort?.abort();
        this._lpAbort?.abort();
        await fetch(this._httpUrl, { method: "DELETE", headers: this._buildHeaders() }).catch(() => {});
      }
    } catch {
      // Best-effort close.
    }
  }
}
