# 05 — Authentication, Authorization Policies & Live `POST /refresh`

Demonstrates Bearer token authentication, `bsignalr_server.AuthorizePolicy` evaluation, live
zero-disconnect claims elevation via `POST /hubs/enterprise/refresh` (`X-SignalR-Connection-Token`),
and targeted delivery via `Clients.User(...)`.

## What this example demonstrates

- `POST /auth/token?user=<id>&role=<User|Admin>&gen=<n>` minting opaque loopback dev bearer tokens
  with monotonically increasing expiration timestamps.
- `RequestAuthHook` resolving `Bearer <token>` (or `?access_token=<token>`) into a `ClaimsPrincipal`
  with `CLAIM_NAME_IDENTIFIER`, `CLAIM_NAME`, `CLAIM_ROLE`, and `expires_utc_ms`.
- Policy checks via `bsignalr_server.AuthorizePolicy` + `bsignalr_server.HubAuthorizationService.Default`:
  - `PublicStatus` (anonymous allowed)
  - `WhoAmI` (authenticated required)
  - `BroadcastAdminAlert` (`Admin` role required — denied while `User`, allowed after elevation)
- Live `POST /hubs/enterprise/refresh`:
  - Rejects query-only `?id=` (missing `X-SignalR-Connection-Token`) with HTTP `400`.
  - Rejects cross-user token swaps (`bob` refreshing `alice`'s connection) with HTTP `403`.
  - Upgrades `alice` from `User` to `Admin` with HTTP `200` on the same `connectionId` via
    `LiveHubHost.refresh_user`.
- Targeted `NotifyUser(targetUserId, message)` delivering `DirectNotice` via `Clients.User(...)`.

> Security note: Blood's crypto and TLS packages are pre-alpha and unaudited. Tokens issued by
> `POST /auth/token` are deterministic local example tokens over plain loopback HTTP/1.1 — never
> reuse this token format in production.

## Run with Aspire

```bash
cd examples/server/05-auth-and-refresh
aspire run
```

Open the Aspire Dashboard URL and click the `auth-refresh-client` HTTP URL to inspect auth, elevation,
security guard, and `Clients.User` results.

## Run `--smoke` standalone

```bash
PORT=5055 ./artifacts-temp/bin/ex-server-05-server
./artifacts-temp/bin/ex-server-05-client --smoke --url http://127.0.0.1:5055
```
