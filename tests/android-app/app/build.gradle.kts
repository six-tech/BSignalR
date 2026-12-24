plugins {
    id("com.android.application")
}

// The harness libraries built by `tests/android-harness/scripts/build-android.sh`.
val jniLibsDirectory = providers.gradleProperty("bsignalr.jniLibs").orElse("build/bsignalr-jniLibs")

android {
    namespace = "dev.dxn.signalr.e2e"
    compileSdk = 36

    defaultConfig {
        applicationId = "dev.dxn.signalr.e2e"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    sourceSets {
        getByName("main") {
            jniLibs.directories.clear()
            jniLibs.directories.add(jniLibsDirectory.get())
        }
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
