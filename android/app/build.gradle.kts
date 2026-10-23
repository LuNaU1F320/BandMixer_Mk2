import java.security.MessageDigest
import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.bandmixer.mk2"
    compileSdk = 34

    defaultConfig {
        applicationId = "app.bandmixer.mk2"
        minSdk = 26
        targetSdk = 34
        versionCode = 12
        versionName = "0.3.9.1-android"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        // Galaxy S23 (Snapdragon 8 Gen 2)는 순수 64비트 아키텍처이므로 arm64-v8a 타깃에 최적화
        ndk {
            abiFilters.addAll(listOf("arm64-v8a", "x86_64"))
        }
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        viewBinding = true
    }

    androidResources { noCompress += "onnx" }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

val verifySeparationModel by tasks.registering {
    val metadata = layout.projectDirectory.file("src/main/assets/models/model.json")
    inputs.file(metadata)
    inputs.files(fileTree("src/main/assets/models") { include("*.onnx") })
    doLast {
        val contract = JsonSlurper().parse(metadata.asFile) as Map<*, *>
        val model = layout.projectDirectory.file("src/main/assets/models/${contract["file"]}")
        check(model.asFile.isFile && model.asFile.length() == (contract["bytes"] as Number).toLong()) { "Bundled separation model is missing or incomplete." }
        val digest = MessageDigest.getInstance("SHA-256")
        model.asFile.inputStream().use { input ->
            val bytes = ByteArray(65536)
            while (true) { val count = input.read(bytes); if (count < 0) break; digest.update(bytes, 0, count) }
        }
        check(digest.digest().joinToString("") { "%02x".format(it) } ==
            contract["sha256"]) { "Bundled separation model checksum mismatch." }
    }
}
tasks.named("preBuild") { dependsOn(verifySeparationModel) }

val verifyPatchNotes by tasks.registering {
    group = "verification"
    description = "Verify the current version has exactly one patch notes section."
    // Override only for isolated validation fixtures; normal builds use android/PATCH_NOTES.md.
    val notes = providers.gradleProperty("patchNotesFile").map { file(it) }
        .orElse(layout.projectDirectory.file("../PATCH_NOTES.md").asFile)
    inputs.file(notes)
    inputs.property("versionName", android.defaultConfig.versionName ?: "")
    inputs.property("versionCode", android.defaultConfig.versionCode ?: 0)
    doLast {
        val heading = "## ${android.defaultConfig.versionName} (${android.defaultConfig.versionCode}) — "
        check(notes.get().isFile) { "Android patch notes file is missing: ${notes.get()}" }
        check(notes.get().readLines(Charsets.UTF_8).count { it.startsWith(heading) } == 1) {
            "Add exactly one Android patch notes section: $heading"
        }
    }
}
tasks.named("preBuild") { dependsOn(verifyPatchNotes) }

dependencies {
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.appcompat:appcompat:1.6.1")
    implementation("com.google.android.material:material:1.11.0")
    implementation("androidx.webkit:webkit:1.10.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.0")
    implementation("com.google.code.gson:gson:2.10.1")
    implementation("net.sourceforge.javaflacencoder:java-flac-encoder:0.3.7")
    implementation("org.jflac:jflac-codec:1.5.2") {
        exclude(group = "junit", module = "junit")
    }

    // ONNX Runtime Android (CPU execution)
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.17.1")

    // NewPipeExtractor for native resilient YouTube extraction
    implementation("com.github.teamnewpipe:NewPipeExtractor:v0.26.5")

    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.5")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.1")
}

