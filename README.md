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
| `bsignalr_client_wasm` | `pkg/bsignalr_client_wasm` | `[]` | Browser WebAssembly (`wasm32-unknown-unknown` `--emit cdylib`) SignalR client engine + JS bridge (`WebSocket`, SSE, Long Polling, JSON & MessagePack) |
| `bsignalr_client_cabi` | `pkg/bsignalr_client_cabi` | `[.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]` | Zero-`unsafe` C-ABI & iOS/Apple staticlib (`ios-arm64`, `ios-sim-arm64`, `maccatalyst-arm64`) with generated `bsignalr_cabi.h` and SwiftPM wrapper (`swift/`) |

## Aspire, .NET Interop, Cloudflare/`workerd` & Performance

| Area | Paths | What It Covers |
| --- | --- | --- |
| **Aspire AppHost & .NET Interop** | `dotnet/`, `BSignalR.slnx`, `aspire.config.json` | Aspire `17.0.1` AppHost orchestrating `BSignalR.TestService` (ASP.NET Core SignalR server + `/perf`), `BSignalR.TestProxy` (fault-injecting HTTP CONNECT proxy), `tests/blood-test-server`, and optional `wrangler dev` Cloudflare Worker (`Servers:Cloudflare=true`). |
| **Bidirectional E2E Suite** | `dotnet/BSignalR.E2E.Tests` (`Category=E2E`) | Full bidirectional interop (`46/46`): official `.NET` `HubConnection` → Blood, Blood → `.NET`, and Blood → Blood. |
| **4-Way Performance Suite** | `dotnet/BSignalR.E2E.Tests` (`Category=Performance`) | Interleaved 3-round median benchmarks (`BSIGNALR_PERF_WORKLOADS=all`, `BSIGNALR_PERF_SCALE=quick\|full`) across `dotnet->dotnet`, `blood->blood`, `blood->dotnet`, and `dotnet->blood` (`artifacts-temp/perf/comparison-<scale>.{json,md}`). |
| **Blood Test, Mobile & WASM Fixtures** | `tests/` ([tests/README.md](tests/README.md)) | `blood-test-server`, `blood-interop-client`, `perf` (`bsignalr_perf`), `e2e-scenarios` (`bsignalr_e2e_scenarios`), `cloudflare-fixture` (`bsignalr_cf.wasm` inside Workers + SQLite DO), `wasm-fixture`, `android-harness` (`aarch64-linux-android` JNI `cdylib`), `android-app` (Gradle instrumentation app), and `parity/`. |
| **Cloudflare `workerd` & JS Interop** | `tools-node/` | `@cloudflare/vitest-plugin` `workerd` runtime tests (`pnpm --dir tools-node test:workerd`), official `@microsoft/signalr` JS client interop (`test:interop`), `wasm-host/`, and Playwright browser smoke test. |
| **Real-World Aspire Examples** | `examples/` ([examples/README.md](examples/README.md)) | **11 standalone, Aspire-orchestrated Blood examples** (5 client + 6 server), each with `aspire.config.json`, `apphost/`, `server/`, `client/` (`--smoke` and live dashboard modes), `web/index.html`, and `README.md`. |

## Performance: ASP.NET Core SignalR (.NET 10) vs BSignalR (Blood 0.0.19)

Measured locally on Windows 10.0.26300 (x64, 16 cores), `.NET 10.0.0`, `blood 0.0.19` (`v1.2.3` / `1553f3c`, release builds, `quick` scale, 3 interleaved rounds, median).

### Head-to-Head Summary (Aspire Orchestrated: `dotnet->dotnet` vs `blood->blood`)

