---
title: Get started
description: "Add bsignalr_server (caps: []) and bsignalr_server_http, define hubs by hand or with bsignalr_gen, and serve ASP.NET Core SignalR clients over HTTP/1.1."
group: Server
order: 200
---

BSignalR splits its server into two capability-isolated packages plus an optional 2-stage code generator:

| Package | `caps` | Role |
| --- | --- | --- |
| `bsignalr_server` | `[]` | Pure Sans-I/O server core: `ConnectionMachine`, `HubBuilder`, `HubDescriptor`, `DefaultHubDispatcher`, `DefaultHubLifetimeManager`, `GroupStore`, streaming, client results, filters, auth policies, `test_support`. |
| `bsignalr_server_http` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Native HTTP/1.1 SignalR host over Blood `pkg/http` (`WsServer`, SSE, Long Polling, `/negotiate`, `/refresh`). |
| `bsignalr_gen` | `[.Fs, .Env, .Process, .Stdio]` | Optional 2-stage codegen CLI turning `/// @hub` / `/// @hub_client` doc annotations into deterministic `*_gen.blood` files. |

Any official `.NET`, `@microsoft/signalr`, or `bsignalr_client` client speaks the exact same wire protocol (`json` and `messagepack`).

## Install

```sh
blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/bsignalr_server
blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/bsignalr_server_http
```

Add `bsignalr_gen` when using generated hub descriptors and typed client proxies:

```sh
blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/bsignalr_gen
```

Then run `blood pkg lock` and `blood pkg fetch`.

## Two ways to define hubs

1. **Hand-writable core (`HubBuilder` / `HubDescriptor`):** Register hub methods, auth metadata, upload stream counts, and server streams directly in pure Blood with zero code generation.
2. **2-stage codegen (`bsignalr_gen`):** Annotate hub and client interfaces with `/// @hub`, `/// @hub_method("...")`, `/// @authorize`, `/// @authorize("Policy")`, `/// @allow_anonymous`, and `/// @hub_client`, then run `bsignalr_gen` to emit `*_gen.blood` calling those exact public `HubBuilder` / `ClientHandler` APIs.

See [Hubs and dispatch](./hubs-and-dispatch.md) for the hand-writable contract and [Codegen and typed clients](./codegen-and-typed-clients.md) for `bsignalr_gen`.

## Hosting over HTTP/1.1 (`bsignalr_server_http`)

`bsignalr_server_http` wires `HttpConnectionManager`, `HttpConnectionDispatcher`, `NegotiateHandler`, `RefreshHandler`, `WsServer`, SSE, and Long Polling into Blood `pkg/http`'s reactor-driven `http.StreamHandler` loop via `BoundSignalRServer`:

- Entry points: `BoundSignalRServer.{bind, bind_echo, bind_hub, bind_hub_with_config}`, `LiveFrameHandler.{hub, custom}`, and `LiveHubHost.{start_invoke_connection, take_invocation_result, refresh_user}`.
- Configuration: `SignalRServerConfig` defaults to IPv4 loopback `127.0.0.1:0` with `reuse_port: false` (required on Windows to avoid `ENOPROTOOPT`), plus optional `redirect_hook: Option<NegotiateRedirectHook>` and `auth_hook: Option<RequestAuthHook>`.
- Host hashing seed: `LiveHubHost.new` and `HttpConnectionManager` call `std.crypto.SipKey.random()` so untrusted connection IDs, invocation IDs, and group names get collision-resistant hashing while keeping `bsignalr_server` strictly `caps: []`.

:::info No Axum or Tokio dependency
Unlike `dXn.SignalR`'s `dxn-signalr-server-tokio`, BSignalR runs natively on Blood `pkg/http` HTTP/1.1 with zero external runtime dependencies. See [Transports and HTTP host](./transports-and-http-host.md) for route mapping and defaults.
:::

## Next

Continue to [Hubs and dispatch](./hubs-and-dispatch.md), [Codegen and typed clients](./codegen-and-typed-clients.md), and [Streaming and client results](./streaming-and-client-results.md).
