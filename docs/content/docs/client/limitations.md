---
title: Limitations
description: Honest inventory of Blood 0.0.19 caveats (unaudited pkg/tls, IPv4-only pkg/http dialers, Windows reuse_port, single-owner WebSockets) and excluded upstream dXn.SignalR crates and platforms.
group: Client
order: 120
---

This page documents known Blood `0.0.19` platform caveats, intentional differences from `dXn.SignalR v1.2.0`, and upstream crates/features that are **not** ported to BSignalR.

## Blood `0.0.19` runtime and library caveats

- **Unaudited `pkg/tls` and `std.crypto`:** Blood's built-in TLS and cryptography stacks are pre-alpha and unaudited. BSignalR isolates `pkg/http`/`pkg/tls` behind `service ClientTransport` so you can substitute an audited `extern service` provider or terminate TLS at a reverse proxy. See [TLS](./tls.md).
- **IPv4-only `pkg/http` client dialers:** In Blood `0.0.19`, `pkg/http` client dialers support IPv4 only. Bind loopback servers and tests explicitly on `127.0.0.1:0` rather than dual-stack `localhost` (`::1`).
- **Windows `ListenOptions.reuse_port: false`:** On Windows, setting `reuse_port: true` triggers `ENOPROTOOPT`. `bsignalr_server_http` sets `ListenOptions.reuse_port: false`.
- **Single-owner full-duplex WebSockets:** `http.WsConn` requires `mut` for both send and receive, and `Channel.recv` does not wake on `CancelToken`. Both client and server drive WebSockets in one single-owner loop via `std.sync.IoSlot` + `std.sync.wait_any`.
- **`.Env` and `.Stdio` capability propagation from `pkg/log`:** Because Blood `0.0.19`'s `pkg/log` declares `caps: [.Clock, .Env, .Fs, .Stdio]`, `bsignalr_server_http` and `bsignalr_client` must also declare `.Env` and `.Stdio` in `Package.caps`.
- **`blood pkg` CLI limitations:** `blood pkg` rejects `--db`; lock dependencies with `blood pkg lock` before `blood pkg fetch`. Do not combine `--all` with `--sig --docs` on `blood --json map`.
- **Long Polling idle deferral in `pkg/http`:** Blood `0.0.19`'s `http.StreamAction` only exposes `Respond | StartSse | UpgradeDetach` (no `Hold`/`Defer`), and `http.ExchangeDispatchOps.deliver` hits a BIR `UseUninit` bug at `pkg/http` `server/exchange.blood:836:28`. Consequently, a live idle Long Polling `GET` cannot defer choosing between `200 OK` and `204 No Content`. Between-polls `DELETE` -> `202 Accepted` followed by `GET` -> `404 Not Found` matches upstream `dXn.SignalR`, and active in-flight poll cancellation (`204 No Content`) is verified directly in `bsignalr_server_http`'s transport suite.
- **HTTP/1.1-only `pkg/http` server:** `pkg/http` in Blood `0.0.19` does not implement HTTP/2 Extended `CONNECT` (RFC 8441) WebSockets or HTTP/3.
- **Forwarded request headers in `bsignalr_server_http`:** `build_dispatch_from_wire` (`pkg/bsignalr_server_http/src/server.blood`) currently forwards 9 standard headers (`accept`, `content-type`, `connection`, `upgrade`, `sec-websocket-key`, `sec-websocket-protocol`, `authorization`, `x-signalr-connection-token`, and `cookie`) into `DispatchRequest.headers`; custom application headers are not yet forwarded to `NegotiateRedirectHook` or `RequestAuthHook`.
- **Pure `SecureMap` seeding:** `std.SecureMap.new()` requires `Random`; pure `caps: []` packages (`bsignalr_server`) use `std.SecureMap.with_key(SipKey)` seeded by the host layer (e.g., `std.crypto.SipKey.random()` in `bsignalr_server_http`).
- **Deep MessagePack skipping:** `pkg/msgpack`'s `Reader.skip_value()` is depth-limited, so `bsignalr_msgpack` implements an iterative constant-stack marker skipper to pass the 100,000-level nesting parity test.

## Excluded upstream crates and platforms

To keep BSignalR strictly zero-`unsafe`, idiomatic Blood, and focused on the native stack, these `dXn.SignalR v1.2.0` components are intentionally excluded:

| Upstream component | Why excluded |
| --- | --- |
| **Browser WASM transport** (`web-sys`, `gloo-net`, `dxn-signalr-client` `wasm32`) | Browser WebAssembly JS interop is outside Blood `0.0.19`'s native target scope. |
| **Cloudflare Workers / Durable Objects** (`dxn-signalr-cloudflare`) | Depends on `worker`/`wasm-bindgen`/DO SQLite JS bindings. |
| **Android JNI harness & test app** | Requires Android NDK, Gradle, and JVM `rustls-platform-verifier` integration. |
| **Windows SSPI / NTLM integrated auth** (`sspi.rs`, `ntlm.rs`) | Upstream `sspi.rs` contains `17` `unsafe` blocks; BSignalR enforces zero `unsafe`. |
| **OS proxy discovery & PAC JS engine** (`os_proxy.rs`, `pac.rs`, `boa_engine`) | Upstream `os_proxy.rs` contains `26` `unsafe` blocks and embeds the Boa JavaScript engine. |
| **Experimental HTTP/3 (`quinn`/`h3`) & HTTP/2 RFC 8441** | Blood `0.0.19` `pkg/http` implements HTTP/1.1 only; no QUIC/h3 or h2 Extended `CONNECT` stack is shipped. |

## Testing and API notes

- BSignalR is verified against local loopback IPv4 sockets and deterministic `Tasks.Deterministic` + `SimClock` tests rather than .NET Aspire or external cloud services.
- Physical mobile devices, Kerberos domains, proxy auto-config scripts, and browser engines are outside the scope of this workspace.
- Install packages from Git tags via `blood pkg add github:six-tech/BSignalR@v1.2.0 --path pkg/<name>`.

Next: switch to the [Server guide](../server/getting-started.md) to build and host hubs in Blood.
