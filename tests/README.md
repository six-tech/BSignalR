# Tests & Fixtures

This directory contains BSignalR's integration servers, interop clients, performance harnesses, reusable scenario metadata, WebAssembly fixtures, and upstream parity manifest.

| Directory | Package / Target | Purpose |
| --- | --- | --- |
| `blood-test-server/` | `blood_test_server` (`blood_test_server.main`) | Native Blood HTTP/1.1 SignalR server implementing `/test`, `/test-direct`, `/test-longpolling`, `/test-no-websockets`, `/test-stateful`, `/test-auth`, and `/perf` across WebSockets, SSE, Long Polling, JSON, and MessagePack. |
| `blood-interop-client/` | `blood_interop_client` (`blood_interop_client.main`) | Native Blood CLI client exercising `bsignalr_client` against `BSignalR.TestService` or `blood-test-server` across all canonical scenarios. |
| `perf/` | `bsignalr_perf` (`bsignalr_perf.main`) | Release-mode Blood performance client matching `dotnet/BSignalR.PerfReference` CLI flags, scale counts (`quick`/`full`), and single-line JSON output schema across all 4 Aspire pairings (`dotnet->dotnet`, `blood->blood`, `blood->dotnet`, `dotnet->blood`). |
| `e2e-scenarios/` | `bsignalr_e2e_scenarios` (`caps: []`) | Canonical reusable E2E scenario catalog (`core`, `groups`, `streaming`, `upload`, `client-result`, `skipNegotiation`, `stateful`, `auth`, `redirect`), route mappings, and transfer-format matrix tests. |
| `cloudflare-fixture/` | `bsignalr_cf_wasm` + Wrangler Worker (outside root `workspace.blood`) | Cloudflare Workers & SQLite Durable Objects SignalR fixture backed by Blood `wasm32-unknown-unknown` protocol/guard exports and exercised live in `workerd`. |
| `wasm-fixture/` | `bsignalr_wasm_fixture` (outside root `workspace.blood`) | Standalone zero-`unsafe` Blood `wasm32-unknown-unknown --emit cdylib` browser protocol framing fixture (`0x1E`, LEB128 varint, ping detection, handshake validation). |
| `parity/` | `test-parity-manifest.json` | Vendored upstream ASP.NET Core 797-test parity manifest (kept immutable). |

## Out-of-Scope Upstream Fixtures

Upstream `dXn.SignalR` also contains `tests/android-app` and `tests/android-harness`, which target Android JNI/Gradle instrumentation builds. Those Android targets are intentionally out of scope for BSignalR's native Blood / .NET Aspire / `workerd` workspace.

## Performance Comparison

Run all 4 server×client pairings (`dotnet->dotnet`, `blood->blood`, `blood->dotnet`, `dotnet->blood`) through Aspire:

```powershell
$env:BSIGNALR_PERF_WORKLOADS = "all"
$env:BSIGNALR_PERF_SCALE = "quick" # or "full"
dotnet test dotnet/BSignalR.E2E.Tests --filter Category=Performance
```

Results are written to `artifacts-temp/perf/comparison-<scale>.json` and `artifacts-temp/perf/comparison-<scale>.md`.
