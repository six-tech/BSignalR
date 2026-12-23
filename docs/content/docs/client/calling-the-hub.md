---
title: Calling the hub
description: Unary invoke, fire-and-forget send, server-to-client streaming, client-to-server upload streaming, cancellation, and concurrency in bsignalr_client.
group: Client
order: 30
---

SignalR defines three invocation patterns from client to server, each mapped cleanly to `HubMessage` variants in `bsignalr_protocol`:

| Call | Wire message | Caller receives | Use when |
| --- | --- | --- | --- |
| `invoke` | `Invocation` (type `1`, with `invocation_id`) | Result payload or hub error on `Completion` (type `3`) | You need the return value or completion confirmation. |
| `send` | `Invocation` (type `1`, `invocation_id: .None`) | Acceptance status once queued/sent | Fire-and-forget notifications; server must **not** send a `Completion`. |
| `stream` / `enumerate` | `StreamInvocation` (type `4`, with `invocation_id`) | Sequence of `StreamItem` (type `2`) ending with `Completion` (type `3`) | Server-to-client streams. |

## Building outbound invocations (`bsignalr_protocol.Invocation`)

At the protocol layer, `Invocation` encodes arguments once in the active protocol's format and shares immutable bytes with stateful replay buffers:

```blood
let inv: bsignalr_protocol.Invocation =
    bsignalr_protocol.Invocation.create_single("Add")
        .with_invocation_id("1")
        .with_argument_json("2")
        .with_argument_json("3")

let frame: Vec<u8> = inv.json_record()
```

For MessagePack connections, arguments are appended as raw MessagePack bytes via `.with_raw_msgpack_argument(...)` so wire payloads stay encoded once without redundant round-trips.

## Unary `invoke`

`invoke` allocates a monotonic invocation ID (`"1"`, `"2"`, ...), tracks a pending completion slot, and waits for the matching `Completion` message (`CompletionOutcome`):

- **`.Void`:** Hub method returned void/unit (or normal completion without result).
- **`.Value { value }`:** Hub method returned a JSON or MessagePack `Payload`. Decode JSON with `value.decode_json<T>()` or case-insensitive fallback `value.decode_json_ci<T>(known_fields)`.
- **`.Error { message }`:** Hub method threw or failed validation; returned as a hub error preserving the server message.

Because `CompletionOutcome` is a closed enum, a wire JSON `Completion` carrying both `result` and `error` is rejected immediately as a `ProtocolError`.

Pending invocations always settle: ordinary drops fail them with a transport error, `pause()` fails them with a paused error, server closes fail them with close metadata, and local stop fails them with a local-close error. Only [stateful reconnect](./reconnection.md#stateful-reconnect) keeps pending invocations alive across an ungraceful drop.

## Fire-and-forget `send`

`send` emits an `Invocation` with `invocation_id: .None`. Per SignalR protocol invariants, the server executes the method without sending a `Completion` frame back.

:::warning `send` confirms queueing, not server execution
Without stateful reconnect, a `send` accepted immediately before `stop()` or `pause()` may be dropped before leaving the socket. Use `invoke` whenever delivery confirmation matters.
:::

With stateful reconnect active, `send` respects the bounded replay buffer (`100_000` bytes by default) and waits for server `Ack` frames when the buffer is full.

## Server-to-client streaming

A streaming call emits `StreamInvocation` (type `4`). The server responds with zero or more `StreamItem` frames (type `2`) followed by a `Completion` frame (type `3`, `.Void` on normal completion or `.Error` on failure).

- Items arrive strictly in sequence order.
- Cancelling or dropping an active stream removes the local entry and sends one `CancelInvocation` (type `5`) so the server stops producing items.
- Finishing a stream after a normal completion does **not** emit a redundant cancel frame.

## Client-to-server upload streaming

Upload streams attach unique `stream_ids` to an `Invocation` (type `1`) or `StreamInvocation` (type `4`). The client pumps each item as a `StreamItem` (type `2`) keyed by its `stream_id`, followed by a `Completion` (type `3`) closing that upload stream:

- Normal completion sends `CompletionOutcome.Void`.
- Serialization error or cancellation sends `CompletionOutcome.Error`.
- Each upload stream stays bound to the logical connection that accepted its parent call; if that logical connection ends or an ordinary reconnect starts a new one, the upload pump stops cleanly.

## Headers and tracing

Headers (`Map<str, str>`) exist **exclusively** on hub application messages (`1..=5`: `Invocation`, `StreamItem`, `Completion`, `StreamInvocation`, `CancelInvocation`). Control messages (`Ping`, `Close`, `Ack`, `Sequence`) never carry headers. Outgoing invocation hooks can attach W3C `traceparent`/`tracestate` headers to `1..=5`.

## Concurrency

Shared client handles route all outbound traffic into the single-owner transport loop rather than locking a mutable socket across tasks. Multiple concurrent `invoke`, `send`, and streaming calls multiplex cleanly over one physical WebSocket connection.

Next: [Server callbacks](./server-callbacks.md) and [Hub protocols](./hub-protocols.md).
