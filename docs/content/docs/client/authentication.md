---
title: Authentication
description: Bearer tokens, Basic credentials, refreshable access-token providers, Azure negotiate redirect tokens, and excluded Windows SSPI/NTLM authentication.
group: Client
order: 60
---

Each client connection uses one authentication mode. Configure credentials before connecting; combining mutually exclusive credential modes (such as a static Bearer/Basic credential alongside a dynamic token provider) fails configuration validation before any network I/O.

## Supported authentication modes

| Mode | Wire behavior (native Blood) | Notes |
| --- | --- | --- |
| **Bearer token** | `Authorization: Bearer <token>` on `/negotiate`, WebSocket upgrade, SSE, and Long Polling requests (never placed in the URL). | Static token for the client lifetime; expired tokens fail reconnects with authentication errors. |
| **Basic credentials** | `Authorization: Basic <base64>` on `/negotiate`, upgrade, and HTTP transport requests. | Empty password encodes `user:`. Control characters are rejected during validation. |
| **Access-token provider** | Calls the provider before every `/negotiate`, redirect hop, and WebSocket open (including stateful resume). | SSE and Long Polling reuse the negotiate token and re-query the provider once after a `401`. |

When `/negotiate` returns a redirect (`NegotiateOutcome.Redirect { url, access_token }`, as Azure SignalR Service does), the redirect's `access_token` takes precedence for the redirected negotiation and resulting transport connection.

## Token redaction

Errors and diagnostic messages never print raw Bearer tokens, `Authorization` header values, URL query strings containing `access_token`, or passwords. Server-supplied `HubException` messages (`CompletionOutcome.Error { message }`) are preserved verbatim as in ASP.NET Core, so treat hub error text as untrusted input when logging.

## Live token refresh (`POST /refresh`)

When talking to `bsignalr_server_http` with `enable_authentication_refresh` enabled, clients rotate credentials on an active connection by sending `POST <hub>/refresh` with the refreshed credentials and the `X-SignalR-Connection-Token` header. See [Filters and authorization](../server/filters-and-authorization.md#authentication-refresh-post-refresh) for the server-side validation rules.

## Excluded: Windows SSPI and NTLM

:::note Upstream exclusion
Unlike Rust `dXn.SignalR` (which shipped `unsafe` Windows SSPI bindings and a custom NTLMv2 module), BSignalR maintains zero `unsafe` across the entire workspace and does **not** port SSPI/Kerberos/NTLM integrated authentication. See [Limitations](./limitations.md).
:::

Next: [Transports](./transports.md) covers how credentials travel across WebSockets, SSE, and Long Polling.
