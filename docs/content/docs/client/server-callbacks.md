---
title: Server callbacks
description: Receive server-to-client invocations and return client results using service ClientHandler, Channel<HubEvent>, non-capturing fn registries, or bsignalr_gen.
group: Client
order: 40
---

When a hub pushes messages to clients (`Clients.All.SendAsync(...)` or strongly-typed `Hub<T>` proxies) or requests a return value (`InvokeAsync<T>`), the wire frame is an `Invocation` (type `1`) addressed to a case-sensitive `target` name.

## Why Blood avoids stored capturing closures

In Rust `dXn.SignalR`, `client.register("Receive", move |ctx| { ... })` stored `Arc<dyn Fn(InvocationContext) + Send + Sync>` closures inside a registry map. Blood `0.0.19` uses second-class closures only — closures are passed inline to calls and never stored in locals, structs, or enums.

BSignalR provides three idiomatic replacements:

| Approach | Best for | State handling |
| --- | --- | --- |
| **`service ClientHandler`** | Structured apps and testable handlers | Hold state in a `layer` struct or `Shared<State>` provided at the call site. |
| **`EventStream` (`Channel<HubEvent>`) pull API** | Loops, UI event pumps, and actor-style tasks | Owned local variables right inside your `while` receive loop. |
| **`CallbackRegistry` (`register_callback` / `dispatch_with`)** | Target-indexed dispatch | ID-keyed table dispatched with inline second-class closures. |

The exact `ClientHandler` contract implemented by both hand-written layers and `bsignalr_gen`-emitted `pub layer <Client>Dispatcher: bsignalr_client.ClientHandler needs { <Client> }` layers is:

```blood
pub service ClientHandler {
    fn on_invoke(target: str, args: [bsignalr_protocol.Payload]) -> Option<bsignalr_protocol.Payload> fails { bsignalr_protocol.ProtocolError }
}
```

For strongly-typed dispatch without manual argument indexing, annotate a contract with `/// @hub_client` and let [`bsignalr_gen`](../server/codegen-and-typed-clients.md) emit the callback dispatcher implementing `ClientHandler`.

## Consuming `HubEvent` via `EventStream` (`Channel<HubEvent>`)

The pull API keeps control flow linear and avoids deadlocks: completions, stream items, and keep-alives keep flowing on the transport loop while your consumer task processes callback events in arrival order.

- Target matching is exact and case-sensitive (matching ASP.NET Core SignalR server-to-client calls).
- Callback subscriptions belong to the logical client and survive reconnects.
- An invocation for an unknown target is logged as a warning; if the server expects a result (`invocation_id: .Some(_)`), the client replies with an error completion so the server does not hang.

## Client results (`invocation_id: .Some(id)`)

ASP.NET Core 7+ and `bsignalr_server` can wait for a value from one client (`SingleClientProxy.invoke`). On the wire, that server-to-client call is simply an `Invocation` carrying `invocation_id: .Some(id)`.

Rules enforced by the client:

- **Answer at most once:** The first `Completion` sent for `id` wins; a second attempt is rejected locally as a protocol error and emits nothing.
- **Unanswered calls fail fast:** If a callback finishes without sending a result (or fails to parse arguments), the client answers with `CompletionOutcome.Error { message: "Client didn't provide a result." }` (or `"Client failed to parse argument(s)."`), matching the official .NET client.
- **Plain `SendAsync` rejects completion:** Calls with `invocation_id: .None` cannot receive a `Completion`.
- **Stateful reconnect compatibility:** Client-result answers travel on the logical connection that received the call, so they survive a transparent stateful resume; after an ordinary reconnect, the server has forgotten the invocation ID.

## Ordering and blocking

Keep slow work off the transport loop itself. Because `ClientHandler` dispatch and `Channel<HubEvent>` consumption run outside the low-level frame reader, an in-flight callback that invokes back into the hub still receives its `Completion` without deadlocking.

Next: [Hub protocols](./hub-protocols.md) covers JSON and MessagePack payload decoding rules.
