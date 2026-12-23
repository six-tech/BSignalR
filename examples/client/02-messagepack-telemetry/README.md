# 02 — Binary MessagePack Telemetry

Aspire-orchestrated native Blood SignalR telemetry pipeline pairing `telemetry-server` (`ex_client_02_server`) with `telemetry-client` (`ex_client_02_client`) over the binary **MessagePack** Hub Protocol.

## What It Demonstrates

- `ConnectionConfiguration.with_protocol(.MessagePack)` over WebSockets
- Typed sensor DTOs (`TelemetrySample`, `BatchSummary`, `MetricAlert`, `ThresholdState`, `ServerStats`) encoded with `bsignalr_msgpack.encode_value` and decoded with `bsignalr_msgpack.decode_value`
- `SetAlertThreshold` broadcast (`ThresholdChanged`), `IngestBatch` spike detection (`MetricAlert`), fire-and-forget `PushSample` (`TelemetryUpdate`), and `GetServerStats`
- `BoundSignalRServer` with `with_health_path("/health")` and `run_with_http`

## Run with Aspire

```sh
cd examples/client/02-messagepack-telemetry
aspire run
```

Open the Aspire dashboard and click the **`telemetry-client`** endpoint to view the live MessagePack telemetry report.

## Smoke Test Mode

Start the server (`PORT=5102`), then run the client with `--smoke`:

```sh
SIGNALR_URL=http://127.0.0.1:5102 ./artifacts-temp/bin/ex-client-02-client --smoke
```

Exit code `0` confirms binary MessagePack negotiation, typed DTO batch ingestion, alert notifications, and fire-and-forget telemetry delivery passed.
