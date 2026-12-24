# Changelog

All notable changes to `BSignalR` are documented in this file.

## [1.2.4](https://github.com/six-tech/BSignalR/compare/v1.2.3...v1.2.4) - 2026-12-24

### Features

- **Web / Browser WASM client (`pkg/bsignalr_client_wasm`):** pure `caps: []`, zero-`unsafe` `wasm32-unknown-unknown` `--emit cdylib` SignalR client engine + JS transport bridge (`bsignalr-wasm-client.mjs`) supporting WebSockets (JSON & MessagePack, negotiated + `skipNegotiation`), Server-Sent Events (JSON), Long Polling (JSON), streaming, groups, and Bearer auth; verified live in Node Vitest and Playwright Chromium.
- **iOS / Apple C-ABI staticlib & SwiftPM wrapper (`pkg/bsignalr_client_cabi`):** zero-`unsafe` C-ABI library targeting `ios-arm64`, `ios-sim-arm64`, and `maccatalyst-arm64` (`--emit staticlib --emit-header`) with generated `bsignalr_cabi.h`, SwiftPM `BSignalRClient`, XCFramework script, and macOS CI verification.
- **Android JNI harness & test app (`tests/android-harness`, `tests/android-app`):** zero-`unsafe` Blood harness targeting `aarch64-linux-android` (`--emit cdylib`), thin NDK C JNI bridge, build script, and Gradle instrumentation app.
- **Documentation & README:** added [Platforms guide](docs/content/docs/client/platforms.md), updated [Limitations](docs/content/docs/client/limitations.md) and [Architecture](docs/content/docs/project/architecture.md), and added `.NET 10` vs `BSignalR` performance comparison tables in `README.md`.

## [1.2.3](https://github.com/six-tech/BSignalR/compare/v1.2.2...v1.2.3) - 2026-12-23

### Other

- *(ws)* 64KB recv_upto, skip redundant WouldBlock recv, lazy IoSlot watch flags
- *(server)* add send_text_bytes and lock-free worker-local PerfWsState

## [1.2.3](https://github.com/six-tech/BSignalR/compare/v1.2.2...v1.2.3) - 2026-12-23

## [1.2.3](https://github.com/six-tech/BSignalR/compare/v1.2.2...v1.2.3) - 2026-12-23

## [1.2.3](https://github.com/six-tech/BSignalR/compare/v1.2.2...v1.2.3) - 2026-12-23

### Other

- *(client)* direct WsWritePipe frame encode and zero-alloc stream consumer
- *(client)* zero-spin 1-syscall blocking recv_upto fast path on timeout=0
- *(client)* single-inflight InvocationRegistry fast slot and zero-clone invoke path
- *(ws)* 64KB recv_upto, skip redundant WouldBlock recv, lazy IoSlot watch flags

## [1.2.3](https://github.com/six-tech/BSignalR/compare/v1.2.2...v1.2.3) - 2026-12-23

## [1.2.3](https://github.com/six-tech/BSignalR/compare/v1.2.2...v1.2.3) - 2026-12-23

## [1.2.3](https://github.com/six-tech/BSignalR/compare/v1.2.2...v1.2.3) - 2026-12-23

### Other

- *(protocol)* zero-copy JSON decode bitmask, SIMD memchr, and memcpy helpers

## [1.2.2] - 2026-12-23

