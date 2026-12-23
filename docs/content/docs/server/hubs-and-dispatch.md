---
title: Hubs and dispatch
description: Hub lifecycle hooks, HubCallerContext, HubClients, SecureMap-backed GroupStore, HubContext, HubOptions defaults, and SerializedHubMessage in bsignalr_server.
group: Server
order: 210
---

`bsignalr_server` runs strictly at `caps: []` and replaces Rust's `Arc<dyn Trait>` and `BoxFuture` server registries with Blood `service`/`layer` contracts and explicit data types.

## Hub lifecycle hooks

Every hub supports three lifecycle events matching ASP.NET Core SignalR:

- **`on_connected`:** Fires after the JSON + `0x1E` handshake completes and the connection registers with `HubLifetimeManager`.
- **`on_disconnected`:** Fires once when the connection ends cleanly (`Close { error: .None }`) or with an error.
- **`on_authentication_refreshed`:** Fires after a valid `POST <pattern>/refresh` updates the connection's `ClaimsPrincipal`.

## `HubCallerContext`

Each hub invocation receives connection metadata mirroring ASP.NET Core's `HubCallerContext`:

| Field / accessor | Purpose |
| --- | --- |
| `connection_id` | Public SignalR connection ID (`str`). |
| `user_identifier` | Resolved `Option<str>` from `UserIdProvider`. |
| `user` | Bound `ClaimsPrincipal` (anonymous or authenticated). |
| `items` | Per-connection key-value map (`HubCallerContext.Items`). |
| `connection_aborted` | Cancellation signal tripped on disconnect or explicit `abort()`. |

## Targeting clients and groups

Through `HubClients` and `GroupStore`, hubs address every standard SignalR target set:

- **Caller-relative:** `caller`, `others`, `others_in_group(group)`.
- **Broadcast & exclusion:** `all`, `all_except(excluded_ids)`.
- **Direct & multi-target:** `client(connection_id)` (`SingleClientProxy`), `clients(connection_ids)`.
- **Groups:** `group(name)`, `groups(names)`, `group_except(name, excluded_ids)`.
- **Users:** `user(user_id)`, `users(user_ids)`.

### Hash-flood protection in a pure package

Connection IDs, invocation IDs, and group names are untrusted keys sent by remote peers. Because `std.SecureMap.new()` requires `std.sys.Random`, a `caps: []` package cannot call it directly. `bsignalr_server` stores untrusted keys in `std.SecureMap.with_key(key: std.crypto.SipKey)`:

- Pure unit tests can pass a deterministic `SipKey`.
- Live hosts (`bsignalr_server_http`) generate a cryptographic random `SipKey` at startup using `Random` and pass it into `bsignalr_server`.

## `HubOptions` defaults

`HubOptions` matches ASP.NET Core SignalR defaults verbatim:

| Option | Default |
| --- | --- |
| `handshake_timeout` | `15s` |
| `keep_alive_interval` | `15s` |
| `client_timeout_interval` | `30s` |
| `maximum_receive_message_size` | `32_768` bytes (32 KiB) |
| `enable_detailed_errors` | `false` |
| `stream_buffer_capacity` | `10` |
| `maximum_parallel_invocations_per_client` | `1` |
| `stateful_reconnect_buffer_size` | `100_000` bytes |

:::note Detailed error masking
When `enable_detailed_errors` is `false`, unexpected internal errors are masked to `"An unexpected error occurred invoking '<method>' on the server."`. Explicit hub errors (`HubException`) always pass through verbatim.
:::

## Protocol-cached broadcasts (`SerializedHubMessage`)

When broadcasting to many connections simultaneously, `SerializedHubMessage` encodes a message **once per active `HubProtocolKind`** (`Json` or `MessagePack`) and shares the immutable `SerializedFrame` bytes across every recipient using that protocol.

Next: [Codegen and typed clients](./codegen-and-typed-clients.md) covers `bsignalr_gen`.
