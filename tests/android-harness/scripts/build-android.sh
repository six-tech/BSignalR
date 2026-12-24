#!/usr/bin/env bash
set -euo pipefail

# Builds `libbsignalr_android_core.so` from zero-`unsafe` Blood (`aarch64-linux-android`)
# and links `c/jni_bridge.c` with Android NDK clang into `libbsignalr_android_harness.so`
# for `tests/android-app` (`arm64-v8a`).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HARNESS_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$HARNESS_DIR/../.." && pwd)"
DIST_DIR="$HARNESS_DIR/dist/arm64-v8a"
JNILIBS_DIR="${1:-$REPO_ROOT/tests/android-app/app/build/bsignalr-jniLibs/arm64-v8a}"
API_LEVEL="${ANDROID_API_LEVEL:-24}"

mkdir -p "$DIST_DIR" "$JNILIBS_DIR"

if [ -z "${ANDROID_NDK_HOME:-}" ]; then
  echo "ANDROID_NDK_HOME is not set; set it to your Android NDK r26+ root." >&2
  exit 1
fi

HOST_TAG="$(uname -s | tr '[:upper:]' '[:lower:]')-x86_64"
NDK_CLANG="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/$HOST_TAG/bin/aarch64-linux-android${API_LEVEL}-clang"

cd "$REPO_ROOT"

echo "Building Blood Android core cdylib (aarch64-linux-android)..."
blood build bsignalr_android_harness \
  --target aarch64-linux-android \
  --emit cdylib \
  --emit-header "$DIST_DIR/bsignalr_android_harness.h" \
  -o "$DIST_DIR/libbsignalr_android_core.so"

echo "Linking JNI bridge libbsignalr_android_harness.so..."
"$NDK_CLANG" -shared -fPIC -O2 \
  -I"$DIST_DIR" \
  "$HARNESS_DIR/c/jni_bridge.c" \
  -L"$DIST_DIR" -lbsignalr_android_core \
  -Wl,-rpath,'$ORIGIN' \
  -llog \
  -o "$JNILIBS_DIR/libbsignalr_android_harness.so"

cp "$DIST_DIR/libbsignalr_android_core.so" "$JNILIBS_DIR/libbsignalr_android_core.so"
echo "Staged $JNILIBS_DIR/libbsignalr_android_harness.so and libbsignalr_android_core.so"
