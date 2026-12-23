# BSignalR

[![CI](https://github.com/six-tech/BSignalR/actions/workflows/ci.yml/badge.svg)](https://github.com/six-tech/BSignalR/actions/workflows/ci.yml)

Native ASP.NET Core SignalR stack for Blood (`0.0.19`), ported from `dXn.SignalR v1.2.0` (`e466ef53`) with zero `unsafe`, capability-isolated workspace packages, 2-stage codegen (`bsignalr_gen`), and full Hub & Transport Protocol parity.

Documentation: https://six-tech.github.io/BSignalR/

## Workspace Packages

| Package | Path | Caps | Role |
| --- | --- | --- | --- |
| `bsignalr_protocol` | `pkg/bsignalr_protocol` | `[]` | Core wire types, JSON Hub Protocol (`1..=9`), `0x1E` framing, handshake, `/negotiate` v0/v1, stateful buffer, and liveness (`std`-only) |
| `bsignalr_msgpack` | `pkg/bsignalr_msgpack` | `[]` | MessagePack Hub Protocol (`1..=9`, `0x95` error completion) and 5-byte max LEB128 varint framing via Blood `pkg/msgpack` |
| `bsignalr_server` | `pkg/bsignalr_server` | `[]` | Sans-I/O `ConnectionMachine`, hubs, groups (`std.SecureMap`), streams, client results, filters, auth policies, and `test_support` |
| `bsignalr_gen` | `pkg/bsignalr_gen` | `[.Fs, .Env, .Process, .Stdio]` | 2-stage codegen CLI consuming `blood --json map --sig --docs --all` to validate and emit deterministic `*_gen.blood` hubs and typed proxies |
| `bsignalr_server_http` | `pkg/bsignalr_server_http` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Native HTTP/1.1 SignalR host over Blood `pkg/http` (`WsServer`, SSE, Long Polling, `/negotiate`, `/refresh`) |
| `bsignalr_client` | `pkg/bsignalr_client` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Native SignalR client with Sans-I/O lifecycle, `ClientHandler` + `Channel<HubEvent>`, WS/SSE/LP transports, streaming, and reconnect |

> **Security caveat:** Blood's `pkg/tls` and `std.crypto` are pre-alpha and unaudited. Do not treat TLS/crypto layers as production-audited.

## Verification

```sh
blood pkg fetch
blood check
blood lint
blood test --release --all-reaching
```

## Install Example

```blood
Dep {
    name: "bsignalr_client"
    source: .Git { url: "https://github.com/six-tech/BSignalR", tag: "v1.2.0", path: "pkg/bsignalr_client" }
}
```
