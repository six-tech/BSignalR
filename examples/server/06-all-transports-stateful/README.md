# 06 — All HTTP/1.1 Transports & Stateful Reconnect

Demonstrates every SignalR transport supported natively by `bsignalr_server_http` — **WebSockets**
(HTTP/1.1 Upgrade), **Server-Sent Events (SSE)**, **Long Polling**, and **Stateful Reconnect** — on
a single `BoundSignalRServer` route (`/hubs/transport`), serving both **JSON** and **MessagePack**.

## What this example demonstrates

- Single `/hubs/transport` hub endpoint with `Transports.all()` and `allow_stateful_reconnects = true`.
- Simultaneous JSON and MessagePack verification across WebSockets and Long Polling, plus SSE (JSON).
- Live Stateful Reconnect without re-handshaking: `Echo("before")` -> `drop_transport()` ->
  `resume_live()` -> identical `connectionId` and `connectionToken` -> `Echo("after")`.
- `GET /health`, `GET /api/info` (active connection metrics + honest transport capability report),
  and live client `GET /api/status` HTML dashboard.

## Transparent platform limits (Blood `0.0.19`)

- **HTTP/1.1 only:** Blood `pkg/http` does not implement an HTTP/2 server or RFC 8441 Extended
  `CONNECT` WebSockets.
- **Plain loopback (no TLS):** Blood's `pkg/tls` and crypto packages are pre-alpha and unaudited
  (not for production), so this example binds plain IPv4 loopback (`127.0.0.1`, `reuse_port: false`).

## Run with Aspire

```bash
cd examples/server/06-all-transports-stateful
aspire run
```

Open the Aspire Dashboard URL and click the `all-transports-stateful-client` HTTP URL to inspect
results for all 5 transport/protocol pairings and stateful reconnect.

## Run `--smoke` standalone

```bash
PORT=5056 ./artifacts-temp/bin/ex-server-06-server
./artifacts-temp/bin/ex-server-06-client --smoke --url http://127.0.0.1:5056
```
