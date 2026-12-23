# 04 — Hub Filters & Audit Middleware (`HubFilterHooks` Pipeline)

Demonstrates a composed 3-stage `bsignalr_server.HubFilterHooks` middleware pipeline running through
`bsignalr_server.DefaultHubDispatcher.add_filter` with explicit `HubException` validation errors and
masked internal server errors (`enable_detailed_errors = .Some(false)`).

## What this example demonstrates

1. **`AuditLoggingFilter`** (outermost) — logs `before_invoke` / `after_invoke` stages in onion order.
2. **`ValidationAndRateLimitFilter`** (middle) — rejects empty symbols / out-of-range quantities with
   client-visible `ServerError.Hub(HubException)` and enforces a `3 orders / burst` limit in `SubmitOrderBurst`.
3. **`ArgumentNormalizationFilter`** (innermost) — mutates `HubInvocationContext.hub_method_arguments`
   in place (trim + uppercase symbol, trim note) before the hub method executes.
4. **Error masking** — `TriggerInternalError` fails with `ServerError.Internal` containing a secret
   string that is stripped on the wire because `enable_detailed_errors` is `.Some(false)`.

> Note: Because `LiveHubHost` does not yet expose `add_filter`, `/hubs/orders` executes each
> `SubmitOrder` call through a `DefaultHubDispatcher` configured with all 3 `HubFilterHooks`, and
> `SubmitOrderBurst` executes multiple sequential dispatches through a single stateful dispatcher to
> demonstrate rate-limit short-circuiting.

## Run with Aspire

```bash
cd examples/server/04-filters-and-audit-middleware
aspire run
```

Open the Aspire Dashboard URL and click the `filters-audit-client` HTTP URL to view the live filter
pipeline verification dashboard.

## Run `--smoke` standalone

```bash
PORT=5054 ./artifacts-temp/bin/ex-server-04-server
./artifacts-temp/bin/ex-server-04-client --smoke --url http://127.0.0.1:5054
```
