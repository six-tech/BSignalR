---
title: BSignalR
description: Native ASP.NET Core SignalR stack for Blood with zero unsafe code, capability-isolated workspace packages, JSON and MessagePack protocols, Sans-I/O server core, HTTP/1.1 host, client, and 2-stage codegen.
eyebrow: Full-stack SignalR for Blood
headline: SignalR protocol, server, client, and codegen in Blood.
lede: >-
  BSignalR ports dXn.SignalR v1.2.0 (e466ef53) to Blood 0.0.19 as a capability-isolated workspace
  targeting Native (Windows, macOS, Linux), Web/Browser WASM, iOS (Swift/XCFramework), Android
  (JNI), and Cloudflare Workers & SQLite Durable Objects. Keep wire codecs and the Sans-I/O server
  state machine pure at caps: [], isolate live HTTP/WebSocket networking behind service seams, and
  generate deterministic hub descriptors and typed proxies with bsignalr_gen.
install: |-
  blood pkg add github:six-tech/BSignalR@v1.2.3 --path pkg/bsignalr_client
facts:
  - { label: Blood, value: "0.0.19 (9 library packages)" }
  - { label: Targets, value: "Native, Web/WASM, iOS, Android, Cloudflare" }
  - { label: Capabilities, value: "caps: [] on protocol, msgpack, server, wasm, cf" }
  - { label: Protocols, value: "JSON (0x1E) and MessagePack (LEB128)" }
  - { label: Transports, value: "WebSockets, SSE, Long Polling" }
  - { label: Unsafe code, value: "none" }
  - { label: Repository, value: "six-tech/BSignalR" }
heroTitle: hub_protocol.blood
heroLang: blood
heroCode: |
  namespace bsignalr_protocol

  pub service HubProtocol {
      fn kind() -> HubProtocolKind
      fn transfer_format() -> TransferFormat
      fn encode(msg: HubMessage) -> Vec<u8> fails { ProtocolError }
      fn decode_frames(mut buf: std.bytes.Bytes) -> Vec<HubMessage> fails { ProtocolError }
  }

  pub fn encode_ping() -> Vec<u8> fails { ProtocolError } {
      provide { JsonHubProtocol } {
          HubProtocol.encode(.Ping)?
      }
  }
features:
  - title: Pure wire protocol packages
    text: "bsignalr_protocol (std-only) and bsignalr_msgpack (pkg/msgpack) stay at caps: [] with JSON 0x1E framing, 5-byte max LEB128 varints, handshake splitting, negotiate v0/v1, and stateful replay buffers."
    link: ./docs/client/hub-protocols.md
  - title: Native Blood client
    text: bsignalr_client pairs a closed ConnectionStatus lifecycle state machine with service ClientHandler callbacks, Channel<HubEvent> pull APIs, WebSockets, SSE, Long Polling, streaming, and reconnect.
    link: ./docs/client/getting-started.md
  - title: Sans-I/O server core
    text: "bsignalr_server stays strictly pure at caps: [] with ConnectionMachine, step_connection, hubs, SecureMap-backed groups, streams, client results, filters, auth policies, and test_support."
    link: ./docs/server/sans-io-and-parity.md
  - title: 2-stage codegen with bsignalr_gen
    text: Consume blood --json map --sig --docs and structured doc tags (/// @hub, /// @hub_method, /// @authorize, /// @hub_client) to emit deterministic *_gen.blood descriptors and typed proxies with --check drift verification.
    link: ./docs/server/codegen-and-typed-clients.md
  - title: Native HTTP/1.1 host
    text: "bsignalr_server_http runs WsServer over pkg/http Outcome.Upgrade Duplex streams plus SSE, Long Polling, /negotiate, and /refresh, using ListenOptions.reuse_port: false for Windows reliability."
    link: ./docs/server/transports-and-http-host.md
  - title: Multi-platform targets (WASM, iOS, Android, Cloudflare)
    text: Compile the same zero-unsafe Blood core to Browser WASM (bsignalr_client_wasm), iOS staticlibs & SwiftPM (bsignalr_client_cabi), Android JNI (tests/android-harness), and Cloudflare Workers & SQLite Durable Objects (bsignalr_cloudflare).
    link: ./docs/client/platforms.md
next:
  - { title: Client guide, text: "Install bsignalr_client, connect, invoke hubs, and receive callbacks.", link: ./docs/client/getting-started.md }
  - { title: Multi-platform guide, text: "Build and run BSignalR on Native, Web/WASM, iOS, Android, and Cloudflare Workers.", link: ./docs/client/platforms.md }
  - { title: Server guide, text: "Build hubs by hand or with bsignalr_gen and host them over HTTP/1.1.", link: ./docs/server/getting-started.md }
  - { title: Architecture, text: "Explore the workspace dependency DAG, capabilities, and service seams.", link: ./docs/project/architecture.md }
---

## One protocol contract, two wire formats

`bsignalr_protocol` defines the closed 9-variant `HubMessage` enum (`1..=9`), `CompletionOutcome`, `Handshake`, `NegotiateOutcome`, and `service HubProtocol`. Both `layer JsonHubProtocol` (`0x1E` record separator) and `bsignalr_msgpack.MessagePackHubProtocol` (unsigned 32-bit LEB128 varint prefix, max 5 bytes) satisfy the same `service` contract with `caps: []`.

```blood
let buf: std.bytes.Bytes = std.bytes.Bytes.new()
buf.push_str("{\"type\":6}\x1e")

provide { bsignalr_protocol.JsonHubProtocol } {
    let msgs: Vec<bsignalr_protocol.HubMessage> =
        bsignalr_protocol.HubProtocol.decode_frames(mut buf)?
    assert msgs.len() == 1
}
```

See [Hub protocols](./docs/client/hub-protocols.md) for framing invariants, `CompletionOutcome`, and `Close` error rules.

## Capability-isolated workspace

Instead of Cargo feature flags, BSignalR separates pure logic from live networking at the package boundary. Downstream code only grants network, clock, or filesystem authority to the packages that actually perform I/O.

```mermaid
flowchart TB
  Proto["bsignalr_protocol\ncaps: [] (std-only)"]
  MsgPack["bsignalr_msgpack\ncaps: [] (pkg/msgpack)"]
  Server["bsignalr_server\ncaps: [] (Sans-I/O core)"]
  Gen["bsignalr_gen\ncaps: Fs, Env, Process, Stdio"]
  Host["bsignalr_server_http\ncaps: Clock, Env, Fs, Net, Process, Random, Scheduler, Stdio"]
  Client["bsignalr_client\ncaps: Clock, Env, Fs, Net, Process, Random, Scheduler, Stdio"]

  Proto --> MsgPack
  Proto --> Server
  MsgPack --> Server
  Proto --> Gen
  Server --> Host
  Proto --> Host
  MsgPack --> Host
  Proto --> Client
  MsgPack --> Client
```

## Pure core plus explicit seams

- **Hand-writable first:** `HubBuilder`, `HubDescriptor`, `service ClientHandler`, and `Channel<HubEvent>` work directly without codegen.
- **Deterministic codegen second:** `bsignalr_gen` reads `blood --json map --sig --docs` and emits plain `*_gen.blood` source files targeting those exact public APIs.
- **Compile-time DI throughout:** `service`, `layer`, and `provide { ... }` replace `Arc<dyn Trait>` registries, `BoxFuture`, and stored capturing closures.

Read [Architecture](./docs/project/architecture.md), [Testing](./docs/project/testing.md), or [Releasing](./docs/project/releasing.md) for contributor and CI workflows.
