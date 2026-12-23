---
title: Codegen and typed clients
description: 2-stage Blood code generation with bsignalr_gen consuming blood --json map --sig --docs and structured doc annotations to emit deterministic *_gen.blood modules.
group: Server
order: 220
---

Instead of Rust procedural macros (`#[hub]`, `#[hub_method]`, `#[authorize]`, `#[hub_client]`), BSignalR uses **2-stage source code generation** in `pkg/bsignalr_gen` (`caps: [.Fs, .Env, .Process, .Stdio]`). Generated `*_gen.blood` files are plain, reviewable Blood modules that call only public hand-writable `bsignalr_server` and `bsignalr_client` APIs.

## How `bsignalr_gen` works

1. **Stage 1 (scan):** Invokes `blood --json map <target> --sig --docs` and `blood --json map <target> --all` separately (in Blood `0.0.19`, `--all` cannot be combined with `--sig --docs`).
2. **Validate:** Parses structured `/// @...` doc tags and checks SignalR hub rules with a closed `CodegenDiagnostic` enum before emitting any code.
3. **Stage 2 (emit):** Writes deterministic `*_gen.blood` output containing:
   - `discovered_hub_methods()` listing wire method names.
   - `build_hub_descriptor(...)` wiring typed argument decoding, auth metadata, upload streams, and return/stream encoding into `bsignalr_server`'s `HubBuilder`.
   - Strongly-typed server-to-client `<Client>Proxy` structs (`from_client_proxy`, `from_single_client_proxy`, fire-and-forget `send_core`, and client-result `start_invoke`).
   - Strongly-typed client-side callback dispatchers:
     ```blood
     pub layer <Client>Dispatcher: bsignalr_client.ClientHandler needs { <Client> } {
         fn on_invoke(target: str, args: [bsignalr_protocol.Payload]) -> Option<bsignalr_protocol.Payload> fails { bsignalr_protocol.ProtocolError }
     }
     ```

## Structured doc-comment tags

| Tag | Replaces (Rust `dXn.SignalR`) | Meaning |
| --- | --- | --- |
| `/// @hub` or `/// @hub("Name")` | `#[hub]` | Marks a hub `struct` or `impl` block for descriptor generation. |
| `/// @hub_method("WireName")` | `#[hub_method("WireName")]` | Overrides the exposed SignalR wire method name (case-sensitive on the wire). |
| `/// @authorize` | `#[authorize]` | Attaches default authenticated-user requirement. |
| `/// @authorize("PolicyName")` | `#[authorize("PolicyName")]` | Attaches a named authorization policy requirement. |
| `/// @allow_anonymous` | `#[allow_anonymous]` | Explicitly allows anonymous callers (overrides hub-level `@authorize`). |
| `/// @hub_client` or `/// @hub_client("Name")` | `#[hub_client]` | Marks a client callback contract for typed proxy and `<Client>Dispatcher` generation. |

Example annotated hub and client contract:

```blood
/// @hub_client
pub service ChatClient {
    /// @hub_method("ReceiveMessage")
    fn receive_message(user: str, text: str)
}

/// @hub
pub struct ChatHub {
    priv room_prefix: str
}

/// @authorize("Members")
/// @hub_method("SendMessage")
pub fn send_message(hub: ChatHub, user: str, text: str) -> () {
    let _ = hub
    let _ = user
    let _ = text
}
```

## CLI usage and CI drift checking

CLI syntax:

```sh
bsignalr_gen --input <path> [--out <file>] [--check]
```

Run `bsignalr_gen` against a `.blood` file or source directory:

```sh
bsignalr_gen --input pkg/my_app/src --out pkg/my_app/src/hubs_gen.blood
```

In CI, pass `--check` so the command exits non-zero whenever committed `*_gen.blood` files drift from their annotated source definitions:

```sh
bsignalr_gen --input pkg/my_app/src --out pkg/my_app/src/hubs_gen.blood --check
```

## Compile-time / codegen validation rules

Matching ASP.NET Core SignalR and upstream `dxn-signalr-macros`, `bsignalr_gen` rejects invalid hub definitions with structured `CodegenDiagnostic` errors:

- **No generic hub methods:** SignalR wire calls carry no type parameters.
- **No case-insensitive method overloading:** Two public methods whose wire names collide under ASCII case folding (e.g., `Send` and `send`, or two methods mapped via `/// @hub_method("Ping")`) are rejected.
- **Valid special parameters:** Validates injected context parameters (`HubCallerContext`, `HubMethodContext`, `CancelToken`, `ClientStreamReceiver`) separately from positional wire arguments.
- **Valid return shapes:** Distinguishes unary void, unary value, `ServerStream<T>`, fire-and-forget `send`, and client-result `invoke`.

Next: [Streaming and client results](./streaming-and-client-results.md).
