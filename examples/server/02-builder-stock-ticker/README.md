# 02 — Builder Stock Ticker (`HubBuilder`, `ServerStream`, JSON & MessagePack)

A codegen-free live stock-ticker application built with hand-written `bsignalr_server.HubBuilder`,
serving simultaneous **JSON** and **MessagePack** clients over `/hubs/ticker` alongside `GET /api/symbols`.

## What this example demonstrates

- Hand-written `HubBuilder` registering unary methods (`GetQuote`, `GetStats`, `TriggerMarketShock`)
  and server-to-client streaming (`StreamQuotes` via `HubBuilder.stream_method`).
- Simultaneous JSON and binary MessagePack protocols on a single `BoundSignalRServer` route.
- Out-of-band `MarketTick` broadcast to `Clients.All` across both JSON and MessagePack subscribers.
- Early stream cancellation via `SignalRClient.cancel_stream`.
- `GET /health`, `GET /api/symbols`, and live client `GET /api/status` HTML dashboard.

## Run with Aspire

```bash
cd examples/server/02-builder-stock-ticker
aspire run
```

Open the Aspire Dashboard URL and click the `builder-stock-ticker-client` HTTP URL to view the live
stock-ticker verification dashboard.

## Run `--smoke` standalone

```bash
PORT=5052 ./artifacts-temp/bin/ex-server-02-server
./artifacts-temp/bin/ex-server-02-client --smoke --url http://127.0.0.1:5052
```

In `--smoke` mode, the client opens both a JSON and a MessagePack `SignalRClient` against
`/hubs/ticker`, fetches `GetQuote("AAPL")` and `GetStats()`, consumes and cancels `StreamQuotes("NVDA", 5)`,
triggers `TriggerMarketShock("BTC", 5.0)`, verifies both clients receive `MarketTick`, and exits `0`.
