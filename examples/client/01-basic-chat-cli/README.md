# 01 — Live Multi-User Chat Room

Aspire-orchestrated native Blood SignalR chat example pairing `chat-server` (`ex_client_01_server`) with `chat-client` (`ex_client_01_client`), serving a live status dashboard at `GET /` and JSON snapshot at `GET /api/status`.

## What It Demonstrates

- `SignalRClient` connecting two live peers (`alice` and `blood-bot`) over WebSockets JSON to `/chat`
- Group broadcasts via `JoinRoom`, `SendMessage`, and `LeaveRoom` (`UserJoined`, `ReceiveMessage`, `UserLeft`)
- Structured RPC queries: `WhoAmI`, `RoomStats`, and `GetHistory`
- Pull-based `EventStream` (`Channel<HubEvent>`) alongside `register_callback` / `unregister_callbacks`
- Structured `ErrorKind.Hub` (`HubException`) moderation error when sending `"forbidden"`
- `BoundSignalRServer` with `with_health_path("/health")` and `run_with_http`

## Run with Aspire

```sh
cd examples/client/01-basic-chat-cli
aspire run
```

Open the Aspire dashboard and click the **`chat-client`** endpoint to view the live chat verification summary.

## Smoke Test Mode

Start the server (`PORT=5101`), then run the client with `--smoke`:

```sh
SIGNALR_URL=http://127.0.0.1:5101 ./artifacts-temp/bin/ex-client-01-client --smoke
```

Exit code `0` confirms all hub calls, bot reply delivery, history tracking, callback registration/unregistration, and `HubException` assertions passed.
