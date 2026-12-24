#!/usr/bin/env bash
set -euo pipefail

# Builds Apple static libraries (`ios-arm64` device + `ios-sim-arm64` simulator) and
# packages `BSignalRCore.xcframework` plus generated `bsignalr_cabi.h` for SwiftPM/Xcode.
# Run on macOS with Xcode installed (`blood --version` >= 0.0.19).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$PKG_DIR/../.." && pwd)"
DIST_DIR="$PKG_DIR/dist"
HDR_DIR="$PKG_DIR/swift/Sources/CBSignalR/include"

mkdir -p "$DIST_DIR/ios-arm64" "$DIST_DIR/ios-sim-arm64" "$HDR_DIR"

export BLOOD_IOS_SDK="${BLOOD_IOS_SDK:-$(xcrun --sdk iphoneos --show-sdk-path)}"
export BLOOD_IOS_SIMULATOR_SDK="${BLOOD_IOS_SIMULATOR_SDK:-$(xcrun --sdk iphonesimulator --show-sdk-path)}"

cd "$REPO_ROOT"

echo "Building bsignalr_client_cabi for ios-arm64..."
blood build bsignalr_client_cabi \
  --target ios-arm64 \
  --emit staticlib \
  --emit-header "$HDR_DIR/bsignalr_cabi.h" \
  -o "$DIST_DIR/ios-arm64/libbsignalr_client_cabi.a"

echo "Building bsignalr_client_cabi for ios-sim-arm64..."
blood build bsignalr_client_cabi \
  --target ios-sim-arm64 \
  --emit staticlib \
  -o "$DIST_DIR/ios-sim-arm64/libbsignalr_client_cabi.a"

rm -rf "$DIST_DIR/BSignalRCore.xcframework"
xcodebuild -create-xcframework \
  -library "$DIST_DIR/ios-arm64/libbsignalr_client_cabi.a" \
  -headers "$HDR_DIR" \
  -library "$DIST_DIR/ios-sim-arm64/libbsignalr_client_cabi.a" \
  -headers "$HDR_DIR" \
  -output "$DIST_DIR/BSignalRCore.xcframework"

echo "Built $DIST_DIR/BSignalRCore.xcframework and $HDR_DIR/bsignalr_cabi.h"
