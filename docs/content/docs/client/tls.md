---
title: TLS
description: Honest security posture of Blood 0.0.19 pkg/tls and std.crypto, isolation behind service ClientTransport, and swapping in an audited extern service provider.
group: Client
order: 100
---

:::danger Unaudited TLS and cryptography in Blood `0.0.19`
Blood's built-in `pkg/tls` and `std.crypto` packages are **pre-alpha and unaudited**. BSignalR makes **no production-security claims** for `pkg/tls` or `std.crypto`. Do not treat connections relying on `pkg/tls` as equivalent to `rustls` or OS-audited TLS stacks until those implementations receive independent security review.
:::

## How BSignalR isolates `pkg/tls`

Rather than compiling `pkg/tls` types into core protocol or public client configuration APIs:

1. `bsignalr_protocol`, `bsignalr_msgpack`, and `bsignalr_server` remain strictly `caps: []` with zero dependency on `pkg/http` or `pkg/tls`.
2. `bsignalr_client` hides `pkg/http` and `pkg/tls` completely behind its `service ClientTransport` ACL seam. No `pkg/tls` type appears in `bsignalr_client`'s public API signatures.
3. `workspace.blood` grants transitive TLS capabilities strictly to `http`:
   ```blood
   grants: [
       Grant { via: ["http", "tls"], caps: [.Fs] }
       Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
   ]
   ```

## Swapping in an audited `extern service` TLS/HTTP provider

For deployments that require audited TLS (for example, OpenSSL, BoringSSL, rustls, or an OS TLS stack wrapped over C ABI):

1. Define or wrap your audited TLS/HTTP stack behind a Blood `extern service` implementation.
2. Provide a custom `layer` satisfying `bsignalr_client`'s `service ClientTransport` seam (handling `/negotiate` HTTP POST, WebSocket upgrade, SSE streaming GET/POST, or Long Polling GET/POST/DELETE).
3. Supply that `layer` via `provide { AuditedClientTransport } { ... }` instead of the default `pkg/http`-backed transport layer.

Because SignalR protocol framing, handshake splitting, negotiation parsing, `StatefulMessageBuffer`, `LivenessTracker`, and `ClientLifecycle` sit cleanly above `service ClientTransport`, swapping the transport requires zero changes to hub protocol or application code.

## Loopback and development guidance

- Local testing and CI run loopback servers over plaintext HTTP/WS on IPv4 `127.0.0.1:0` with `ListenOptions.reuse_port: false`.
- If you terminate TLS in front of a BSignalR server in production, consider terminating audited TLS at a reverse proxy (Envoy, nginx, HAProxy, Caddy, or cloud load balancer) in front of plaintext internal loopback traffic until Blood `pkg/tls` is audited.

Next: [Errors](./errors.md) and [Limitations](./limitations.md).
