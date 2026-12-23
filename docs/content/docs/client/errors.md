---
title: Errors
description: Structured ProtocolError variants from bsignalr_protocol, client error categories, Blood fails clauses, and safe logging guidelines.
group: Client
order: 110
---

BSignalR reports failures explicitly through Blood's typed `fails { ... }` effect rather than panics or untyped error strings.

## Wire protocol errors (`bsignalr_protocol.ProtocolError`)

Every fallible function in `bsignalr_protocol` and `bsignalr_msgpack` declares `fails { ProtocolError }`:

| Variant | Constructor | When raised |
| --- | --- | --- |
| `Protocol` | `protocol_err(msg)` | Malformed JSON/MsgPack frame, simultaneous `result`+`error`, invalid headers on `6..=9`, varint `> 5` bytes or 5th byte `> 0x07`, invalid sequence ID. |
| `Serialization` | `serialization_err(msg)` | Payload encoding/decoding mismatch (`Payload.decode_json<T>`, `Payload.decode_json_ci<T>`). |
| `Handshake` | `handshake_err(msg)` | Invalid handshake JSON, missing `protocol`, unsupported version, or server handshake error. |
| `Incomplete` | — | Buffered input ends mid-record or mid-varint (internal/streaming boundary). |
| `Negotiate` | `negotiate_err(msg)` | Malformed negotiate payload, redirect limit exceeded (`> 100`), legacy `ProtocolVersion`, or negotiate error body. |
| `Configuration` | `configuration_err(msg)` | Invalid option combination caught before I/O (e.g., `skip_negotiation` without WebSockets only). |
| `Hub` | `hub_err(msg)` | Server returned `CompletionOutcome.Error { message }`. |
| `Canceled` | `canceled_err(msg)` | Call or reconnect run superseded by cancellation/stop. |
| `StaleTransport` | `stale_transport_err(msg)` | Callback arrived for an older `ClientLifecycle` generation. |

In Blood `0.0.19` `catch` blocks, qualify error variants explicitly (for example, `ProtocolError.Incomplete`):

```blood
try {
    bsignalr_protocol.parse_handshake_request(buf)?
} catch {
    ProtocolError.Incomplete => {
        // wait for more bytes
    }
    ProtocolError.Handshake { .. } => {
        // reject connection
    }
}
```

## Safe formatting and redaction

- Use `bsignalr_protocol.protocol_error_message(err)` for concise human-readable diagnostics.
- Never log raw Authorization headers, Bearer tokens, or `?access_token=` query values.
- Remember that `CompletionOutcome.Error { message }` preserves the server's text verbatim; sanitize or bound it before writing into shared logs.

## Logging (`pkg/log`)

`bsignalr_server_http` and `bsignalr_client` log via Blood's `pkg/log` (which is why both packages declare `.Env` and `.Stdio` in `Package.caps`). Pure packages (`bsignalr_protocol`, `bsignalr_msgpack`, `bsignalr_server`) perform zero logging I/O.

Next: [Limitations](./limitations.md) lists Blood `0.0.19` caveats and excluded upstream targets.
