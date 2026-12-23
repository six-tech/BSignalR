# 04 — Resilient Stateful Reconnect

Aspire-orchestrated native Blood SignalR resilience workbench comparing `/resilient` (`allow_stateful_reconnects: true`) against `/standard` (`allow_stateful_reconnects: false`).

## What It Demonstrates

- Multi-hub routing via `BoundSignalRServer.bind_routes` serving `/resilient` and `/standard`
- `StatefulReconnectConfig.new(262_144)` + `ReconnectionPolicy.Default`
- Abrupt transport sever via `drop_transport()` followed by `resume_live()` preserving the exact `connection_id` and `connection_token` without re-handshaking
- `pause()` lifecycle transition (`ConnectionStatus.Paused`)
- Contrast against `/standard` with `ReconnectionPolicy.Exponential` (`is_stateful() == false`)
- Captured `HubEvent` lifecycle timeline (`Connected`, `Reconnecting`, `Reconnected`, `Paused`, `Closed`)

## Run with Aspire

```sh
cd examples/client/04-resilient-stateful-reconnect
aspire run
```

Open the Aspire dashboard and click the **`resilient-client`** endpoint to view the lifecycle timeline and reconnect verification.

## Smoke Test Mode

Start the server (`PORT=5104`), then run the client with `--smoke`:

```sh
SIGNALR_URL=http://127.0.0.1:5104 ./artifacts-temp/bin/ex-client-04-client --smoke
```

Exit code `0` confirms stateful identity preservation across `drop_transport()` / `resume_live()`, `pause()`, and `/standard` comparison passed.
