// Dedicated module Worker verifying the compiled Blood `bsignalr_cf.wasm` runs without `window`.
self.onmessage = async ({ data }) => {
  try {
    const wasmUrl = data?.wasmUrl ?? "./bsignalr_cf.wasm";
    const response = await fetch(wasmUrl);
    const bytes = await response.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const e = instance.exports;
    if (typeof e.__wasm_call_ctors === "function") {
      e.__wasm_call_ctors();
    }
    const enc = new TextEncoder();
    const withBytes = (input, fn) => {
      const arr = typeof input === "string" ? enc.encode(input) : input;
      if (arr.byteLength === 0) return fn(0, 0);
      const ptr = e.blood_alloc(arr.byteLength, 16) >>> 0;
      if (!ptr) throw new Error("blood_alloc failed");
      try {
        new Uint8Array(e.memory.buffer, ptr, arr.byteLength).set(arr);
        return fn(ptr, arr.byteLength);
      } finally {
        e.blood_free(ptr, arr.byteLength);
      }
    };
    const ok =
      withBytes("/__dispatch", (p, l) => (e.is_internal_dispatch_path(p, l) >>> 0) === 1) &&
      withBytes("/test", (p, l) => (e.is_internal_dispatch_path(p, l) >>> 0) === 0) &&
      withBytes(new Uint8Array([0x02, 0x91, 0x06]), (p, l) => (e.is_msgpack_ping(p, l) >>> 0) === 1) &&
      withBytes('{"type":6}\u001e', (p, l) => (e.is_json_ping(p, l) >>> 0) === 1) &&
      withBytes(new Uint8Array([0x80, 0x01]), (p, l) => e.parse_varint_len(p, l) === 128);
    self.postMessage({ ok, exports: Object.keys(e) });
  } catch (error) {
    self.postMessage({ ok: false, error: String(error) });
  }
};
