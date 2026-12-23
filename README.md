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
| `bsignalr_cloudflare` | `pkg/bsignalr_cloudflare` | `[]` | Cloudflare Workers & SQLite Durable Objects adapter (WebSocket hibernation, edge JSON ping auto-response, zero-alloc MsgPack ping fast-path, HMAC-SHA256 stateless `/negotiate`, multiplexed alarms, multi-shard coordinator) |

## Aspire, .NET Interop, Cloudflare/`workerd` & Performance

- **`dotnet/` + `BSignalR.slnx` + `aspire.config.json`**: Aspire `17.0.1` AppHost orchestrating `BSignalR.TestService` (ASP.NET Core SignalR server + `/perf`), `BSignalR.TestProxy` (fault-injecting HTTP CONNECT proxy), `tests/blood-test-server`, optional `wrangler dev` Cloudflare Worker (`Servers:Cloudflare=true`), and `dotnet/BSignalR.E2E.Tests` covering:
  - Bidirectional E2E: `.NET` official `HubConnection` → Blood, Blood → `.NET`, and Blood → Blood (`46/46`)
  - 4-way Performance Comparison (`Category=Performance`, `BSIGNALR_PERF_WORKLOADS=all`, `BSIGNALR_PERF_SCALE=quick|full`): `dotnet->dotnet`, `blood->blood`, `blood->dotnet`, and `dotnet->blood` (`artifacts-temp/perf/comparison-<scale>.{json,md}`)
- **`tests/`**: `blood-test-server`, `blood-interop-client`, `perf` (`bsignalr_perf`), `e2e-scenarios` (`bsignalr_e2e_scenarios`), `cloudflare-fixture` (Blood `wasm32-unknown-unknown` `bsignalr_cf.wasm` inside Workers + SQLite DO), `wasm-fixture` (`bsignalr_wasm_fixture.wasm`), and `parity/`. See [tests/README.md](tests/README.md).
- **`tools-node/`**: `@cloudflare/vitest-plugin` `workerd` runtime tests (`pnpm --dir tools-node test:workerd`), official `@microsoft/signalr` JS client interop (`test:interop`), `wasm-host/`, and Playwright browser smoke test.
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
    source: .Git { url: "https://github.com/six-tech/BSignalR", tag: "v1.2.2", path: "pkg/bsignalr_client" }
}
```
