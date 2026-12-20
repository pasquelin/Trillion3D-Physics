# Read by CMake right after Jolt's `project()` (`CMAKE_PROJECT_JoltPhysics_INCLUDE`, `rust/build.rs`).
# Jolt built for link-time optimization is compiler bitcode, which the linker Rust runs may not read:
# this variable, over the cached option of the same name, gives plain objects.
set(INTERPROCEDURAL_OPTIMIZATION OFF)
