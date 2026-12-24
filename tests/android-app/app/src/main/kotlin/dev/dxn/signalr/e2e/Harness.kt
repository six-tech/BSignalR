package dev.dxn.signalr.e2e

import android.content.Context

/** The JNI entry points of `tests/android-harness` (`libbsignalr_android_harness.so`). */
object Harness {
    init {
        System.loadLibrary("bsignalr_android_core")
        System.loadLibrary("bsignalr_android_harness")
    }

    /**
     * Initializes the native Blood SignalR harness inside the Android app process.
     * Returns `ok` or the error.
     */
    @JvmStatic
    external fun initialize(context: Context): String

    /**
     * Runs one shared scenario (`tls`, `connect-negotiate`, `invoke`, `core`, `auth`) with
     * `protocol` (`json` or `messagepack`) and `KEY=VALUE` environment lines.
     * Returns `ok` or the failure.
     */
    @JvmStatic
    external fun runScenario(name: String, protocol: String, environment: String): String
}
