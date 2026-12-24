// The test-only Android app for BSignalR E2E targets: runs shared SignalR scenarios inside
// an Android app process through `tests/android-harness` (`libbsignalr_android_harness.so`).
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "bsignalr-android-app"
include(":app")
