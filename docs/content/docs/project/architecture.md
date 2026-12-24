---
title: Architecture
description: The capability-isolated Blood workspace (protocol, msgpack, server, server_http, client, cloudflare, client_wasm, client_cabi, gen), dependency DAG, service seams, and core invariants inherited from dXn.SignalR v1.2.0.
group: Project
order: 300
---

BSignalR ports `dXn.SignalR v1.2.0` (commit `e466ef53`) to Blood `0.0.19` as a capability-isolated multi-target workspace rooted at `workspace.blood`. Instead of Cargo `#[cfg(feature = "...")]` flags, optional capabilities, platform adapters (Browser WASM, iOS C-ABI, Android JNI, Cloudflare Workers), and host I/O are split into dedicated workspace packages so pure protocol and server logic stays at `caps: []`.

## Workspace DAG

```mermaid
flowchart TB
  Proto["bsignalr_protocol\ncaps: []"]
  MsgPack["bsignalr_msgpack\ncaps: []"]
  Server["bsignalr_server\ncaps: []"]
  Cf["bsignalr_cloudflare\ncaps: []"]
  Wasm["bsignalr_client_wasm\ncaps: []"]
  Gen["bsignalr_gen\ncaps: Fs, Env, Process, Stdio"]
  Host["bsignalr_server_http\ncaps: Clock, Env, Fs, Net, Process, Random, Scheduler, Stdio"]
  Client["bsignalr_client\ncaps: Clock, Env, Fs, Net, Process, Random, Scheduler, Stdio"]
  Cabi["bsignalr_client_cabi\niOS/Apple staticlib + Swift"]
  Android["bsignalr_android_harness\nAndroid JNI cdylib"]

  Proto --> MsgPack
  Proto --> Server
  MsgPack --> Server
  Proto --> Cf
  MsgPack --> Cf
  Proto --> Wasm
  MsgPack --> Wasm
  Proto --> Gen
  Server --> Host
  Proto --> Host
  MsgPack --> Host
  Proto --> Client
  MsgPack --> Client
  Client --> Cabi
  Client --> Android
```

| Package | Path | `caps` | Responsibility |
| --- | --- | --- | --- |
| `bsignalr_protocol` | `pkg/bsignalr_protocol` | `[]` | Wire types (`HubProtocolKind`, `TransferFormat`, `TransportKind`, `Transports`), `HubMessage` (`1..=9`), `CompletionOutcome`, `service HubProtocol`, `layer JsonHubProtocol`, `0x1E` framing, handshake split, `/negotiate` v0/v1, case-insensitive JSON remapping, `StatefulMessageBuffer`, `LivenessTracker`. |
| `bsignalr_msgpack` | `pkg/bsignalr_msgpack` | `[]` | MessagePack positional-array Hub Protocol (`1..=9`, `0x95` error completion), unsigned 32-bit LEB128 varint framing (max 5 bytes / `0x7fffffff`), `layer MessagePackHubProtocol`, iterative depth-safe marker skipping via `pkg/msgpack`. |
| `bsignalr_server` | `pkg/bsignalr_server` | `[]` | Sans-I/O `ConnectionMachine`, `step_connection`, `ConnectionSnapshot`, `HubBuilder`/`HubDescriptor`, `DefaultHubDispatcher`, `DefaultHubLifetimeManager`, `GroupStore` (`std.SecureMap.with_key`), `StreamTracker`, `ClientResultsManager`, `ServerMessageBuffer`, `HubFilter`, `ClaimsPrincipal`/policies, `test_support`. |
| `bsignalr_cloudflare` | `pkg/bsignalr_cloudflare` | `[]` | Cloudflare Workers & SQLite Durable Objects adapter (`wasm32-unknown-unknown` `--emit cdylib`, WebSocket hibernation, edge JSON ping auto-response, MsgPack ping fast-path, HMAC-SHA256 stateless `/negotiate`, multiplexed alarms, sharded coordinator). |
| `bsignalr_client_wasm` | `pkg/bsignalr_client_wasm` | `[]` | Browser WebAssembly (`wasm32-unknown-unknown` `--emit cdylib`) client protocol engine + JS transport bridge (`WebSocket`, `fetch`/SSE, `fetch`/Long Polling) for browsers, Web Workers, and Node 24. |
| `bsignalr_gen` | `pkg/bsignalr_gen` | `[.Fs, .Env, .Process, .Stdio]` | 2-stage codegen CLI consuming `blood --json map --sig --docs` and structured doc tags to validate hub rules and emit deterministic `*_gen.blood` hub descriptors, typed server-to-client proxies, and client callback dispatchers (`--check` drift mode). |
| `bsignalr_server_http` | `pkg/bsignalr_server_http` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Native HTTP/1.1 SignalR host over Blood `pkg/http` (`WsServer` over `Outcome.Upgrade` to `Duplex`, SSE, Long Polling, `/negotiate`, `/refresh`, `ListenOptions.reuse_port: false`). |
| `bsignalr_client` | `pkg/bsignalr_client` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Native SignalR client (`ClientLifecycle`, `service ClientHandler` + `Channel<HubEvent>`, `service ClientTransport`, WebSockets, SSE, Long Polling, streaming, automatic and stateful reconnect). |
| `bsignalr_client_cabi` | `pkg/bsignalr_client_cabi` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Zero-`unsafe` C-ABI & iOS/Apple staticlib (`ios-arm64`, `ios-sim-arm64`, `maccatalyst-arm64`, `--emit staticlib --emit-header`) with SwiftPM wrapper (`BSignalRClient`). |
| `bsignalr_android_harness` | `tests/android-harness` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Zero-`unsafe` Android native harness (`aarch64-linux-android` `--emit cdylib`) + NDK JNI shim for `tests/android-app`. |

