---
title: Streaming and client results
description: Server-to-client streaming (ServerStream), bounded client-to-server upload streaming (StreamTracker), and server-to-client client results (ClientResultsManager).
group: Server
order: 230
---

`bsignalr_server` implements all three advanced ASP.NET Core SignalR invocation patterns across both JSON and MessagePack while staying completely pure (`caps: []`).

## Server-to-client streaming

Streaming hub methods respond to `StreamInvocation` (message type `4`):

- Each yielded item emits a `StreamItem` (type `2`) sharing the caller's `invocation_id`.
- Normal end emits `Completion` (type `3`) with `CompletionOutcome.Void`.
- Error end emits `Completion` (type `3`) with `CompletionOutcome.Error { message }`.
- When the client sends `CancelInvocation` (type `5`), `DefaultHubDispatcher` triggers the stream's cancellation signal and stops producing items immediately.

## Client-to-server upload streaming (`StreamTracker`)

Clients attach `stream_ids` to either `Invocation` (type `1`) or `StreamInvocation` (type `4`). `StreamTracker` tracks bounded per-stream queues (default capacity `stream_buffer_capacity = 10` from `HubOptions`):

- Incoming `StreamItem` frames (type `2`) push into the matching `stream_id` queue.
- `Completion` (type `3`) closes the upload stream cleanly or propagates the client error.
- Stream IDs are registered synchronously during frame dispatch before hub execution starts, so an `Invocation` and its first `StreamItem` arriving in the same read batch never race.

## Server-to-client client results (`ClientResultsManager`)

To ask a specific client for a value (`SingleClientProxy.invoke`, matching ASP.NET Core `ISingleClientProxy.InvokeAsync<T>`):

1. `ClientResultsManager` allocates a unique server invocation ID and stores a pending completion slot keyed via `std.SecureMap` in the target connection.
2. Emits `Invocation` (type `1`) with `invocation_id: .Some(id)` to that single connection.
3. Resolves the slot when `ServerAction.ResolveClientResult` arrives with the matching `Completion` (type `3`), or fails it immediately if the client disconnects, cancels, or returns an error.

:::info No self-deadlock on caller round-trips
`DefaultHubDispatcher` routes `ResolveClientResult` outside the per-connection invocation semaphore, so a hub method awaiting a result from its own caller completes cleanly even when `maximum_parallel_invocations_per_client` is `1`.
:::

Next: [Filters and authorization](./filters-and-authorization.md).
