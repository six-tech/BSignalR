# Changelog

All notable changes to `BSignalR` are documented in this file.

## [1.2.0] - Unreleased

- Initial port of `dXn.SignalR v1.2.0` (`e466ef53`) to Blood (`0.0.19`).
- 6-package capability-isolated workspace:
  - `bsignalr_protocol` (`caps: []`)
  - `bsignalr_msgpack` (`caps: []`)
  - `bsignalr_server` (`caps: []`)
  - `bsignalr_gen` (`caps: [.Fs, .Env, .Process, .Stdio]`)
  - `bsignalr_server_http` (`caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]`)
  - `bsignalr_client` (`caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]`)
- Vendored upstream ASP.NET Core 797-test parity manifest at `tests/parity/test-parity-manifest.json`.
