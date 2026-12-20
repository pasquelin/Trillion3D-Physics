# Contributing to Trillion3D Physics

## The mission

- **One physics for the web and the native engine.** The same sources, the same Jolt and the same
  word layouts build the web module and the native library.
- **One call per step.** Commands, poses and events cross the boundary as batched words
  (`drivers/jolt/world/binding.h`); no per-object wrapper.
- **Work follows what is seen.** A dynamic body beyond the view's range is frozen, a decorative one
  simulated only in view (`drivers/jolt/world/report.cpp`): the cost of a step is bounded by the view, not by the
  world.
- **Jolt is the solver.** Its engine, constraints, vehicles, soft bodies and ragdolls are used
  through its public API and never rewritten; what this repository adds is said in the README.
- **Never copy another engine's code.** Other engines are named only in a measurement or
  comparison table.

## Building

Requirements: CMake 3.20 or newer, a C++17 compiler, `git submodule update --init`; for the web
module, emscripten and Ninja. The commands are the README's ("Building"); build folders stay out
of git (`build/`).

- **The gate.** The CI ([`ci.yml`](.github/workflows/ci.yml)) builds the two web modules and checks
  their instruction set (SIMD required, no relaxed SIMD), builds the native library, the bench and
  the cook on Linux and macOS, and runs `node --test bench/commands.test.ts`.
- **Byte for byte.** A change that is not meant to move the simulation gives the same two web
  modules: their SHA-256 before and after go in the pull request (AGENTS.md rule 1).
- **Proving behaviour.** The engine's physics tests drive the web module; a change that moves the
  simulation is proved there, on the engine's branch that takes the new commit.

## Measure before optimising

- Same commands, bodies, step and machine: equal or faster than `develop`. A measured regression
  reopens its issue.
- **Never optimise an unmeasured path**: state its share of the step (the bench's per-phase
  profile, `-DPROFILE=ON`), or say it is unknown. A measurement that contradicts a plan wins.
- **Records**: commit, machine, threads and body counts stated; unmeasured is `null`, never an
  estimate; before and after interleaved five times at least.

## Code

- C++17, everything in English. Jolt's settings are the CMake file's: no RTTI, no exceptions,
  single precision, SIMD; a source of ours follows them.
- The C API is `extern "C"`, its names `jolt_*`, and every web export is listed in
  `CMakeLists.txt` (`EXPORTED_FUNCTIONS`); a native application calls the same functions.
- One mechanism per concern; what a change replaces is deleted in the same pull request. No dead
  code, no compatibility with abandoned layouts: the layout version is the engine's
  (`PHYSICS_LAYOUT_VERSION`).
- Generic code: no scene names, no constant tuned on one scene; every value derives from what the
  body carries, or is declared.
- `CMakeLists.txt`, `cook/*.cpp` and `drivers/jolt/**/*.h` are checked out with LF line ends on every host: the
  engine's compiler hashes them into its cache keys.
- Personal tools, prompts and settings stay untracked; nothing in the workflow requires one.

## Contribution workflow

The path of a change through GitHub. A session on the maintainer's machine lands its work on local
`develop` instead, as AGENTS.md rules 4 and 9 say.

1. Claim the issue (`in progress`, assigned to the maintainer); branch `<issue>-<name>` from
   `origin/develop` in `.worktrees/<branch>/`.
2. Deliver every To-do and Proof item, nothing beyond.
3. Review the whole diff twice: simplification, then correctness against these rules; then the
   builds once on the final head.
4. Commit in English, one simple sentence ending with the issue, `(#n)`; push, add `in review`. Body
   from `.github/PULL_REQUEST_TEMPLATE.md`, `Closes #<issue>` first.
5. Open the pull request, auto-merge on, "Verification" filled: one line per To-do and Proof item,
   `- <item>: delivered in <file:line>, proved by <test>`.
6. Merged: remove the worktree and branch, check the issue is closed.

**Release** `develop` → `main`: on the boss's word only, its own issue and pull request. The engine
then moves its submodule to the merged commit and rebuilds its web modules.
