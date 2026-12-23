---
title: Lifecycle
description: Closed ConnectionStatus state machine, generation counters, liveness timers, suspension detection, graceful stop, and pause/resume in ClientLifecycle.
group: Client
order: 80
---

`bsignalr_client` models connection state through the pure Sans-I/O `ClientLifecycle` state machine using a closed `ConnectionStatus` enum and monotonic `generation: u64` counters — never coupled booleans (`is_connected`, `is_reconnecting`, `is_paused`).

## Closed `ConnectionStatus`

```mermaid
flowchart TB
  Disconnected["Disconnected"] -->|start| Connecting["Connecting"]
  Connecting -->|complete gen| Connected["Connected"]
  Connecting -->|fail gen| Disconnected
  Connected -->|drop + policy| Reconnecting["Reconnecting"]
  Reconnecting -->|complete gen| Connected
  Reconnecting -->|exhausted / fail| Disconnected
  Connected -->|pause| Paused["Paused"]
  Paused -->|resume| Reconnecting
  Connected -->|local stop| Disconnecting["Disconnecting"]
  Disconnecting -->|closed| Disconnected
```

| Status | Meaning |
| --- | --- |
| `Disconnected` | Initial state, failed start, server close without reconnect permission, exhausted retries, or completed stop. |
| `Connecting` | Negotiating, connecting transport, and awaiting handshake completion. |
| `Connected` | Active handshake-completed transport, or transparent stateful resume in progress. |
| `Reconnecting` | Automatic, manual, or `resume` / `resume_live` reconnect loop running. |
| `Paused` | Stopped by `pause()`; keep-alive and automatic reconnect halted until `resume()`. |
| `Disconnecting` | Local shutdown in flight via `disconnect()` or `close(move client)`. |

Inspect live state via `SignalRClient.{status, generation, connection_id, connection_token, active_transport}` and drive transitions via `start`, `start_live`, `pause`, `resume`, `drop_transport`, `resume_live`, `disconnect`, and `close`.

Every start and reconnect attempt captures a monotonic `generation`. `pause`, `disconnect`, `close`, and remote close advance the generation so stale transport callbacks or superseded connection attempts can never corrupt the current state.

## Liveness timers (`bsignalr_protocol.LivenessTracker`)

Timer intervals follow ASP.NET Core SignalR defaults and run against `service ClockSource` so tests can drive exact virtual timestamps deterministically:

| Timer | Default | Role |
| --- | --- | --- |
| Keep-alive interval | `15s` | Sends `Ping` (type `6`) after idle outbound periods and immediately after handshake. |
| Server timeout | `30s` | Drops the transport if no inbound message arrives in time. |
| Handshake timeout | `15s` | Bounds waiting for the JSON + `0x1E` handshake response. |
| Connect timeout | `120s` | Bounds `/negotiate` and opening the transport. |
| Close timeout | `5s` | Bounds graceful shutdown while flushing queued frames and `Close`. |

:::warning Keep timers proportional
Keep the client's server timeout at least twice the server's `KeepAliveInterval`, and the client's keep-alive interval at most half the server's `ClientTimeoutInterval`.
:::

WebSockets and Server-Sent Events run keep-alive and server-timeout checks. Long Polling runs neither.

### Suspension detection

If a timer tick arrives more than one keep-alive interval late (OS sleep or process pause):

- If inbound traffic was seen within the server timeout, send an immediate `Ping`.
- Otherwise, treat the connection as timed out immediately and trigger reconnection (a server timeout is never transparently resumed, even with stateful reconnect).

## Server-initiated close

When a `Close` message (type `7`) arrives:

- `error: .None` is a clean close; `error: .Some("")` is treated as an error close.
- If `allow_reconnect` is `.Some(true)`, the client runs the reconnect policy.
- Otherwise, pending invocations fail with close details, status transitions to `Disconnected`, and `on_closed` fires.

Next: [Reconnection](./reconnection.md) covers backoff policies via `pkg/schedule` and stateful replay buffers.
