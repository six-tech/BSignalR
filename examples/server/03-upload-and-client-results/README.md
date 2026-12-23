# 03 — Upload Streams & Server-to-Client Results

Demonstrates client-to-server upload streaming (`ClientStreamReceiver` with `LiveHubHost` deferred
upload ordering) and server-initiated client-result RPC (`LiveHubHost.start_invoke_connection`,
`drain_outbound`, and `take_invocation_result`).

## What this example demonstrates

- Pure upload stream method `IngestReadings(rx: ClientStreamReceiver)` (`with_upload_streams(1)`).
- Mixed positional argument + upload stream `UploadChunks(fileName, rx: ClientStreamReceiver)`.
- Server-to-client `ConfirmBatch(batchId)` RPC triggered over HTTP (`POST /api/confirm-batch?connectionId=...&batchId=...`)
  using `LiveHubHost.start_invoke_connection` + `drain_outbound` + `conn.send_outbound_frame`.
- Polling the completed `WorkerAck` result via `GET /api/result?invocationId=...` backed by
  `LiveHubHost.take_invocation_result`.
- Client `layer WorkerHandler: bsignalr_client.ClientHandler` returning a typed JSON `WorkerAck`.

## Run with Aspire

```bash
cd examples/server/03-upload-and-client-results
aspire run
```

Open the Aspire Dashboard URL and click the `upload-client-results-client` HTTP URL to inspect the
upload and client-result report.

## Run `--smoke` standalone

```bash
PORT=5053 ./artifacts-temp/bin/ex-server-03-server
./artifacts-temp/bin/ex-server-03-client --smoke --url http://127.0.0.1:5053
```

In `--smoke` mode, the client uploads telemetry readings (`10, 20, 30, 40` -> sum `100`), uploads
file chunks (`UploadChunks`), triggers `POST /api/confirm-batch`, responds via `WorkerHandler`,
polls `GET /api/result` until `accepted: true`, prints a JSON summary, and exits `0`.
