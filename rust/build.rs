//! Builds the native library (`CMakeLists.txt`, target `trillion3dPhysics`, and Jolt), links both
//! with the C++ runtime, and prints the command words of `drivers/jolt/world/layout.h` as Rust.

use std::{
    env,
    fmt::Write,
    fs,
    path::{Path, PathBuf},
};

/// The one configuration built, whatever the Rust profile: the simulation the web module runs.
const CONFIGURATION: &str = "Distribution";
const LAYOUT: &str = "drivers/jolt/world/layout.h";

fn main() {
    let root = PathBuf::from(variable("CARGO_MANIFEST_DIR"));
    for input in [
        "CMakeLists.txt",
        "drivers/jolt",
        "rust/build.rs",
        "rust/cmake",
        "JoltPhysics/Build/CMakeLists.txt",
        "JoltPhysics/Jolt",
    ] {
        println!("cargo:rerun-if-changed={input}");
    }
    let header = fs::read_to_string(root.join(LAYOUT)).expect(LAYOUT);
    let printed = PathBuf::from(variable("OUT_DIR")).join("layout.rs");
    fs::write(&printed, constants(&header)).expect("layout.rs");
    // The documentation needs no native library, and its host may lack the tools to build one.
    if env::var_os("DOCS_RS").is_none() {
        build_native(&root);
    }
}

fn variable(name: &str) -> String {
    env::var(name).unwrap_or_else(|_| panic!("cargo sets {name}"))
}

fn build_native(root: &Path) {
    assert!(
        root.join("JoltPhysics/Jolt/Jolt.h").exists(),
        "The Jolt submodule is missing. Run: git submodule update --init"
    );
    let msvc = variable("CARGO_CFG_TARGET_ENV") == "msvc";
    // Unset where the target has no feature at all.
    let static_crt = env::var("CARGO_CFG_TARGET_FEATURE")
        .is_ok_and(|features| features.split(',').any(|feature| feature == "crt-static"));
    let switch = |on: bool| if on { "ON" } else { "OFF" };
    let ragdoll = env::var_os("CARGO_FEATURE_RAGDOLL").is_some();

    let mut cmake = cmake::Config::new(root);
    cmake
        .profile(CONFIGURATION)
        .build_target("trillion3dPhysics")
        .define("RAGDOLL", switch(ragdoll))
        .define("CMAKE_POSITION_INDEPENDENT_CODE", "ON")
        .define(
            "CMAKE_PROJECT_JoltPhysics_INCLUDE",
            root.join("rust/cmake/noLto.cmake"),
        );
    if msvc {
        // Windows' generator knows several configurations, this one only when told; and every object
        // takes the C runtime Rust links. `/O2` is what `CMakeLists.txt` gives the other compilers.
        let runtime = if static_crt {
            "MultiThreaded"
        } else {
            "MultiThreadedDLL"
        };
        cmake
            .define("CMAKE_CONFIGURATION_TYPES", CONFIGURATION)
            .define("USE_STATIC_MSVC_RUNTIME_LIBRARY", switch(static_crt))
            .define("CMAKE_MSVC_RUNTIME_LIBRARY", runtime)
            .cxxflag("/O2");
    }
    let build = cmake.build().join("build");

    for folder in [build.clone(), build.join("Jolt")] {
        // Windows' generator writes each archive in its configuration's folder, Ninja does not.
        if msvc {
            let configured = folder.join(CONFIGURATION);
            println!("cargo:rustc-link-search=native={}", configured.display());
        }
        println!("cargo:rustc-link-search=native={}", folder.display());
    }
    // A library comes before the one it calls.
    println!("cargo:rustc-link-lib=static=trillion3dPhysics");
    println!("cargo:rustc-link-lib=static=Jolt");
    match variable("CARGO_CFG_TARGET_OS").as_str() {
        // The objects name their C++ runtime themselves.
        _ if msvc => {}
        "macos" | "ios" | "freebsd" | "openbsd" => println!("cargo:rustc-link-lib=c++"),
        "android" => println!("cargo:rustc-link-lib=c++_shared"),
        _ => println!("cargo:rustc-link-lib=stdc++"),
    }
}

/// Every whole number and every lone float `header` declares, as Rust constants of the same names:
/// the members of its enumerations, then its `constexpr`. What it declares in another way stops the
/// build, so that no word is left out in silence; the one array, the ragdoll's tuning defaults, is
/// no command word and is passed over.
fn constants(header: &str) -> String {
    let code: String = header
        .lines()
        .filter(|line| !line.starts_with('#'))
        .map(|line| line.split("//").next().unwrap_or_default())
        .flat_map(|line| [line, "\n"])
        .collect();
    let mut out = format!("// Printed from {LAYOUT} by rust/build.rs.\n");
    let mut print = |name: &str, kind: &str, value: String| {
        writeln!(out, "pub const {}: {kind} = {value};", name.trim()).expect("a string grows");
    };
    for statement in code.split(';') {
        let statement = statement
            .trim()
            .trim_start_matches("namespace trillion {")
            .trim();
        if let Some(list) = statement.strip_prefix("enum ") {
            let (_, members) = list.split_once('{').expect("an enum has members");
            let mut next = 0;
            for member in members.trim_end_matches('}').split(',') {
                if member.trim().is_empty() {
                    continue;
                }
                let (name, value) = match member.split_once('=') {
                    Some((name, value)) => (name, word(value)),
                    None => (member, next),
                };
                print(name, "u32", value.to_string());
                next = value.wrapping_add(1);
            }
        } else if let Some(constant) = statement.strip_prefix("constexpr ") {
            let (declared, value) = constant.split_once('=').expect("a constant has a value");
            match declared.split_once(' ') {
                Some(("uint32_t", name)) => print(name, "u32", word(value).to_string()),
                Some(("float", name)) if name.contains('[') => {}
                Some(("float", name)) => {
                    let value: f32 = value.trim().trim_end_matches('f').parse().expect(name);
                    print(name, "f32", format!("{value:?}"));
                }
                _ => panic!("{LAYOUT} declares `{declared}`, which rust/build.rs does not read"),
            }
        } else {
            assert!(
                statement.is_empty() || statement == "}",
                "{LAYOUT} has `{statement}`, which rust/build.rs does not read"
            );
        }
    }
    out
}

fn word(value: &str) -> u32 {
    let digits = value.trim().trim_end_matches('u');
    digits
        .parse()
        .unwrap_or_else(|_| panic!("{LAYOUT}: `{value}` is no 32-bit word"))
}
