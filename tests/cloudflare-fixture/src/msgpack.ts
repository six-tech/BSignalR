// Minimal, strict MessagePack encoder/decoder for ASP.NET Core SignalR Hub Protocol frames.
// Frame length prefixing/parsing is delegated to the Blood `bsignalr_cf.wasm` exports.

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

export function encodeVarint(value: number): Uint8Array {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v > 0) {
      b |= 0x80;
    }
    bytes.push(b);
  } while (v > 0);
  return new Uint8Array(bytes);
}

export function frameMessagePack(payload: Uint8Array): Uint8Array {
  const prefix = encodeVarint(payload.byteLength);
  const out = new Uint8Array(prefix.byteLength + payload.byteLength);
  out.set(prefix, 0);
  out.set(payload, prefix.byteLength);
  return out;
}

class Writer {
  private readonly chunks: number[] = [];

  writeU8(v: number): void {
    this.chunks.push(v & 0xff);
  }

  writeU16(v: number): void {
    this.chunks.push((v >>> 8) & 0xff, v & 0xff);
  }

  writeU32(v: number): void {
    this.chunks.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  }

  writeI32(v: number): void {
    this.writeU32(v | 0);
  }

  writeF64(v: number): void {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setFloat64(0, v, false);
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < 8; i++) {
      this.chunks.push(bytes[i]!);
    }
  }

  writeBytes(bytes: Uint8Array): void {
    for (let i = 0; i < bytes.byteLength; i++) {
      this.chunks.push(bytes[i]!);
    }
  }

  finish(): Uint8Array {
    return new Uint8Array(this.chunks);
  }
}

function writeValue(w: Writer, value: unknown): void {
  if (value === null || value === undefined) {
    w.writeU8(0xc0);
    return;
  }
  if (typeof value === "boolean") {
    w.writeU8(value ? 0xc3 : 0xc2);
    return;
  }
  if (typeof value === "number") {
    if (Number.isInteger(value)) {
      if (value >= 0 && value <= 0x7f) {
        w.writeU8(value);
        return;
      }
      if (value >= -32 && value < 0) {
        w.writeU8(value & 0xff);
        return;
      }
      if (value >= 0 && value <= 0xff) {
        w.writeU8(0xcc);
        w.writeU8(value);
        return;
      }
      if (value >= 0 && value <= 0xffff) {
        w.writeU8(0xcd);
        w.writeU16(value);
        return;
      }
      if (value >= 0 && value <= 0xffffffff) {
        w.writeU8(0xce);
        w.writeU32(value);
        return;
      }
      if (value >= -128 && value < 0) {
        w.writeU8(0xd0);
        w.writeU8(value & 0xff);
        return;
      }
      if (value >= -32768 && value < 0) {
        w.writeU8(0xd1);
        w.writeU16(value & 0xffff);
        return;
      }
      if (value >= -2147483648 && value <= 2147483647) {
        w.writeU8(0xd2);
        w.writeI32(value);
        return;
      }
    }
    w.writeU8(0xcb);
    w.writeF64(value);
    return;
  }
  if (typeof value === "string") {
    const encoded = textEncoder.encode(value);
    const len = encoded.byteLength;
    if (len <= 31) {
      w.writeU8(0xa0 | len);
    } else if (len <= 0xff) {
      w.writeU8(0xd9);
      w.writeU8(len);
    } else if (len <= 0xffff) {
      w.writeU8(0xda);
      w.writeU16(len);
    } else {
      w.writeU8(0xdb);
      w.writeU32(len);
    }
    w.writeBytes(encoded);
    return;
  }
  if (value instanceof Uint8Array) {
    const len = value.byteLength;
    if (len <= 0xff) {
      w.writeU8(0xc4);
      w.writeU8(len);
    } else if (len <= 0xffff) {
      w.writeU8(0xc5);
      w.writeU16(len);
    } else {
      w.writeU8(0xc6);
      w.writeU32(len);
    }
    w.writeBytes(value);
    return;
  }
  if (Array.isArray(value)) {
    const len = value.length;
    if (len <= 15) {
      w.writeU8(0x90 | len);
    } else if (len <= 0xffff) {
      w.writeU8(0xdc);
      w.writeU16(len);
    } else {
      w.writeU8(0xdd);
      w.writeU32(len);
    }
    for (const item of value) {
      writeValue(w, item);
    }
    return;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(
      ([, v]) => v !== undefined,
    );
    const len = entries.length;
    if (len <= 15) {
      w.writeU8(0x80 | len);
    } else if (len <= 0xffff) {
      w.writeU8(0xde);
      w.writeU16(len);
    } else {
      w.writeU8(0xdf);
      w.writeU32(len);
    }
    for (const [k, v] of entries) {
      writeValue(w, k);
      writeValue(w, v);
    }
    return;
  }
  w.writeU8(0xc0);
}

