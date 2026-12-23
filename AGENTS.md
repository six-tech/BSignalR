# BSignalR — Agent Rules & Architecture

Native Blood (`0.0.19`) port of `dXn.SignalR v1.2.0` (`e466ef53`) organized as a 6-package capability-isolated workspace with zero `unsafe`, full ASP.NET Core SignalR Hub & Transport Protocol parity, and 2-stage codegen (`pkg/bsignalr_gen`).

## Mandatory Blood Skill Rule

**ALWAYS load and follow the Blood and BloodPort skills before writing, editing, or debugging ANY `.blood` or `package.blood` file:**
- Load the installed `blood` skill (`blood/SKILL.md`) and `bloodport` skill (`bloodport/SKILL.md`).
- Consult `blood/references/language.md`, `errors.md`, and `traps.md` when hitting syntax, ownership, or diagnostic questions.
- Use the native `blood` CLI:
  - `blood guide <topic>` (`std`, `language`, `ownership`, `effects`, `packages`, `traps`)
  - `blood map --sig pkg/bsignalr_protocol/src/` / `blood show --docs <sym>`
  - Inner loop: `blood --db .blood/worker-<name> test -k '<pat>' <file>` (always use an isolated `--db` per parallel worker; default `.blood/store` for final verification)
  - Finish gate: `blood pkg fetch`, `blood check`, `blood lint` (**0 errors / 0 findings**), and `blood test --release --all-reaching` (**0 failed / 0 skipped / 0 refused**).

## Blood Language Rules (Never Violate)

- **Visibility:** Always write explicit `pub` on exported items/fields and `priv` on internal items/fields. Never leave new definitions bare.
- **Idiomatic Blood:**
  - `let i: u64 = 0; i += 1` (never `let mut`).
  - `@derive(Copy, Eq)` on plain value structs/enums (never `copy struct`; `linear struct` for must-consume handles).
  - `f(mut x)` / `f(move x)` explicit at call sites (dot-call `mut` is automatic).
  - Trailing `needs { ... } fails { ... }` AFTER `-> ReturnType`.
  - `.Some(x)`, `.None`, `.Ok(x)`, `.Err(e)` (never `Option.Some { value: x }`).
  - `//` and `///` comments ONLY (`/* */` is a syntax error).
  - No `as` casts — use `.to_u64()`, `.to_i64()`, `.to_u32()`, `.to_u8()`, `.to_f64()`, etc.
  - Zero `unsafe` anywhere in `.blood`.
  - No operator overloading on structs — use `.add()`, `.sub()`, `.mul()`, etc.
  - No associated types on traits and no unrefined `type` aliases — use concrete types or `service` seams.
  - Second-class closures only (pass inline as call args, never store capturing closures in locals, structs, or enums).
  - Omit trailing `;` unless separating two statements on one line.
  - Use `std.mem.take` / `std.mem.replace` / `Vec.replace` / `Vec.take` instead of moving out of index places.
  - Never call `str.clear()` in pure functions/tests (use `let s: str = ""` or `std.bytes.Bytes`).
  - Use `std.SecureMap` for untrusted server keys (connection IDs, invocation IDs, group names).
  - Keep `bsignalr_protocol`, `bsignalr_msgpack`, and `bsignalr_server` strictly `caps: []` (zero host I/O, zero `pkg/http` or `pkg/tls`).
  - Keep `pkg/http` and `pkg/tls` isolated behind `service` transport seams; never leak `pkg/tls` types into public APIs.
  - On Blood `0.0.19` / Windows: set `ListenOptions.reuse_port: false`, bind loopback tests on IPv4 `127.0.0.1:0`, and drive full-duplex WebSockets in a single-owner loop via `std.sync.IoSlot` + `std.sync.wait_any`.
  - In `tests/`, use `provide { std.sys.SystemFs, std.sys.SystemStdio }` (or `std.sys.Host`) under `test_caps: [.Fs, .Env, .Stdio]` when reading fixtures.
  - No Cargo `#[cfg(feature = "...")]` flags — use workspace companion packages and `service`/`layer`/`provide` seams.

## Relative-Path Hygiene Rule

- Never write drive-letter paths, user-home paths, app-data paths, or `pwd` / `Resolve-Path` absolute expansions into repository files, docs, scripts, commit messages, or handoffs. Use only repo-relative or sibling-relative paths.

## Workspace & Module Map

- `workspace.blood` — groups all 6 packages under `pkg/` plus shared `grants`.
- `tests/parity/test-parity-manifest.json` — vendored upstream ASP.NET Core 797-test parity manifest.
- `pkg/bsignalr_protocol` (`caps: []`, `std`-only) — wire types, JSON Hub Protocol (`1..=9`), `0x1E` framing, handshake, `/negotiate` v0/v1, stateful buffer, liveness.
- `pkg/bsignalr_msgpack` (`caps: []`, dep `bsignalr_protocol` + `msgpack`) — MessagePack positional-array Hub Protocol (`1..=9`, `0x95` error completion) and 5-byte max LEB128 varint framing.
- `pkg/bsignalr_server` (`caps: []`, dep `bsignalr_protocol` + `bsignalr_msgpack`) — Sans-I/O `ConnectionMachine`, hubs, groups (`std.SecureMap`), streams, client results, filters, auth policies, `test_support`.
- `pkg/bsignalr_gen` (`caps: [.Fs, .Env, .Process, .Stdio]`) — 2-stage codegen CLI consuming `blood --json map --sig --docs --all` and emitting deterministic `*_gen.blood` hubs and typed proxies (`--check` drift mode).
- `pkg/bsignalr_server_http` (`caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]`) — native HTTP/1.1 host over `pkg/http` (`WsServer`, SSE, Long Polling, `/negotiate`, `/refresh`).
- `pkg/bsignalr_client` (`caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]`) — native client (`ClientLifecycle`, `ClientHandler` + `Channel<HubEvent>`, WS/SSE/LP transports, streaming, reconnect).
- `docs/` — Astro 7 documentation site (`pnpm install --frozen-lockfile && pnpm build && pnpm check:links`).
- `.github/workflows/{ci.yml,release.yml,docs.yml}` — CI, release, and GitHub Pages workflows.

## Verification Standard

- Upstream reference: `dXn.SignalR v1.2.0` (commit `e466ef53`).
- Zero `unsafe` in any `**/*.blood` file.
- `caps: []` enforced strictly on `bsignalr_protocol`, `bsignalr_msgpack`, and `bsignalr_server`.
- Delete `.blood/worker-*` before final verification against default `.blood/store`:
  - `blood pkg fetch`
  - `blood check`
  - `blood lint` (`0` findings)
  - `blood test --all-reaching` (`0` failed, `0` skipped, `0` refused)
  - `blood test --release --all-reaching` (`0` failed, `0` skipped, `0` refused)
- Never weaken assertions, skip failing cases, or alter `tests/parity/test-parity-manifest.json`.
