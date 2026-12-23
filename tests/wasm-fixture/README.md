# BSignalR Browser WASM Protocol Fixture

Standalone zero-`unsafe` Blood `0.0.19` package (`bsignalr_wasm_fixture`) compiled to `wasm32-unknown-unknown` (`--emit cdylib`). It stays **outside** the root `workspace.blood` because `ffi.symbols` and `@export` target WebAssembly cdylib builds rather than native workspace crates.

## Build

```powershell
blood build bsignalr_wasm_fixture --target wasm32-unknown-unknown --emit cdylib -o artifacts-temp/wasm-fixture/bsignalr_wasm_fixture.wasm
```

Run from `tests/wasm-fixture/` (or pass the package path from an isolated staging directory).

## Exports

- `bsignalr_wasm_protocol_version() -> u32`
- `bsignalr_wasm_is_json_ping(ptr, len) -> u32` (`{"type":6}\x1e`)
- `bsignalr_wasm_is_msgpack_ping(ptr, len) -> u32` (`[0x02, 0x91, 0x06]`)
- `bsignalr_wasm_find_record_separator(ptr, len) -> i32` (`0x1E`)
- `bsignalr_wasm_parse_varint_len(ptr, len) -> i32` (5-byte max LEB128, rejecting 5th byte `> 0x07`)
- `bsignalr_wasm_validate_handshake_json(ptr, len) -> u32`
- `bsignalr_wasm_encode_ping_json(ptr, len) -> u32`
- `bsignalr_wasm_encode_ping_msgpack(ptr, len) -> u32`

Slice parameters follow Blood's `@export` C/WASM ABI as `(ptr, size_t)` pairs with `--export-memory` enabled automatically by `--emit cdylib`.
