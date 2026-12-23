---
title: Sans-I/O and parity
description: "Drive the pure caps: [] ConnectionMachine and step_connection state machine, implement runtime adapter services, and verify against the vendored 797-test ASP.NET Core parity manifest."
group: Server
order: 260
---

`bsignalr_server` isolates every SignalR server protocol transition inside a pure Sans-I/O state machine (`caps: []`, zero sockets, zero filesystem I/O, zero `unsafe`) so custom hosts and deterministic tests drive the exact same code path as `bsignalr_server_http`.

## `ConnectionMachine` and `step_connection`

```mermaid
flowchart TB
  Frame["RawFrame + now_ms"] --> Machine["ConnectionMachine\n(bsignalr_server, caps: [])"]
  Snap["ConnectionSnapshot"] <--> Machine
  Machine --> Actions["ServerAction list"]
  Actions --> HttpHost["bsignalr_server_http\n(pkg/http HTTP/1.1)"]
  Actions --> Tests["Tasks.Deterministic + SimClock\n(test_support)"]
```

- **Closed `ConnectionPhase`:** `AwaitingHandshake | Active | Reconnecting | Closing | Closed` — never coupled booleans.
- **`ConnectionSnapshot`:** Captures schema version, connection ID, negotiated protocol/version, handshake completion, user identity, items, and timestamps.
- **`step_connection(mut state, input) -> Vec<ServerAction>`:** Consumes inbound `RawFrame` or timer ticks and emits deterministic `ServerAction` values (`SendFrame`, `PersistSnapshot`, `InvokeHub`, `StartServerStream`, `PushClientStreamItem`, `CompleteClientStream`, `CancelInvocation`, `ResolveClientResult`, `AckReceived`, `SequenceReceived`, `CloseConnection`).

## Runtime adapter `service` seams

Host `bsignalr_server` over any custom transport or scheduler by providing four pure contracts:

| `service` | Responsibility |
| --- | --- |
| `FrameSink` | Sends outbound `RawFrame` messages and closes the physical connection. |
| `GroupStore` | Stores connection-to-group memberships (backed by `std.SecureMap.with_key(SipKey)`). |
| `Clock` | Supplies monotonic/epoch timestamps (`SimClock` in deterministic tests). |
| `TimerScheduler` | Schedules and cancels handshake, inactivity, and client-result deadlines. |

## Upstream 797-test ASP.NET Core parity manifest

`tests/parity/test-parity-manifest.json` is vendored verbatim from `dXn.SignalR v1.2.0` (`e466ef53`) and catalogs **797** upstream ASP.NET Core SignalR tests (`dotnet/aspnetcore`).

- Every ported test maps back to an upstream parity entry; `.NET`-only entries carry explicit exclusion reasons.
- `bsignalr_server`'s `test_support` module exposes reusable `HubLifetimeManager` (12-spec) and `ScaleoutHubLifetimeManager` (23-spec) conformance runners.
- All server suites run deterministically via `std.tasks.Tasks.Deterministic` + `SimClock` with zero live sockets.

See [Testing](../project/testing.md) for exact workspace commands and [Architecture](../project/architecture.md) for the full package map.
