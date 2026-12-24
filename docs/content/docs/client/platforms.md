---
title: Platforms (Native, Web/WASM, iOS, Android, Cloudflare)
description: Target matrix, build commands, and integration guides for Native desktop/server, Browser WebAssembly, iOS Swift/XCFramework, Android JNI, and Cloudflare Workers.
group: Client
order: 115
---

BSignalR targets **Native (Windows, macOS, Linux)**, **Web / Browser WebAssembly (`wasm32-unknown-unknown`)**, **iOS / macOS (`ios-arm64`, `ios-sim-arm64`, `maccatalyst-arm64`)**, **Android (`aarch64-linux-android` / JNI)**, and **Cloudflare Workers & SQLite Durable Objects** — all backed by the same zero-`unsafe` Blood `bsignalr_protocol` and `bsignalr_msgpack` core.

## Platform Support Matrix

| Target | Package / Path | Output Artifact | Protocols | Transports |
| --- | --- | --- | --- | --- |
| **Native (Windows, macOS, Linux)** | `pkg/bsignalr_client`, `pkg/bsignalr_server_http` | Native Blood library / binary | JSON, MessagePack | WebSockets, SSE, Long Polling |
| **Web / Browser (WASM)** | `pkg/bsignalr_client_wasm` | `bsignalr_client_wasm.wasm` (`wasm32-unknown-unknown` `--emit cdylib`) + `js/bsignalr-wasm-client.mjs` | JSON, MessagePack | Browser `WebSocket`, `fetch`/SSE, `fetch`/Long Polling |
| **iOS / Apple (Swift)** | `pkg/bsignalr_client_cabi` | `libbsignalr_client_cabi.a` (`ios-arm64`, `ios-sim-arm64`, `BSignalRCore.xcframework`) + `bsignalr_cabi.h` + SwiftPM `BSignalR` | JSON, MessagePack | Native Blood sockets (`WS`/`SSE`/`LP`) or custom `URLSessionWebSocketTask` |
| **Android (JNI / Kotlin)** | `tests/android-harness`, `tests/android-app` | `libbsignalr_android_core.so` (`aarch64-linux-android` `--emit cdylib`) + `libbsignalr_android_harness.so` | JSON, MessagePack | Native Blood sockets (`WS`/`SSE`/`LP`) |
| **Cloudflare Workers & DO** | `pkg/bsignalr_cloudflare`, `tests/cloudflare-fixture` | `bsignalr_cf.wasm` (`wasm32-unknown-unknown` `--emit cdylib`) | JSON, MessagePack | Hibernated WebSockets + SQLite Durable Objects |

## Web / Browser (WebAssembly)

`pkg/bsignalr_client_wasm` stays strictly `caps: []` and zero-`unsafe`, exporting the full `bsignalr_protocol` + `bsignalr_msgpack` framing, `/negotiate`, handshake, invocation, streaming, and record decoding engine to JavaScript/TypeScript.

### Build the WASM module

```sh
blood build bsignalr_client_wasm \
  --target wasm32-unknown-unknown \
  --emit cdylib \
  -o pkg/bsignalr_client_wasm/dist/bsignalr_client_wasm.wasm
```

Or run `pnpm --dir tools-node build:client-wasm`.

### Use from a Browser, Web Worker, or Node 24

```js
import {
  BSignalRWasmEngine,
  BSignalRWasmClient,
} from "./pkg/bsignalr_client_wasm/js/bsignalr-wasm-client.mjs";

const engine = await BSignalRWasmEngine.load("./bsignalr_client_wasm.wasm");
const client = new BSignalRWasmClient(engine, "https://example.com/hubs/chat", {
  protocol: "messagepack", // "json" | "messagepack"
  transport: "WebSockets", // "WebSockets" | "ServerSentEvents" | "LongPolling"
  accessToken: "my-bearer-token",
});

client.on("ReceiveMessage", (user, msg) => console.log(user, msg));
await client.start();
const reply = await client.invoke("Echo", "hello from browser wasm");
const items = await client.stream("CounterStream", 5, 1).collect();
await client.stop();
```

### Verify live in Node and Chromium

```sh
pnpm --dir tools-node test:interop
pnpm --dir tools-node test:wasm-smoke
```

## iOS / Apple (C-ABI Staticlib & Swift)

`pkg/bsignalr_client_cabi` compiles to Apple static libraries (`--emit staticlib --emit-header`) for `ios-arm64`, `ios-sim-arm64`, and `maccatalyst-arm64`, paired with a SwiftPM package under `pkg/bsignalr_client_cabi/swift/`.

### Build `BSignalRCore.xcframework` on macOS

```sh
./pkg/bsignalr_client_cabi/scripts/build-ios.sh
```

Or build an individual slice directly:

```sh
export BLOOD_IOS_SIMULATOR_SDK="$(xcrun --sdk iphonesimulator --show-sdk-path)"
blood build bsignalr_client_cabi \
  --target ios-sim-arm64 \
  --emit staticlib \
  --emit-header pkg/bsignalr_client_cabi/swift/Sources/CBSignalR/include/bsignalr_cabi.h \
  -o pkg/bsignalr_client_cabi/dist/ios-sim-arm64/libbsignalr_client_cabi.a
```

### Call from Swift

```swift
import BSignalR

let client = BSignalRClient(
    url: "https://example.com/test",
    transport: .webSockets,
    hubProtocol: .messagePack,
    bearerToken: "e2e-token"
)
let responseJson = try client.invokeRaw(target: "Echo", argsJson: "[\"hello-ios\"]")
```

For apps that want Apple `URLSessionWebSocketTask` (inheriting iOS ATS, system TLS trust, and VPN/proxy settings), `BSignalRClient.encodeHandshake(hubProtocol:)` and `bsignalr_cabi_encode_invocation` / `bsignalr_cabi_decode_record` expose the pure Blood framing engine with zero network sockets.

## Android (JNI & Gradle App)

`tests/android-harness` compiles zero-`unsafe` Blood `@export` entry points (`bsignalr_android_initialize`, `bsignalr_android_run_scenario`) to `aarch64-linux-android` (`--emit cdylib`), bridged to `dev.dxn.signalr.e2e.Harness` in Kotlin via a minimal NDK C shim (`tests/android-harness/c/jni_bridge.c`) and packaged in the Gradle test app under `tests/android-app/`.

### Build for `arm64-v8a` (Android NDK r26+)

```sh
export ANDROID_NDK_HOME=/path/to/android-ndk
./tests/android-harness/scripts/build-android.sh
```

Then assemble and run the instrumentation app on an Android emulator or device:

```sh
cd tests/android-app
./gradlew assembleDebug
adb install -t app/build/outputs/apk/debug/app-debug.apk
```

Without the Android NDK installed, you can still verify Android codegen and pure tests on any host:

```sh
blood test tests/android-harness
blood build bsignalr_android_harness.main --target aarch64-linux-android --emit ir -o android.ll
```

## Cloudflare Workers & SQLite Durable Objects

`pkg/bsignalr_cloudflare` (`caps: []`) provides WebSocket hibernation, edge JSON ping auto-response, zero-alloc MessagePack ping fast-path, HMAC-SHA256 stateless `/negotiate`, multiplexed alarms, and multi-shard coordination.

```sh
pnpm --dir tools-node build:cf-wasm
pnpm --dir tools-node test:workerd
```

Next: review [Limitations](./limitations.md) for Blood `0.0.19` runtime caveats and security notes.
