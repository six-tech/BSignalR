---
title: Reconnection
description: Automatic reconnect policies backed by pkg/schedule, ordinary vs stateful reconnect, Ack/Sequence replay, and duplicate suppression.
group: Client
order: 90
---

When a transport drops unexpectedly, what happens next depends on whether automatic reconnection is enabled and whether the hub negotiated **stateful reconnect**.

## Automatic reconnection policies

By default, no retry policy runs: an ungraceful drop fails pending work, fires `on_closed`, and transitions to `Disconnected`. Opt in with a policy driven through Blood `pkg/schedule` (`caps: [.Clock]`):

| Policy | Behavior |
| --- | --- |
| No reconnect (default) | Zero retries; fail fast on drop. |
| Default retry policy | Delays `0s`, `2s`, `10s`, `30s`, then stops (matching official SignalR clients). |
| Constant delay | Fixed delay up to an optional max attempt count. |
| Linear backoff | `initial + increment * attempt`, capped at `max_delay`. |
| Exponential backoff | `initial * factor^attempt`, capped at `max_delay`. |
| Delay list | Explicit sequence of delays, then stops. |

## Ordinary reconnect

Without stateful reconnect, every reconnect creates a **new logical connection**:

- Pending invocations and open streams fail with a transport error.
- Messages sent while disconnected are lost.
- Server-side state keyed by connection ID (groups, `Context.Items`) resets, so clients must rejoin groups.
- Registered `ClientHandler` handlers and `Channel<HubEvent>` subscriptions remain active.

## Stateful reconnect

ASP.NET Core 8+ stateful reconnect buffers unacknowledged trackable frames (`1..=5`: `Invocation`, `StreamItem`, `Completion`, `StreamInvocation`, `CancelInvocation`) on both client and server using `bsignalr_protocol.StatefulMessageBuffer` (default `100_000` bytes).

```blood
// StatefulMessageBuffer assigns monotonic sequence IDs starting at 1
// for trackable message types (1..=5) only.
let buf: bsignalr_protocol.StatefulMessageBuffer =
    bsignalr_protocol.StatefulMessageBuffer.new(100_000)
```

### Wire and replay invariants

- **Negotiate flag:** Uses query `useStatefulReconnect=true` and JSON boolean `"useStatefulReconnect": true` (never `useAck`).
- **Sequence IDs start at `1`:** Control messages (`Ping`, `Close`, `Ack`, `Sequence`) are never tracked or sequenced.
- **Duplicate suppression:** Incoming trackable frames with `current_id <= latest_received_seq_id` are dropped silently.
- **Transparent resume:** After an ungraceful WebSocket drop (calling `WsSession.abort` / `SignalRClient.drop_transport()` without sending an RFC 6455 `Close(1000)` frame, since sending a graceful close instructs ASP.NET Core and `bsignalr_server_http` to dispose the logical session), `SignalRClient.resume_live()` reconnects to the same `?id=<connectionToken>` without negotiating or handshaking again, preserves `connection_token()` / `connection_id()`, exchanges `Sequence` (type `9`) messages, replays unacknowledged frames, and keeps pending invocations alive.
- **Fallback:** If the server returns `404` (connection expired) or sends a `Close`, server timeout, or protocol violation, the buffer is disposed, pending work fails, and normal reconnection proceeds with a fresh `/negotiate`.

Stateful reconnect requires WebSockets and negotiation (`skip_negotiation` disables it).

Next: [TLS](./tls.md) explains Blood `0.0.19` TLS caveats and how to swap an audited provider.
