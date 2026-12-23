---
title: Transports
description: WebSockets, Server-Sent Events, and Long Polling selection, fallback rules, framing bounds, and single-owner full-duplex WebSocket loops in Blood 0.0.19.
group: Client
order: 70
---

`bsignalr_client` implements all three native ASP.NET Core SignalR transports over `service ClientTransport` (backed by Blood `pkg/http`). After `/negotiate`, it intersects the server's `availableTransports` list with your `bsignalr_protocol.Transports` bitmask and the negotiated protocol's `TransferFormat`, trying compatible transports in the server's order.

| Transport | Wire formats | Keep-alive & server timeout | Stateful reconnect |
| --- | --- | --- | --- |
| **WebSockets** | JSON (`Text`) and MessagePack (`Binary`) | Yes | Yes |
| **Server-Sent Events** | JSON (`Text`) only | Yes | No |
| **Long Polling** | JSON (`Text`) and MessagePack (`Binary`) | No (inherent) | No |

## Selecting transports with `Transports`

Combine transport flags with `.union(...)` or `.with(...)` (Blood structs do not overload `|`):

```blood
let allowed: bsignalr_protocol.Transports =
    bsignalr_protocol.Transports.web_sockets()
        .with(.LongPolling)

assert allowed.contains(.WebSockets)
assert !allowed.contains(.ServerSentEvents)
```

Invalid combinations fail before any network I/O:

- `skip_negotiation` without `Transports.is_only(.WebSockets)`.
- Stateful reconnect enabled without `.WebSockets` in `allowed`.
- MessagePack protocol restricted solely to `.ServerSentEvents` (because `transport_supports_format(.ServerSentEvents, .Binary)` is `false`).

## WebSockets

`bsignalr_client` layers SignalR framing over Blood `pkg/http`'s sans-I/O `WsClient`. Because `WsConn` requires `mut` access for both send and receive and `Channel.recv` does not wake on `CancelToken`, the client drives full-duplex WebSockets inside a **single-owner loop** multiplexing socket I/O, outbound channels, keep-alive/timeout timers, and cancellation via `std.sync.IoSlot` and `std.sync.wait_any`.

- Never assumes one WebSocket message equals one SignalR hub message: text streams go through `TextRecords` (`0x1E`), binary streams through `BinaryRecords` (LEB128 varint).
- Rejects wrong frame kinds (binary frames on JSON connections, text frames on MessagePack connections) as protocol errors.
- Preserves trailing bytes after the initial JSON handshake `0x1E`.

## Server-Sent Events (SSE)

SSE uses a streaming HTTP `GET` (`Accept: text/event-stream`) parsed incrementally with `pkg/http`'s `SseParser`, paired with ordered `POST` requests for client-to-server frames.

- Strictly `Text`-only: the client automatically skips SSE when negotiating MessagePack.
- Runs the same keep-alive `Ping` and server-timeout timers as WebSockets.

## Long Polling

Long Polling supports both JSON (`Text`) and MessagePack (`Binary`):

- **Receive:** Sequential `GET` polls against `?id=<connectionToken>`. `200 OK` delivers zero or more framed messages; `204 No Content` indicates normal termination.
- **Send:** Ordered `POST` requests batching queued outbound frames.
- **Close:** Sends `DELETE` when the client closes first (`bsignalr_server_http` responds `202 Accepted` and completes the active poll with `204 No Content`).
- **Liveness:** Long Polling runs neither keep-alive pings nor the server inactivity timeout, matching ASP.NET Core SignalR.

## HTTP version note

Blood `0.0.19` `pkg/http` operates over HTTP/1.1 (`Client`, `HttpStream`, `SseParser`, `WsClient`). HTTP/2 Extended `CONNECT` (RFC 8441) and experimental HTTP/3 (`quinn`/`h3`) are excluded; see [Limitations](./limitations.md).

Next: [Lifecycle](./lifecycle.md) covers `ConnectionStatus`, generation counters, timers, and `pause`/`resume`.