- **Cloudflare Workers & Durable Objects (`pkg/bsignalr_cloudflare`):** ported pure `caps: []` 12-module Cloudflare adapter (WebSocket hibernation, edge JSON ping auto-response, zero-alloc MsgPack ping fast-path, HMAC-SHA256 stateless `/negotiate`, multiplexed alarms, multi-shard coordinator; 41/41 tests incl. 23-spec scaleout).
- **WASM fixtures, `workerd` & `@microsoft/signalr` JS interop (`tests/cloudflare-fixture`, `tests/wasm-fixture`, `tests/e2e-scenarios`, `tools-node/`):** compiled Blood `0.0.19` `wasm32-unknown-unknown` `bsignalr_cf.wasm` and `bsignalr_wasm_fixture.wasm`, verified `workerd` hibernation (`6/6`), live `@microsoft/signalr` JS interop vs `blood-test-server` (`7/7`) and `wrangler dev` (`9/9`), and added `e2e.yml` CI coverage with `clang-19` / `lld-19`.
- **4-way Aspire `.NET` vs `Blood` performance suite (`dotnet/BSignalR.PerfReference`, `tests/perf`, `PerfHub`, `.github/workflows/perf.yml`):** benchmarks `dotnet->dotnet`, `blood->blood`, `blood->dotnet`, and `dotnet->blood` across `invoke-latency`, `fan-in`, `send-throughput`, and `stream-throughput` (JSON & MessagePack).
- **Major Blood client & server performance optimizations (beating `.NET 10` on 8/8 local workloads by 1.51×–3.29×):**
  - `bsignalr_server_http`: direct-in-worker WS dispatch (`run_ws_duplex_direct` + `SharedLiveHubState`), zero-copy `WsServer.swap_tx`, reusable 64 KB buffers, stack `[WaitSource; N]` wait arrays, and batched `out_chan` drain.
  - `bsignalr_server`: filterless unary dispatch fast path eliminating 4× redundant `HubConnectionContext` clones and 2× redundant method lookups, O(dirty) `DefaultHubLifetimeManager.drain_all_outbound`, and optional `record_activities`.
  - `bsignalr_client`: O(1) head-cursor pending queues, 4 KB CSPRNG mask pool, conditional `IoSlot.io` rearm, zero-alloc direct JSON/MessagePack `Invocation` encoding (`WsSession.send_raw_bytes`), in-place slot-reusing `InvocationRegistry`, and structured async write-coalescing pipeline (`WsWritePipe`, `SignalRClient.with_pipelined_ws`, `send_live`, `invoke_live`).

## [1.2.1] - 2026-12-23

- **Multi-hub HTTP host (`bsignalr_server_http`):** added optional `health_path` (`GET /health` → `200 {"status":"ready"}`), `CustomHttpRouteHook`, stateful `run_with_http` / `run_with_http_linear`, `DispatchResponse.{text, bytes}`, and multi-hub `SignalRRoute` / `BoundSignalRServer.bind_routes`.
- **Interop & codegen fixes:**
  - `bsignalr_client`: send `HandshakeRequest` `version: 2` when `use_stateful_reconnect` is negotiated (fixes live ASP.NET Core 10 stateful reconnect).
  - `bsignalr_gen`: omit duplicate leading `__hub` argument on emitted dot-calls (`__hub.method(...)`).
- **`.NET 10` + Aspire `17.0.1` bidirectional interop:** added `BSignalR.slnx`, `aspire.config.json`, `global.json`, `Directory.Build.props`, `dotnet/BSignalR.TestService`, `dotnet/BSignalR.TestProxy`, `dotnet/BSignalR.AppHost` (with cross-OS `BloodBuild` helper), `dotnet/BSignalR.E2E.Tests` (46/46 passing across `.NET → Blood`, `Blood → .NET`, and `Blood → Blood`), `tests/blood-test-server`, and `tests/blood-interop-client`.
- **11 native Aspire-orchestrated real-world examples:** `examples/client/01..05-*` and `examples/server/01..06-*` (all 22 Blood packages registered in the 30-member `workspace.blood`).
- **CI:** added `.github/workflows/e2e.yml` covering `.NET` build/unit tests, bidirectional Aspire E2E, all 11 example AppHost builds, all 22 Blood example builds, and all 11 live `--smoke` runs.

## [1.2.0] - 2026-12-23

- Initial port of `dXn.SignalR v1.2.0` (`e466ef53`) to Blood (`0.0.19`).
- 6-package capability-isolated workspace:
  - `bsignalr_protocol` (`caps: []`)
  - `bsignalr_msgpack` (`caps: []`)
  - `bsignalr_server` (`caps: []`)
  - `bsignalr_gen` (`caps: [.Fs, .Env, .Process, .Stdio]`)
  - `bsignalr_server_http` (`caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]`)
  - `bsignalr_client` (`caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]`)
- Vendored upstream ASP.NET Core 797-test parity manifest at `tests/parity/test-parity-manifest.json`.