Why `.Env` and `.Stdio` appear on `bsignalr_server_http` and `bsignalr_client`: Blood `0.0.19`'s `pkg/log` declares `caps: [.Clock, .Env, .Fs, .Stdio]`, and any package directly depending on `log` must reach those capabilities. Workspace `grants` in `workspace.blood` forward only transitive `http` TLS permissions (`["http", "tls"]` and `["http", "tls.io"]`).

## Three-tool Blood design

BSignalR applies Blood's idiomatic replacement for Rust traits, proc-macros, and dynamic registries:

1. **Hand-writable core APIs first:** Servers can be built directly with `HubBuilder` and `HubDescriptor`; clients can implement `service ClientHandler` or consume a typed `Channel<HubEvent>` pull loop without storing capturing closures.
2. **2-stage codegen second (`bsignalr_gen`):** Rather than compiler proc-macros, `bsignalr_gen` invokes or reads `blood --json map --sig --docs` (note: `--all` cannot be combined with `--sig --docs` in Blood `0.0.19`) and emits plain, reviewable `*_gen.blood` modules that call only public hand-writable APIs.
3. **Compile-time DI seams:** `service`, `layer`, and `provide { ... }` replace `Arc<dyn Trait>` registries, `BoxFuture`, and `Pin<Box<...>>` for `HubProtocol`, `ClockSource`, `FrameSink`, `GroupStore`, `TimerScheduler`, `HubAuthorizationService`, `HubLifetimeManager`, `HubFilter`, `ClientHandler`, and `ClientTransport`.

## Built-in Blood `0.0.19` reuses

- `std.json` (`Cursor`, `Value`, `Writer.raw`) for JSON Hub Protocol encoding and decoding.
- `pkg/msgpack` (`caps: []`) plus an iterative marker skipper for deeply nested payloads (including 100,000-level parity tests).
- `pkg/http` for HTTP/1.1 `Client`, `HttpStream`, `SseParser`, sans-I/O `WsClient`, `Exchange`/`BoundServer`/`Outcome.{Reply, Pull, Sse, Upgrade}` to `Duplex`, and RFC 6455 frame helpers.
- `pkg/schedule` (`caps: [.Clock]`) for reconnect backoff scheduling.
- `std.tasks` (`scope`, `fork`, `Tasks.Deterministic`, `SimClock`) for deterministic Sans-I/O server tests.
- `std.sync` (`Channel`, `Shared`, `Mutex`, `IoSlot`, `wait_any`) for concurrency and single-owner WebSocket loops.
- `std.SecureMap.with_key(SipKey)` for untrusted server keys (connection IDs, invocation IDs, group names) in pure `caps: []` packages where `std.SecureMap.new()` cannot access `Random`.

## Key architectural invariants

- **Handshake stays JSON + `0x1E`:** Even when negotiating MessagePack, the handshake frame is JSON terminated by `0x1E`. Initial read buffers may concatenate handshake and first hub message bytes, so the parser splits on `0x1E` first and forwards trailing bytes to the active protocol framer.
- **Closed wire state types:** `CompletionOutcome` is `Void | Value { value } | Error { message }` so simultaneous `result` and `error` cannot be constructed. `Close { error: .Some("") }` is treated as an error; only `.None` is clean.
- **Single-owner full-duplex WebSockets:** `WsConn` requires `mut` for both send and receive, and `Channel.recv` does not wake on `CancelToken`. Both `bsignalr_client` and `bsignalr_server_http` drive full-duplex WebSockets inside one single-owner loop multiplexing socket I/O, outbound channels, timers, and cancellation via `std.sync.IoSlot` + `std.sync.wait_any`.
- **Zero `unsafe` and explicit pure boundaries:** No `.blood` file uses `unsafe`, `let mut`, `as` casts, or `/* */` comments. `pkg/tls` and `pkg/http` stay isolated behind `service` transport seams and never leak into pure packages or public client configuration types.
- **No `str.clear()` in pure functions:** Pure code avoids `str.clear()` to keep Blood test caching sound and uses fresh strings or `std.bytes.Bytes` buffers instead.

## Excluded upstream components

BSignalR intentionally excludes only Windows SSPI/NTLM (`unsafe`), OS proxy/PAC JS execution (`unsafe` + Boa), and experimental HTTP/3 (`quinn`/`h3`) / HTTP/2 RFC 8441. Native desktop/server, Web/Browser WASM, iOS/Apple staticlibs, Android JNI, and Cloudflare Workers/Durable Objects are all supported. See [Platforms](../client/platforms.md) and [Limitations](../client/limitations.md) for details.
