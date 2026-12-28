plugins {
    id("com.android.application")
}

// Version: one source of truth. CI passes -PlumenVersion=<tag without "v"> on a release, so the APK's
// versionName always equals the GitHub release tag (the in-app update check compares the two).
// Without it, the desktop app's version in apps/desktop/package.json is used (tags follow it).
val lumenVersion: String = (findProperty("lumenVersion") as String?)?.takeIf { it.isNotBlank() }
    ?: Regex("\"version\"\\s*:\\s*\"([^\"]+)\"")
        .find(rootDir.resolve("../desktop/package.json").readText())!!
        .groupValues[1]
// 1.2.3 -> 10203 (each part 0..99). Pre-release suffixes like "-beta.1" are ignored for the code.
val lumenVersionCode: Int = lumenVersion.substringBefore('-').split('.')
    .map { it.toIntOrNull() ?: 0 }
    .let { p -> p.getOrElse(0) { 0 } * 10000 + p.getOrElse(1) { 0 } * 100 + p.getOrElse(2) { 0 } }
    .coerceAtLeast(1)

// Release signing comes from environment variables (set by CI from GitHub secrets). Without them the
// release build is signed with the local debug key, so pull-request builds still produce an
// installable APK – but such an APK can never be updated by the real, signed one.
val keystoreFile: String? = System.getenv("ANDROID_KEYSTORE_FILE")?.takeIf { it.isNotBlank() && file(it).exists() }

android {
    namespace = "org.cousinsmp.lumen"
    compileSdk = 36

    defaultConfig {
        applicationId = "org.cousinsmp.lumen"
        minSdk = 26
        targetSdk = 36
        versionName = lumenVersion
        versionCode = lumenVersionCode
    }

    signingConfigs {
        if (keystoreFile != null) {
            create("lumen") {
                storeFile = file(keystoreFile)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("lumen") ?: signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    lint {
        // A lint finding must never block a release build on CI.
        abortOnError = false
        checkReleaseBuilds = false
    }
}

dependencies {
    implementation("androidx.core:core:1.17.0")
    implementation("androidx.activity:activity:1.11.0")
}