| Workload | Protocol | Metric | .NET 10 (`dotnet->dotnet`) | BSignalR (`blood->blood`) | Gain (BSignalR vs .NET 10) |
| --- | --- | --- | ---: | ---: | ---: |
| `invoke-latency` | `json` | p50 (µs) ↓ | 257.70 µs | **109.10 µs** | **2.36× faster** (−57.7%) |
| `invoke-latency` | `messagepack` | p50 (µs) ↓ | 232.30 µs | **105.20 µs** | **2.21× faster** (−54.7%) |
| `fan-in` (8 clients) | `json` | calls/sec ↑ | 21,168 | **53,659** | **2.53× faster** (+153.5%) |
| `fan-in` (8 clients) | `messagepack` | calls/sec ↑ | 23,427 | **56,007** | **2.39× faster** (+139.1%) |
| `send-throughput` | `json` | sends/sec ↑ | 264,459 | **1,712,329** | **6.47× faster** (+547.5%) |
| `send-throughput` | `messagepack` | sends/sec ↑ | 222,350 | **1,023,542** | **4.60× faster** (+360.3%) |
| `stream-throughput` | `json` | items/sec ↑ | 164,841 | **1,543,448** | **9.36× faster** (+836.3%) |
| `stream-throughput` | `messagepack` | items/sec ↑ | 291,388 | **5,503,577** | **18.89× faster** (+1,788.7%) |

### Full 4-Way Interop Matrix (Aspire Orchestrated)

| Workload | Protocol | Metric | `dotnet->dotnet` | `dotnet->blood` | `blood->dotnet` | `blood->blood` |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| `invoke-latency` | `json` | p50 (µs) ↓ | 257.70 | 212.80 | 161.30 | **109.10** |
| `invoke-latency` | `messagepack` | p50 (µs) ↓ | 232.30 | 218.70 | 162.60 | **105.20** |
| `fan-in` (8 clients) | `json` | calls/sec ↑ | 21,168 | 24,224 | 7,606 | **53,659** |
| `fan-in` (8 clients) | `messagepack` | calls/sec ↑ | 23,427 | 35,877 | 43,568 | **56,007** |
| `send-throughput` | `json` | sends/sec ↑ | 264,459 | 297,308 | 497,364 | **1,712,329** |
| `send-throughput` | `messagepack` | sends/sec ↑ | 222,350 | 266,904 | 227,087 | **1,023,542** |
| `stream-throughput` | `json` | items/sec ↑ | 164,841 | 195,280 | 1,053,075 | **1,543,448** |
| `stream-throughput` | `messagepack` | items/sec ↑ | 291,388 | 266,833 | 1,250,469 | **5,503,577** |

### Direct Loopback (`blood->blood`, No Aspire DCP Proxy: `v1.2.2` vs `v1.2.3`)

Aspire's default `WithHttpEndpoint` proxies traffic through DCP's Go TCP reverse proxy (~65–90 µs per RTT). Measuring `bsignalr_perf` directly against `blood-test-server` on loopback isolates raw BSignalR performance:

| Workload | Protocol | Metric | `v1.2.2` Direct | `v1.2.3` Direct | Gain (`v1.2.3` vs `v1.2.2`) |
| --- | --- | --- | ---: | ---: | ---: |
| `invoke-latency` | `json` | p50 (µs) ↓ | 98.9 µs | **43.7 µs** | **2.26× faster** (−55.8%) |
| `invoke-latency` | `messagepack` | p50 (µs) ↓ | 90.8 µs | **41.1 µs** | **2.21× faster** (−54.7%) |
| `fan-in` (8 clients) | `json` | calls/sec ↑ | 74,801 | **141,995** | **1.90× faster** (+89.8%) |
| `fan-in` (8 clients) | `messagepack` | calls/sec ↑ | 77,012 | **153,404** | **1.99× faster** (+99.2%) |
| `send-throughput` | `json` | sends/sec ↑ | 295,963 | **3,006,615** | **10.16× faster** (+915.9%) |
| `send-throughput` | `messagepack` | sends/sec ↑ | 781,739 | **4,541,326** | **5.81× faster** (+480.9%) |
| `stream-throughput` | `json` | items/sec ↑ | 421,425 | **2,093,802** | **4.97× faster** (+396.8%) |
| `stream-throughput` | `messagepack` | items/sec ↑ | 715,052 | **7,007,709** | **9.80× faster** (+880.0%) |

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
    source: .Git { url: "https://github.com/six-tech/BSignalR", tag: "v1.2.3", path: "pkg/bsignalr_client" }
}
```
