use std::path::{Path, PathBuf};
fn main() {
    let vendor = Path::new("../native/vendor");
    let st = vendor.join("soundtouch/source/SoundTouch");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    let mut compiler = cc::Build::new();
    compiler.cpp(true);
    let mut command = compiler.get_compiler().to_command();
    command.arg("/nologo").arg("/LD").arg("/EHsc").arg("/std:c++17").arg("/O2").arg("/MD").arg("/utf-8");
    command.arg(format!("/I{}", vendor.join("soundtouch/include").display()));
    command.arg("/DSOUNDTOUCH_DISABLE_X86_OPTIMIZATIONS");
    command.arg(format!("/Fo{}\\", out.display()));
    command.arg("../native/soundtouch_api.cpp");
    for file in ["AAFilter.cpp", "FIFOSampleBuffer.cpp", "FIRFilter.cpp", "InterpolateCubic.cpp", "InterpolateLinear.cpp", "InterpolateShannon.cpp", "RateTransposer.cpp", "SoundTouch.cpp", "TDStretch.cpp", "cpu_detect_x86.cpp", "mmx_optimized.cpp", "sse_optimized.cpp"] {
        command.arg(st.join(file));
    }
    command.arg(format!("/Fe{}", out.join("SoundTouch.dll").display()));
    command.arg("/link").arg(format!("/IMPLIB:{}", out.join("SoundTouch.lib").display()));
    assert!(command.status().expect("C++ compiler unavailable").success(), "SoundTouch DLL build failed");
    let profile = out.ancestors().nth(3).unwrap();
    let built_dll = out.join("SoundTouch.dll");
    let _ = std::fs::copy(&built_dll, profile.join("SoundTouch.dll"));
    let res_dll = Path::new("resources/SoundTouch.dll");
    if !res_dll.is_file() {
        let _ = std::fs::copy(&built_dll, res_dll);
    }
    let mut build = cc::Build::new();
    build.cpp(true).std("c++17").include(vendor).file("../native/playback.cpp").flag_if_supported("/utf-8").flag_if_supported("/EHsc").warnings(false);
    build.compile("playback");
    let ort = vendor.join("onnxruntime");
    let mut demucs = cc::Build::new();
    demucs.cpp(true).std("c++17").opt_level(2).include(ort.join("include"))
        .file("../native/demucs_engine.cpp").flag_if_supported("/utf-8")
        .flag_if_supported("/EHsc").flag_if_supported("/MD");
    demucs.compile("demucs_engine");
    println!("cargo:rustc-link-search=native={}", ort.join("lib").canonicalize().expect("Run prepare-runtime.py to prepare ORT").display());
    println!("cargo:rustc-link-lib=dylib=onnxruntime");
    for name in ["onnxruntime.dll", "onnxruntime_providers_shared.dll"] {
        let source = ort.join("lib").join(name);
        std::fs::copy(&source, profile.join(name)).expect("Failed to stage ONNX runtime DLL");
        std::fs::create_dir_all("resources/native").unwrap();
        std::fs::copy(&source, Path::new("resources/native").join(name)).expect("Failed to stage ONNX resource DLL");
    }
    for file in ["demucs_engine.cpp", "demucs_engine.h", "demucs_dsp.h", "demucs_fft.h"] {
        println!("cargo:rerun-if-changed=../native/{file}");
    }
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=dylib=SoundTouch");
    println!("cargo:rerun-if-changed=../native/playback.cpp");
    println!("cargo:rerun-if-changed=../native/playback.h");
    println!("cargo:rerun-if-changed=../native/soundtouch_api.cpp");
    println!("cargo:rerun-if-changed=../native/soundtouch_api.h");
    tauri_build::build();
}
