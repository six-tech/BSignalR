# 03 — Streaming, Uploads & ClientResult

Aspire-orchestrated native Blood SignalR streaming and bidirectional callback console pairing `streaming-server` (`ex_client_03_server`) with `streaming-client` (`ex_client_03_client`).

## What It Demonstrates

- Multi-hub routing via `BoundSignalRServer.bind_routes` serving `/streaming` (`StreamingHub`) and `/approval` (bidirectional `ClientResult` callback handler)
- Server-to-client streaming (`start_server_stream` on `PriceTicks`) with full consumption AND early cancellation (`cancel_stream` + post-cancel `Ping` health check)
- Client-to-server batch upload streaming (`start_upload_stream`, `send_upload_item`, `complete_upload_stream` on `UploadReadings`) returning an aggregated `UploadSummary`
- Server-to-client `ClientResult` callback (`ApproveOrder`) implemented via `layer RiskApprovalHandler: bsignalr_client.ClientHandler`

## Run with Aspire

```sh
cd examples/client/03-streaming-and-uploads
aspire run
```

Open the Aspire dashboard and click the **`streaming-client`** endpoint to view the streaming and approval summary.

## Smoke Test Mode

Start the server (`PORT=5103`), then run the client with `--smoke`:

```sh
SIGNALR_URL=http://127.0.0.1:5103 ./artifacts-temp/bin/ex-client-03-client --smoke
```

Exit code `0` confirms streaming ticks, early cancel, upload aggregation, and `ApproveOrder` client-result evaluation passed.
