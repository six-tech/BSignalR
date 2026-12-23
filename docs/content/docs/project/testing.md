---
title: Testing
description: Workspace verification gates, isolated worker stores, upstream ASP.NET Core 797-test parity manifest checks, loopback E2E suites, and documentation verification.
group: Project
order: 310
---

Every Blood package test suite in BSignalR runs through the native `blood` CLI without external servers or Docker. Live bidirectional `.NET` ↔ Blood interoperability suites and the `11` real-world examples are orchestrated with **Aspire `17.0.1`** (`BSignalR.slnx`, `dotnet/BSignalR.AppHost/`, `dotnet/BSignalR.E2E.Tests/`). Loopback suites bind ephemeral IPv4 sockets (`127.0.0.1:0`) with `ListenOptions.reuse_port: false`.

## Verification layers

| Layer | Location | What it proves |
| --- | --- | --- |
| Wire protocol & parity | `pkg/bsignalr_protocol/tests/`, `pkg/bsignalr_msgpack/tests/` | All 35 upstream unit tests, 80 ASP.NET Core parity vectors (including Base64 MessagePack vectors and 100k-deep array skipping), and deterministic SplitMix64 chunk-split property suites (`96` + `29` = `125` tests). |
| Sans-I/O server suites | `pkg/bsignalr_server/tests/` | Deterministic `Tasks.Deterministic` + `SimClock` + `test_support` tests covering `ConnectionMachine`, hubs, groups, streaming, client results, filters, auth refresh, stateful reconnect, `HubLifetimeManager`, `ScaleoutHubLifetimeManager`, and the vendored parity manifest (`361` tests). |
| Codegen & drift checks | `pkg/bsignalr_gen/tests/` | Positive `*_gen.blood` generation, `--check` drift detection, negative validation diagnostics (generics, case-insensitive overloads), and macro runtime / typed-client parity suites (`47` tests). |
| HTTP/1.1 host suites | `pkg/bsignalr_server_http/tests/` | `HttpConnectionDispatcher`, `HttpConnectionManager`, `/negotiate`, `/refresh`, WebSockets, SSE, Long Polling (`DELETE` -> `202 Accepted`, active poll cancellation -> `204 No Content`), and functional loopback tests (`313` tests). |
| Client unit & transport tests | `pkg/bsignalr_client/tests/` | Closed `ConnectionStatus` lifecycle + generation gating, `ClientHandler` / `EventStream` (`Channel<HubEvent>`), auth headers/tokens/cookies, reconnect policies, and WS/SSE/LP framing (`187` tests). |
| Live full-stack loopback E2E | `pkg/bsignalr_client/tests/live_e2e_tests.blood` | `15` real TCP loopback client-to-server scenarios across WebSockets/SSE/Long Polling × JSON/MessagePack, S->C and C->S streaming, callbacks, client results, `/negotiate` v0/v1 + redirect Bearer swap, `/refresh`, stateful replay/dedup, and `bsignalr_gen` hubs. |
| Aspire bidirectional .NET interop | `dotnet/BSignalR.E2E.Tests/`, `tests/blood-test-server/`, `tests/blood-interop-client/` | Orchestrates `BSignalR.TestService` (ASP.NET Core SignalR `10.0.13`), `BSignalR.TestProxy`, `blood-test-server`, and `blood-interop-client` via Aspire `17.0.1` to test `.NET` client → Blood server, Blood client → `.NET` server, and Blood client → Blood server. |
| Real-world Aspire examples | `examples/client/01..05-*`, `examples/server/01..06-*` | `11` standalone Aspire-orchestrated real-world Blood examples (`--smoke` CLI mode and live `web/` dashboard). |
| Cloudflare DO & `workerd` runtime | `pkg/bsignalr_cloudflare/tests/`, `tests/cloudflare-fixture/`, `tools-node/` | `41` Blood hibernation/ping/23-spec scaleout tests (`caps: []`), real Blood `wasm32-unknown-unknown` `bsignalr_cf.wasm` inside Cloudflare `workerd` (`6/6`), and official `@microsoft/signalr` JS client interop (`test:interop`). |
| `.NET` vs Blood Aspire performance | `dotnet/BSignalR.PerfReference/`, `tests/perf/`, `dotnet/BSignalR.E2E.Tests/src/Performance/` | 4-way comparison (`dotnet->dotnet`, `blood->blood`, `blood->dotnet`, `dotnet->blood`) across `invoke-latency`, `stream-throughput`, `send-throughput`, and `fan-in` (`json` & `messagepack`, `quick` & `full` scales) via Aspire `17.0.1` and `.github/workflows/perf.yml`. |
| Docs & link integrity | `docs/scripts/check-links.mjs` | Astro 7 static build, Pagefind search index generation, Shiki `blood` highlighting, Mermaid container rendering, and internal link/anchor verification. |

Total Blood tests at `HEAD`: **`1,048`** (`96` + `29` + `361` + `47` + `313` + `187` + `15`).

## Standard Blood commands

Always run `blood pkg lock` only when changing dependencies; CI and clean checkouts run `blood pkg fetch` against the committed `package.lock`:

```sh
blood pkg fetch
blood check
blood lint
blood test --all-reaching
blood test --release --all-reaching
```

:::info `blood pkg` and `--db`
In Blood `0.0.19`, `blood pkg` rejects `--db` because it does not open a store. Parallel workers pass `--db .blood/worker-<name>` only to `check`, `lint`, `test`, and `map`, and remove temporary `.blood/worker-*` stores before final verification against the default `.blood/store`.
:::

## Upstream parity manifest

`tests/parity/test-parity-manifest.json` is vendored byte-for-byte from `dXn.SignalR v1.2.0` (`e466ef53`) and tracks **797** upstream ASP.NET Core SignalR tests (`dotnet/aspnetcore`). Never alter, delete, or weaken entries in that file.

For tests reading the manifest or fixtures from disk, configure `test_caps: [.Fs, .Env, .Stdio]` in `package.blood` and provide host services explicitly:

```blood
provide { std.sys.SystemFs, std.sys.SystemStdio } {
    // read tests/parity/test-parity-manifest.json
}
```

## Documentation site checks

Run the same three commands CI executes in `.github/workflows/docs.yml`:

```sh
pnpm --dir docs install --frozen-lockfile
pnpm --dir docs build
pnpm --dir docs check:links
```

## GitHub Actions CI

`.github/workflows/ci.yml` runs on pushes to `main`, all pull requests, and `workflow_dispatch`:

- Matrix: `ubuntu-24.04` and `macos-15` (Clang 16+ ensured on Linux).
- Blood version pinned to `BLOOD_VERSION: "0.0.19"` with `~/.blood` cached via `actions/cache@v6`.
- Runs `blood pkg fetch`, `blood check`, `blood lint`, `blood test --all-reaching`, and `blood test --release --all-reaching`.

See [Releasing](./releasing.md) for tag-driven release verification and [Sans-I/O and parity](../server/sans-io-and-parity.md) for `test_support`.
