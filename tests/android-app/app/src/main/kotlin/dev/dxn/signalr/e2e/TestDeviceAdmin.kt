package dev.dxn.signalr.e2e

import android.app.admin.DeviceAdminReceiver

/**
 * Test-only device admin installed on an Android emulator (`dpm set-device-owner`) so
 * `ScenarioInstrumentation` can install and remove the E2E test CA in the user CA store.
 */
class TestDeviceAdmin : DeviceAdminReceiver()
