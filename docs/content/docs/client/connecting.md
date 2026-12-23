---
title: Connecting
description: Endpoint configuration, /negotiate v0 and v1 invariants, redirects, skipNegotiation, headers, request hooks, and cookie jars in BSignalR.
group: Client
order: 20
---

Every client connection validates its configuration before performing any network I/O. Invalid settings fail with a structured configuration error naming the offending option.

## Endpoint construction

A hub URL has the shape `{scheme}://{host}[:{port}]/{hub}`.

- **`host`:** Domain name or IPv4 address without scheme or path. On Blood `0.0.19`, `pkg/http` client dialers are IPv4-only, so local servers should bind and dial `127.0.0.1` rather than `localhost` resolving to `::1`.
- **`hub`:** One or more path segments (`"hubs/chat"`) with an optional query string (`"chat?tenant=7"`). Query parameters are preserved on both `/negotiate` and the WebSocket URL.
- **Scheme and port:** Secure (`https`/`wss`) is preferred by default on standard ports; plaintext (`http`/`ws`) and custom ports are configured explicitly for local servers and tests.

## Negotiation (`bsignalr_protocol.negotiate`)

By default, the client runs SignalR negotiation before opening a transport:

1. `POST {hub}/negotiate?negotiateVersion=1`, appending `useStatefulReconnect=true` when stateful reconnect is enabled.
2. Parses the JSON payload into the closed `NegotiateOutcome` enum (`Direct`, `Redirect`, or `Error`).
3. **Redirect:** Restarts negotiation at the returned `url` and adopts any `accessToken` returned by the redirect (matching Azure SignalR Service). Redirect hops are bounded at `100`.
4. **Error:** Surfaces the server's error message. Legacy ASP.NET SignalR responses carrying `ProtocolVersion` are rejected explicitly because BSignalR targets ASP.NET Core SignalR only.
5. **Direct:** Negotiate v1 always uses `?id=<connectionToken>` (never `connectionId`). The client intersects the server's `availableTransports` with its configured `Transports` bitmask and the protocol's `TransferFormat`.

```blood
let parsed: bsignalr_protocol.NegotiateResponse =
    bsignalr_protocol.parse_negotiate_response(body)?
match bsignalr_protocol.negotiate_outcome_of(parsed) {
    .Direct { version, connection_id, connection_token, transports, use_stateful_reconnect } => {
        // Select compatible transport; pass ?id=<connection_token> for version == 1
    }
    .Redirect { url, access_token } => {
        // Follow redirect up to 100 hops, adopting access_token if present
    }
    .Error { message } => {
        // Stop with negotiate error
    }
}
```

### `useStatefulReconnect` invariant

ASP.NET Core 8+ uses the query parameter `useStatefulReconnect=true` and the JSON boolean field `"useStatefulReconnect": true` (never the stale draft name `useAck`). `bsignalr_protocol.write_negotiate_response` emits `"useStatefulReconnect"` strictly.

## Skipping negotiation

Direct WebSocket connections skip `/negotiate` and open `ws(s)://host[:port]/hub` directly:

- Requires `Transports.web_sockets()` exclusively (enforced before I/O).
- Disables stateful reconnect because there is no negotiated connection token.
- Leaves `connection_id` unset (`.None`).

## Headers, request hooks, and cookies

- **Default headers:** Requests carry the SignalR `User-Agent` and `X-Requested-With: XMLHttpRequest`.
- **Custom headers:** Application headers apply to `/negotiate`, WebSocket upgrade requests, SSE `GET`/`POST`, and Long Polling `GET`/`POST`/`DELETE`. Transport-owned headers (`Host`, `Content-Length`, `Connection`, `Upgrade`, `Transfer-Encoding`, `TE`, `Trailer`, `Keep-Alive`, `Proxy-Connection`, `Sec-WebSocket-*`) and invalid header names/values are rejected before I/O. (Note: when running against `bsignalr_server_http`, `build_dispatch_from_wire` currently forwards only 9 standard headers — `accept`, `content-type`, `connection`, `upgrade`, `sec-websocket-key`, `sec-websocket-protocol`, `authorization`, `x-signalr-connection-token`, and `cookie` — into `DispatchRequest.headers`.)
- **Authorization precedence:** Credentials set by the authentication configuration (`Authorization`) override application headers of the same name.
- **Cookie jar:** Like .NET's `CookieContainer`, the native client stores `Set-Cookie` headers from `/negotiate` and transport responses and replays matching cookies across reconnects so sticky-session cookies (`ARRAffinity`) stay pinned to the original server node.
- **Token access:** `SignalRClient.connection_token()` returns the active negotiated token (for example, to send `X-SignalR-Connection-Token` on `POST /refresh`).

## Transport isolation seam

`bsignalr_client` routes outbound HTTP/WebSocket traffic through `service ClientTransport` rather than exposing `pkg/http` or `pkg/tls` types in its public configuration surface. Offline code uses `pub layer NoopClientTransport` or a custom `ClientTransport` implementation, letting tests inject loopback or deterministic fake transports and letting security-sensitive deployments swap in an audited TLS/HTTP provider.

See [Authentication](./authentication.md), [Transports](./transports.md), and [TLS](./tls.md).
