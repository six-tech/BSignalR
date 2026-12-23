---
title: Filters and authorization
description: HubFilter middleware, AuthorizePolicy and HubAuthorizationService, ClaimsPrincipal binding, and live POST /refresh token rotation.
group: Server
order: 240
---

`bsignalr_server` implements ASP.NET Core's hub filter pipeline, policy-based authorization, `ClaimsPrincipal` identity binding, and authentication refresh validation as pure `service` seams.

## `service HubFilter`

Filters intercept hub invocations, `on_connected`, and `on_disconnected` in registration order (outermost first):

- Inspect or transform hub method arguments before dispatch.
- Short-circuit invocations with an explicit hub error.
- Measure timings or emit structured audit events after completion.
- Compose cleanly via Blood `layer` implementations without `Arc<dyn HubFilter>` boxing.

## Policy-based authorization

Attach authorization metadata at the hub level, per method descriptor, or via `bsignalr_gen` doc annotations (`/// @authorize`, `/// @authorize("Policy")`, `/// @allow_anonymous`).

- `HubAuthorizationService` evaluates `AuthorizePolicy` rules (authenticated-user requirement, role/claim requirements, or custom requirements) before invoking a hub method.
- Consistent with ASP.NET Core SignalR, explicit authentication schemes on hub method policies are rejected because authentication occurs on the HTTP transport layer.
- `/// @allow_anonymous` overrides hub-level `/// @authorize` for public endpoints such as health or login handshakes.

## `ClaimsPrincipal` binding

During `/negotiate`, `bsignalr_server_http` binds the issued connection token to the negotiating `ClaimsPrincipal`:

- Preferred identity claim precedence: `sub`, then `NameIdentifier`, then `UPN` (with issuer matching).
- Fallback comparison compares all claims regardless of order.
- A transport request carrying a mismatched principal receives `403 Forbidden`.

## Authentication refresh (`POST /refresh`)

For long-lived connections using expiring tokens, enable `enable_authentication_refresh` on the HTTP host:

- Clients send `POST <pattern>/refresh` with refreshed credentials and the `X-SignalR-Connection-Token` header (query-only `?id=` is rejected with `400 Bad Request`).
- `validate_authentication_refresh` verifies that the refreshed principal matches the original user identity, updates the connection's `ClaimsPrincipal`, and invokes `on_authentication_refreshed`.
- Setting `close_on_authentication_expiration` instructs `HttpConnectionManager` to request connection close once a credential expires.

Next: [Transports and HTTP host](./transports-and-http-host.md).