export function encodeMsgPack(value: unknown): Uint8Array {
  const w = new Writer();
  writeValue(w, value);
  return w.finish();
}

export function encodeMsgPackFrame(message: unknown): Uint8Array {
  return frameMessagePack(encodeMsgPack(message));
}

class Reader {
  private readonly view: DataView;
  private offset = 0;

  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  private ensure(count: number): void {
    if (this.offset + count > this.data.byteLength) {
      throw new Error("Unexpected EOF in MessagePack payload");
    }
  }

  u8(): number {
    this.ensure(1);
    return this.data[this.offset++]!;
  }

  i8(): number {
    this.ensure(1);
    const v = this.view.getInt8(this.offset);
    this.offset += 1;
    return v;
  }

  u16(): number {
    this.ensure(2);
    const v = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return v;
  }

  i16(): number {
    this.ensure(2);
    const v = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return v;
  }

  u32(): number {
    this.ensure(4);
    const v = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return v;
  }

  i32(): number {
    this.ensure(4);
    const v = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return v;
  }

  u64(): bigint {
    this.ensure(8);
    const v = this.view.getBigUint64(this.offset, false);
    this.offset += 8;
    return v;
  }

  i64(): bigint {
    this.ensure(8);
    const v = this.view.getBigInt64(this.offset, false);
    this.offset += 8;
    return v;
  }

  f32(): number {
    this.ensure(4);
    const v = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return v;
  }

  f64(): number {
    this.ensure(8);
    const v = this.view.getFloat64(this.offset, false);
    this.offset += 8;
    return v;
  }

  slice(len: number): Uint8Array {
    this.ensure(len);
    const out = this.data.subarray(this.offset, this.offset + len);
    this.offset += len;
    return out;
  }

  readStr(len: number): string {
    return textDecoder.decode(this.slice(len));
  }

  readArray(len: number): unknown[] {
    const out: unknown[] = [];
    for (let i = 0; i < len; i++) {
      out.push(this.readValue());
    }
    return out;
  }

  readMap(len: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (let i = 0; i < len; i++) {
      const k = this.readValue();
      const v = this.readValue();
      out[String(k)] = v;
    }
    return out;
  }

  readValue(): unknown {
    const b = this.u8();
    if (b <= 0x7f) return b;
    if (b >= 0xe0) return b - 256;
    if (b >= 0x80 && b <= 0x8f) return this.readMap(b & 0x0f);
    if (b >= 0x90 && b <= 0x9f) return this.readArray(b & 0x0f);
    if (b >= 0xa0 && b <= 0xbf) return this.readStr(b & 0x1f);

    switch (b) {
      case 0xc0:
        return null;
      case 0xc2:
        return false;
      case 0xc3:
        return true;
      case 0xc4:
        return this.slice(this.u8()).slice();
      case 0xc5:
        return this.slice(this.u16()).slice();
      case 0xc6:
        return this.slice(this.u32()).slice();
      case 0xca:
        return this.f32();
      case 0xcb:
        return this.f64();
      case 0xcc:
        return this.u8();
      case 0xcd:
        return this.u16();
      case 0xce:
        return this.u32();
      case 0xcf: {
        const v = this.u64();
        return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
      }
      case 0xd0:
        return this.i8();
      case 0xd1:
        return this.i16();
      case 0xd2:
        return this.i32();
      case 0xd3: {
        const v = this.i64();
        return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
          ? Number(v)
          : v.toString();
      }
      case 0xd9:
        return this.readStr(this.u8());
      case 0xda:
        return this.readStr(this.u16());
      case 0xdb:
        return this.readStr(this.u32());
      case 0xdc:
        return this.readArray(this.u16());
      case 0xdd:
        return this.readArray(this.u32());
      case 0xde:
        return this.readMap(this.u16());
      case 0xdf:
        return this.readMap(this.u32());
      default:
        throw new Error(`Unsupported MessagePack tag 0x${b.toString(16)}`);
    }
  }
}

export function decodeMsgPack(data: Uint8Array): unknown {
  return new Reader(data).readValue();
}
