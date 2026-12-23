# 05 — Auth, Token Refresh & Custom Headers

Aspire-orchestrated native Blood SignalR security and headers example pairing `security-server` (`ex_client_05_server`) with `security-client` (`ex_client_05_client`).

> **Note on TLS (adapted from upstream `05-auth-tls-and-headers`):** Blood's `pkg/tls` is currently unaudited in pre-alpha (`0.0.19`) and not recommended for production. This example intentionally runs plain loopback `http://` / `ws://` (`127.0.0.1`, `reuse_port: false`) instead of generating an ephemeral-CA HTTPS/WSS certificate. All authentication, token refresh, custom header, role enforcement, and `skip_negotiation` behaviors run live over loopback WebSockets and HTTP.

## What It Demonstrates

- Unauthenticated and invalid-token HTTP `401 Unauthorized` probe on `/strict` yielding `ErrorKind.Authentication`
- Dynamic `AccessTokenProvider` service layer (`with_access_token_service()`) rotating Bearer tokens across `user`, `admin`, and `service` roles
- Role enforcement (`AdminAction` raises `HubException` for `user`, succeeds for `admin`/`service`)
- Mid-connection `POST /secure/refresh` upgrading claims on the same live WebSocket connection
- HTTP Basic authentication (`authenticate_basic`)
- Custom HTTP headers (`Origin`, `X-Client-App`, `X-Correlation-Id`) inspected server-side via `ctx.context.get_http_context()`
- Direct `ws://` connections via `set_skip_negotiation(true)` + `Transports.web_sockets()` on `/direct`

## Run with Aspire

```sh
cd examples/client/05-auth-and-headers
aspire run
```

Open the Aspire dashboard and click the **`security-client`** endpoint to view the security verification summary.

## Smoke Test Mode

Start the server (`PORT=5105`), then run the client with `--smoke`:

```sh
SIGNALR_URL=http://127.0.0.1:5105 ./artifacts-temp/bin/ex-client-05-client --smoke
```

Exit code `0` confirms 401 probing, dynamic token rotation, custom header inspection, mid-connection refresh, Basic auth, and `skip_negotiation` direct WebSockets passed.
