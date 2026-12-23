---
title: Get started
description: Add bsignalr_client to a Blood 0.0.19 package, grant its explicit capabilities, and connect to an ASP.NET Core or BSignalR hub.
group: Client
order: 10
---

`bsignalr_client` is the native Blood `0.0.19` client for ASP.NET Core SignalR hubs, including hubs hosted by [`bsignalr_server_http`](../server/getting-started.md). It supports JSON and MessagePack protocols, WebSockets, Server-Sent Events, Long Polling, bidirectional streaming, server callbacks with client results, and automatic or stateful reconnection with zero `unsafe` code.

## Install

BSignalR packages are consumed from Git tags rather than Cargo or crates.io:

```sh
blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/bsignalr_client
```

Or add the dependency in `package.blood`:

```blood
Dep {
    name: "bsignalr_client"
    source: .Git { url: "https://github.com/six-tech/BSignalR", tag: "v1.2.0", path: "pkg/bsignalr_client" }
}
```

Then run `blood pkg lock` and `blood pkg fetch`.

## Required capabilities

Unlike Cargo feature flags, Blood enforces authority through `Package.caps`:

| Package | `caps` | Why |
| --- | --- | --- |
| `bsignalr_protocol` | `[]` | Pure `std`-only wire types, JSON codec, framing, handshake, negotiate, stateful buffer, liveness. |
| `bsignalr_msgpack` | `[]` | Pure MessagePack codec using `pkg/msgpack`. |
| `bsignalr_client` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Live HTTP/WebSocket networking (`pkg/http`), backoff scheduling (`pkg/schedule`), and logging (`pkg/log`, which requires `.Env` and `.Stdio`). |

When declaring `bsignalr_client` in a downstream package, grant those capabilities on the `Dep` edge and in your own `Package.caps`.

## Core client design

In Rust, `dxn-signalr-client` stored `Box<dyn Fn>` closures for callbacks and hooks. Blood `0.0.19` uses second-class closures (never stored in locals, structs, or enums), so `bsignalr_client` exposes two idiomatic hand-writable patterns:

- **`service ClientHandler`:** Implement `fn on_invoke(target: str, args: [bsignalr_protocol.Payload]) -> Option<bsignalr_protocol.Payload> fails { bsignalr_protocol.ProtocolError }` and provide the layer when running the client.
- **Typed `EventStream` (`Channel<HubEvent>`) pull API:** Receive `HubEvent` messages sequentially from a `std.sync.Channel`, keeping ownership clean across concurrent tasks.
- **Optional ID-keyed callback registry:** Register target names via `register_callback` / `unregister_callbacks` and dispatch inline via second-class closures.

`SignalRClient` exposes `start`, `start_live`, `send_raw`, `invoke_raw`, `invoke_json`, `start_server_stream`, `start_upload_stream`, `connection_token`, `drop_transport`, `resume_live`, `pause`, `resume`, `disconnect`, and `close`. Offline tests and custom transport layers can also provide `pub layer NoopClientTransport` or a custom `ClientTransport` implementation.

You can also generate strongly-typed callback dispatchers from `/// @hub_client` doc annotations using [`bsignalr_gen`](../server/codegen-and-typed-clients.md).

## Minimal JSON framing check (pure `caps: []`)

Before opening a live socket, you can verify the exact wire codec purely with `bsignalr_protocol`:

```blood
namespace demo

pub fn round_trip_ping() -> bool fails { bsignalr_protocol.ProtocolError } {
    let encoded: Vec<u8> = provide { bsignalr_protocol.JsonHubProtocol } {
        bsignalr_protocol.HubProtocol.encode(.Ping)?
    }
    let buf: std.bytes.Bytes = std.bytes.Bytes.with_capacity(encoded.len())
    buf.push_bytes(encoded.view_of())

    let decoded: Vec<bsignalr_protocol.HubMessage> =
        provide { bsignalr_protocol.JsonHubProtocol } {
            bsignalr_protocol.HubProtocol.decode_frames(mut buf)?
        }
    decoded.len() == 1
}
```

## Connecting to a hub

:::warning Default scheme and port
Local development servers typically speak plaintext HTTP/WS on a non-default port. Configure plaintext and port explicitly for local testing, and review [TLS caveats](./tls.md) before connecting over `https://` or `wss://`.
:::

On a live connection, `bsignalr_client` follows the standard SignalR handshake sequence:

1. Builds the hub URL from scheme, host, optional port, and hub path.
2. Sends `POST /{hub}/negotiate?negotiateVersion=1` (adding `useStatefulReconnect=true` when enabled), follows up to 100 redirects, and filters transports matching the hub protocol's `TransferFormat`.
3. Connects through the `service ClientTransport` seam (WebSockets, SSE, or Long Polling), sends the JSON + `0x1E` handshake even when negotiating MessagePack, and passes any trailing bytes after `0x1E` straight to the negotiated framer.
4. Drives full-duplex WebSockets in a single-owner loop using `std.sync.IoSlot` + `std.sync.wait_any`.

Note: on Blood `0.0.19`, `pkg/http` client dialers are IPv4-only (`127.0.0.1` for local loopback tests). See [Limitations](./limitations.md) for details.

## Next

Continue to [Connecting](./connecting.md), [Calling the hub](./calling-the-hub.md), and [Server callbacks](./server-callbacks.md).
