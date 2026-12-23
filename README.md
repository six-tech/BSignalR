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
| `bsignalr_gen` | `pkg/bsignalr_gen` | `[.Fs, .Env, .Process, .Stdio]` | 2-stage codegen CLI consuming `blood --json map --sig --docs` (and `--all`) to validate and emit deterministic `*_gen.blood` hubs and typed proxies |
| `bsignalr_server_http` | `pkg/bsignalr_server_http` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Native HTTP/1.1 SignalR host over Blood `pkg/http` (`WsServer`, SSE, Long Polling, `/negotiate`, `/refresh`, `/health`, multi-hub `bind_routes`) |
| `bsignalr_client` | `pkg/bsignalr_client` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Native SignalR client with Sans-I/O lifecycle, `ClientHandler` + `Channel<HubEvent>`, WS/SSE/LP transports, streaming, and reconnect |

## Aspire, .NET Interop & Examples

- **`dotnet/` + `BSignalR.slnx` + `aspire.config.json`**: Aspire `17.0.1` AppHost orchestrating `BSignalR.TestService` (ASP.NET Core SignalR server), `BSignalR.TestProxy` (fault-injecting HTTP CONNECT proxy), `tests/blood-test-server`, and `dotnet/BSignalR.E2E.Tests` covering **all three directions**:
  - `.NET` official `HubConnection` → Blood `blood-test-server`
  - Blood `blood-interop-client` → `.NET` `BSignalR.TestService`
  - Blood `blood-interop-client` → Blood `blood-test-server`
- **`tests/blood-test-server` & `tests/blood-interop-client`**: native Blood interop server and CLI driver matching the `.NET` `TestHub` contract across WebSockets, SSE, Long Polling, JSON, MessagePack, auth refresh, redirects, and stateful reconnect.
- **`examples/`**: **11 standalone, Aspire-orchestrated real-world Blood examples** (5 client + 6 server), each with `aspire.config.json`, `apphost/`, `server/`, `client/` (`--smoke` and live dashboard modes), `web/index.html`, and `README.md`. See [examples/README.md](examples/README.md).

> **Security caveat:** Blood's `pkg/tls` and `std.crypto` are pre-alpha and unaudited. Do not treat TLS/crypto layers as production-audited.

## Verification

```sh
# Pure Blood workspace (check, lint, dev + release tests)
blood pkg fetch
blood check
blood lint
blood test --release --all-reaching

# Bidirectional .NET <-> Blood Aspire E2E
dotnet build BSignalR.slnx
dotnet test dotnet/BSignalR.E2E.Tests --filter Category=E2E

# Run any example locally with Aspire
cd examples/client/01-basic-chat-cli
aspire run
```

## Install Example

```blood
Dep {
    name: "bsignalr_client"
    source: .Git { url: "https://github.com/six-tech/BSignalR", tag: "v1.2.1", path: "pkg/bsignalr_client" }
}
```
