# BSignalR Runnable Examples

This directory contains **11 standalone, Aspire-orchestrated native Blood examples** demonstrating
practical production usage of `BSignalR` across two categories:

| Category | Directory | Count |
|---|---|---|
| **Client** (`bsignalr_client`) | `examples/client/` | 5 |
| **Server** (`bsignalr_server` + `bsignalr_server_http`) | `examples/server/` | 6 |

## Quick start (Aspire)

Every example includes an `aspire.config.json` and `apphost/AppHost.csproj` that builds both the
Blood server and client binaries, allocates dynamic loopback ports, starts the server with `/health`,
and starts the client dashboard (`CLIENT_PORT`) waiting for the server:

```bash
cd examples/server/01-codegen-chat-server
aspire run
```

Open the Aspire Dashboard URL printed in the terminal and click the client endpoint URL to view the
live `/api/status` HTML dashboard.

## Standalone `--smoke` mode

Each example client also supports `--smoke`, which runs the real end-to-end SignalR scenario against
`--url http://127.0.0.1:<port>` (or `SIGNALR_URL`), asserts all expected responses, prints a JSON
summary to stdout, and exits `0`:

```bash
# Terminal 1
PORT=5051 ./artifacts-temp/bin/ex-server-01-server

# Terminal 2
./artifacts-temp/bin/ex-server-01-client --smoke --url http://127.0.0.1:5051
```

## Directory layout

### Client (`examples/client/`)

- [`01-basic-chat-cli`](client/01-basic-chat-cli/README.md) — Multi-user live chat room (`JoinRoom`, `LeaveRoom`, `SendMessage`, `GetHistory`, `RoomStats`, `WhoAmI`, `HubException`, `EventStream`/`ClientHandler`).
- [`02-messagepack-telemetry`](client/02-messagepack-telemetry/README.md) — Binary MessagePack IoT telemetry pipeline (`with_protocol(.MessagePack)`, sensor batch RPC, typed DTOs).
- [`03-streaming-and-uploads`](client/03-streaming-and-uploads/README.md) — `ServerStream` download with early cancel, client upload stream, and server-to-client `ClientResult` callback.
- [`04-resilient-stateful-reconnect`](client/04-resilient-stateful-reconnect/README.md) — Stateful reconnect replay, `drop_transport()` / `resume_live()`, `pause()` / `resume()`, and `ReconnectionPolicy`.
- [`05-auth-and-headers`](client/05-auth-and-headers/README.md) — Dynamic `AccessTokenProvider`, Bearer & Basic auth, custom HTTP headers, and `skip_negotiation` direct `ws://` on plain loopback.

### Server (`examples/server/`)

- [`01-codegen-chat-server`](server/01-codegen-chat-server/README.md) — `bsignalr_gen` doc annotations (`/// @hub`, `/// @hub_method`, `/// @hub_client`), deterministic `*_gen.blood` hub descriptor & typed client proxy/dispatcher, rooms/groups.
- [`02-builder-stock-ticker`](server/02-builder-stock-ticker/README.md) — Hand-written `HubBuilder`, `ServerStream` live stock-price feed, simultaneous JSON & MessagePack, and `GET /api/symbols`.
- [`03-upload-and-client-results`](server/03-upload-and-client-results/README.md) — Deferred `ClientStreamReceiver` upload streams and server-to-client `LiveHubHost.start_invoke_connection` / `take_invocation_result`.
- [`04-filters-and-audit-middleware`](server/04-filters-and-audit-middleware/README.md) — Composed 3-stage `HubFilterHooks` pipeline (audit logger, validation/rate-limit guard, argument normalizer) and masked internal errors.
- [`05-auth-and-refresh`](server/05-auth-and-refresh/README.md) — Bearer token auth, `AuthorizePolicy`, live `POST /hubs/enterprise/refresh` elevation (`X-SignalR-Connection-Token`), and `Clients.User(...)`.
- [`06-all-transports-stateful`](server/06-all-transports-stateful/README.md) — WebSockets (HTTP/1.1), SSE, Long Polling, and Stateful Reconnect on a single server.

## Excluded upstream examples & platform limits

The following items from upstream `dXn.SignalR` are intentionally excluded in this Blood `0.0.19` port:

- **`06-browser-wasm-dashboard`** — Browser WebAssembly DOM target is outside the native Blood server/client scope.
- **`cloudflare-do/` (6 examples)** and **`cloudflare-actors/` (4 examples)** — Cloudflare Workers/Durable Objects runtimes are not targeted by native Blood.
- **HTTP/2 RFC 8441 Extended `CONNECT` WebSockets** — Blood `pkg/http` provides an HTTP/1.1 server only.
- **TLS / HTTPS / WSS (`rustls` parity)** — Blood's `pkg/tls` and crypto packages are pre-alpha and unaudited (not for production); examples run over plain IPv4 loopback (`127.0.0.1`, `reuse_port: false`).
