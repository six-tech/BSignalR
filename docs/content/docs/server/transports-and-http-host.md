---
title: Transports and HTTP host
description: "Native HTTP/1.1 SignalR hosting in bsignalr_server_http using pkg/http BoundServer, Outcome.Upgrade Duplex WsServer, SSE, Long Polling, /negotiate, /refresh, and Windows reuse_port: false."
group: Server
order: 250
---

`bsignalr_server_http` (`caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]`) implements ASP.NET Core's `Http.Connections` layer natively over Blood `0.0.19`'s `pkg/http`.

## Components

- **`BoundSignalRServer` & `SignalRServerConfig`:** Reactor-driven HTTP/1.1 server (`BoundSignalRServer.{bind, bind_echo, bind_hub, bind_hub_with_config}`) binding IPv4 `127.0.0.1:0` with `reuse_port: false`, optional `redirect_hook: Option<NegotiateRedirectHook>`, and optional `auth_hook: Option<RequestAuthHook>`.
- **`LiveFrameHandler` & `LiveHubHost`:** Connects physical transport frames to `bsignalr_server` via `LiveFrameHandler.{hub, custom}` and `LiveHubHost.{start_invoke_connection, take_invocation_result, refresh_user}`, seeded with `std.crypto.SipKey.random()`.
- **`HttpConnectionManager`:** Tracks active and inactive connections (using `std.SecureMap` + `SipKey.random()`), runs heartbeat/expiration scans, enforces disconnect timeout (`15s` default), and drains cleanly on shutdown.
- **`HttpConnectionDispatcher`:** Routes `POST <pattern>/negotiate`, `POST <pattern>/refresh`, `GET`/`POST`/`DELETE <pattern>?id=<connectionToken>`, endpoint isolation (`404` when a token hits another hub path), disabled-transport rejection (`404`), principal mismatch (`403`), and disallowed HTTP methods (`405`).
- **`NegotiateHandler` & `RefreshHandler`:** Speak SignalR negotiate v0/v1, emit `"useStatefulReconnect": true` when enabled (never `useAck`), and validate `X-SignalR-Connection-Token` on `/refresh`.

## Default transport options

| Option | Default |
| --- | --- |
| `transports` | `Transports.all()` (`WebSockets`, `ServerSentEvents`, `LongPolling`) |
| `application_max_buffer_size` | `65_536` bytes (64 KiB) |
| `transport_max_buffer_size` | `65_536` bytes (64 KiB) |
| `transport_send_timeout` | `10s` |
| `allow_stateful_reconnects` | `false` |
| `enable_authentication_refresh` | `false` |
| `close_on_authentication_expiration` | `false` |
| `long_polling.poll_timeout` | `90s` |
| `web_sockets.close_timeout` | `5s` |
| `disconnect_timeout` | `15s` |

## Supported transports over `pkg/http`

### WebSockets (`WsServer`)

Built directly on `pkg/http`'s `Outcome.Upgrade` -> `Duplex` stream using `ws_decode_frame` and `ws_encode_frame_into` (RFC 6455 masking, fragmentation, ping/pong, close codes):

- Accepts both negotiated `?id=<connectionToken>` and direct (`skipNegotiation`) WebSocket upgrades.
- Drives full-duplex reads and writes in a single-owner loop via `std.sync.IoSlot` + `std.sync.wait_any`.
- On ungraceful TCP drop when stateful reconnect is enabled, marks the connection inactive rather than disposing the logical hub session so the client can resume with `Sequence`/`Ack`.

### Server-Sent Events (`Outcome.Sse`)

- Strictly `Text`-only (`TransferFormat.Text`, JSON Hub Protocol only).
- Responds with `Content-Type: text/event-stream`, sends the initial `:\r\n` comment, and streams `data: ...\r\n\r\n` events.
- Receives client-to-server frames on `POST <pattern>?id=<connectionToken>`.

### Long Polling (`Outcome.Reply` / `Outcome.Pull`)

- Supports both `Text` (JSON) and `Binary` (MessagePack).
- First `GET` returns `200 OK` with an empty body and `Cache-Control: no-cache, no-store`.
- Subsequent `GET` polls return `200 OK` with buffered frames (or empty on poll timeout), or `204 No Content` when closed or superseded by a newer poll.
- `POST` delivers client-to-server frames (`200 OK`).
- **`DELETE` returns `202 Accepted`:** Between-polls `DELETE` -> `202` followed by `GET` -> `404` matches upstream `dXn.SignalR`, and active in-flight poll cancellation (`204 No Content`) is verified in `bsignalr_server_http`'s transport suite.

## Blood `0.0.19` / Windows hosting requirements

:::warning `ListenOptions.reuse_port: false`, IPv4 loopback, and `pkg/http` limits
Always set `reuse_port: false` on Windows (setting `true` fails with `ENOPROTOOPT`), and bind local loopback servers on IPv4 `127.0.0.1:0`. Because Blood `0.0.19`'s `http.StreamAction` only exposes `Respond | StartSse | UpgradeDetach` (no `Hold`/`Defer`) and `http.ExchangeDispatchOps.deliver` hits BIR `UseUninit` at `pkg/http` `server/exchange.blood:836:28`, `BoundSignalRServer.run()` uses `http.Reactor.open` + `impl http.StreamHandler` directly and live idle Long Polling `GET` cannot defer `200 OK` vs `204 No Content`. In addition, `build_dispatch_from_wire` forwards 9 standard headers (`accept`, `content-type`, `connection`, `upgrade`, `sec-websocket-key`, `sec-websocket-protocol`, `authorization`, `x-signalr-connection-token`, and `cookie`) into `DispatchRequest.headers`; custom headers are not forwarded to `NegotiateRedirectHook` or `RequestAuthHook` yet.
:::

Also note that `pkg/http` in Blood `0.0.19` serves HTTP/1.1 only; HTTP/2 RFC 8441 Extended `CONNECT` and HTTP/3 are not part of BSignalR. See [Limitations](../client/limitations.md) and [TLS](../client/tls.md) for security notes.

Next: [Sans-I/O and parity](./sans-io-and-parity.md).
