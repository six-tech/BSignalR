---
title: Hub protocols
description: JSON (0x1E) and MessagePack (5-byte max LEB128 varint) Hub Protocols, the closed 9-variant HubMessage model, handshake splitting, and case-insensitive decoding.
group: Client
order: 50
---

SignalR separates the transport (`WebSockets`, `ServerSentEvents`, `LongPolling`) from the hub protocol (`Json`, `MessagePack`). Both codecs live in strictly pure `caps: []` packages (`bsignalr_protocol` and `bsignalr_msgpack`) and implement `bsignalr_protocol.HubProtocol`.

| Property | JSON (`JsonHubProtocol`) | MessagePack (`MessagePackHubProtocol`) |
| --- | --- | --- |
| Package | `bsignalr_protocol` (`std`-only, `caps: []`) | `bsignalr_msgpack` (`pkg/msgpack`, `caps: []`) |
| Protocol name | `"json"` (versions `1` and `2`) | `"messagepack"` (versions `1` and `2`) |
| `TransferFormat` | `.Text` | `.Binary` |
| Wire framing | UTF-8 JSON ending with `0x1E` (`RECORD_SEPARATOR_BYTE`) | Unsigned 32-bit LEB128 varint length (`1..=5` bytes, max `0x7fffffff`); **never** `0x1E` |
| Compatible transports | WebSockets, SSE, Long Polling | WebSockets, Long Polling (SSE is `Text`-only) |

## Handshake invariant

The SignalR handshake is **always** JSON terminated by `0x1E`, even when negotiating `"messagepack"`. An initial transport read may contain the handshake response concatenated directly with the first hub message, so `bsignalr_protocol.parse_handshake_response` splits on the first `0x1E` and returns any trailing bytes to be handed straight to the negotiated hub protocol framer without dropping a byte.

## Closed `HubMessage` and `CompletionOutcome`

`bsignalr_protocol.HubMessage` models all nine ASP.NET Core SignalR message types:

| Type code | Variant | Carries `headers` | Trackable (`Ack`/`Sequence`) |
| --- | --- | --- | --- |
| `1` | `Invocation` | Yes | Yes |
| `2` | `StreamItem` | Yes | Yes |
| `3` | `Completion` | Yes | Yes |
| `4` | `StreamInvocation` | Yes | Yes |
| `5` | `CancelInvocation` | Yes | Yes |
| `6` | `Ping` | **No** | No |
| `7` | `Close` | **No** | No |
| `8` | `Ack` | **No** | No |
| `9` | `Sequence` | **No** | No |

`Completion.outcome` uses a closed sum type so simultaneous `result` and `error` cannot be represented in memory:

```blood
pub enum CompletionOutcome {
    Void
    Value { value: Payload }
    Error { message: str }
}
```

Key protocol rules enforced by both codecs:

- **No simultaneous result and error:** A JSON `Completion` carrying both `result` and `error` fails decoding with `ProtocolError.Protocol`.
- **Clean close rule:** `is_clean_close(error)` returns `true` only for `.None`. `Close { error: .Some("") }` is treated as an error, never a clean close.
- **Forward compatibility:** Unknown message type codes are skipped cleanly rather than aborting the connection.
- **Headers strictly on `1..=5`:** Control messages (`Ping`, `Close`, `Ack`, `Sequence`) never carry headers.

## Framing with `JsonHubProtocol` and `MessagePackHubProtocol`

Both layers implement the same `service HubProtocol` interface:

```blood
namespace demo

pub fn encode_both() -> (Vec<u8>, Vec<u8>) fails { bsignalr_protocol.ProtocolError } {
    let json_ping: Vec<u8> = provide { bsignalr_protocol.JsonHubProtocol } {
        bsignalr_protocol.HubProtocol.encode(.Ping)?
    }
    let mp_ping: Vec<u8> = provide { bsignalr_msgpack.MessagePackHubProtocol } {
        bsignalr_protocol.HubProtocol.encode(.Ping)?
    }
    (json_ping, mp_ping)
}
```

### MessagePack wire layouts and varint limits

`bsignalr_msgpack` implements ASP.NET Core's positional-array format verbatim:

- Type `1` (`Invocation`): 6-element array (5-element legacy accepted on decode).
- Type `2` (`StreamItem`): 4-element array.
- Type `3` (`Completion`): 4-element array for void, 5-element array (`0x95`) for value or error.
- Type `4` (`StreamInvocation`): 6-element array (5-element legacy accepted on decode).
- Type `5` (`CancelInvocation`): 3-element array.
- Type `6` (`Ping`): `[6]` (`0x91 0x06`).
- Type `7` (`Close`): 2- or 3-element array (no headers).
- Types `8` / `9` (`Ack` / `Sequence`): 2-element array (no headers).

The unsigned 32-bit LEB128 varint parser (`bsignalr_msgpack.decode_varint`) enforces `1..=5` bytes and a maximum length of `0x7fffffff`: varints longer than 5 bytes or with a 5th byte greater than `0x07` are rejected immediately. `bsignalr_msgpack` also includes an iterative constant-stack marker skipper so deeply nested payloads (such as the 100,000-level upstream parity vector) never overflow the stack.

## Case-insensitive JSON and MessagePack keys

ASP.NET Core JSON defaults to camelCase property names and matches case-insensitively on read. `Payload.decode_json_ci<T>(known_fields)` retries decoding after remapping keys with `bsignalr_protocol.rewrite_json_keys_ci` when exact decoding fails. For MessagePack, `bsignalr_msgpack.normalize_keys_to_camel` provides PascalCase-to-camelCase fallback matching upstream behavior.

Next: [Authentication](./authentication.md) and [Transports](./transports.md).
