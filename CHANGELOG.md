# Changelog

All notable changes to `BSignalR` are documented in this file.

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
