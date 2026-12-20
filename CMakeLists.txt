# Builds Jolt Physics (pinned submodule `JoltPhysics/`) and this repository's flat batched C API.
# With emscripten (`emcmake cmake`), one standalone WebAssembly module: `joltPhysics.wasm`, or with
# `-DTHREADS=ON` `joltPhysicsThreads.wasm` (atomics, bulk memory, shared memory, Jolt's thread
# pool), driven by the engine's `scripts/build/build-physics-wasm.ts`. No JavaScript glue is
# produced or kept: the engine's own loader (`packages/sdk-browser/src/physics/joltModule.ts`)
# instantiates the module. With a native compiler, the static library `trillion3dPhysics` (the same
# C API, for a native application) and the native bench `joltBench`.
cmake_minimum_required(VERSION 3.20)
project(PhysicsJoltWasm CXX)

set(CMAKE_CXX_STANDARD 17)
option(THREADS "Build the threaded module (shared memory, Jolt's thread pool)" OFF)
# The bench's per-phase profile (`bench/profile.cpp`): never in a shipped module.
option(PROFILE "Time Jolt's profiled scopes, for the bench" OFF)
# The compiler's native cook (`cook/cook.cpp`), linked by the engine's `packages/asset-compiler-rust/build.rs`:
# plain objects (no link-time bitcode), position independent, same Jolt settings as the web module.
option(COOK "Build the native cook library for the compiler" OFF)
# The ragdoll, a module of the Jolt driver (`drivers/jolt/modules.h`): OFF builds without it, its
# commands refused as `BAD_COMMAND` and its exports absent.
option(RAGDOLL "Build the ragdoll module" ON)
if (PROFILE)
  set(PROFILER_IN_DISTRIBUTION ON CACHE BOOL "" FORCE)
  set(JPH_USE_EXTERNAL_PROFILE ON CACHE BOOL "" FORCE)
  set(PROFILE_SOURCES bench/profile.cpp)
  set(PROFILE_EXPORTS ",'_jolt_profile_name','_jolt_profile_ms','_jolt_profile_reset'")
endif ()
if (THREADS)
  # Every object, Jolt's included, must carry the atomics and bulk-memory features.
  add_compile_options(-pthread)
  set(NAME joltPhysicsThreads)
  set(SOURCES drivers/jolt/world/thread.cpp)
  set(THREAD_OPTIONS -pthread)
  set(THREAD_EXPORTS ",'_jolt_thread_stack'")
else ()
  set(NAME joltPhysics)
endif ()
set(DOUBLE_PRECISION OFF CACHE BOOL "" FORCE)
set(USE_WASM_SIMD ON CACHE BOOL "" FORCE)
set(CPP_EXCEPTIONS_ENABLED OFF CACHE BOOL "" FORCE)
set(CPP_RTTI_ENABLED OFF CACHE BOOL "" FORCE)
set(ENABLE_ALL_WARNINGS OFF CACHE BOOL "" FORCE)
set(ENABLE_INSTALL OFF CACHE BOOL "" FORCE)
set(ENABLE_OBJECT_STREAM OFF CACHE BOOL "" FORCE)
set(GENERATE_DEBUG_SYMBOLS OFF CACHE BOOL "" FORCE)
set(DEBUG_RENDERER_IN_DEBUG_AND_RELEASE OFF CACHE BOOL "" FORCE)
set(PROFILER_IN_DEBUG_AND_RELEASE OFF CACHE BOOL "" FORCE)
set(FLOATING_POINT_EXCEPTIONS_ENABLED OFF CACHE BOOL "" FORCE)
if (COOK)
  set(INTERPROCEDURAL_OPTIMIZATION OFF CACHE BOOL "" FORCE)
  set(CMAKE_POSITION_INDEPENDENT_CODE ON)
else ()
  set(INTERPROCEDURAL_OPTIMIZATION ON CACHE BOOL "" FORCE)
endif ()
set(JPH_USE_DX12 OFF CACHE BOOL "" FORCE)
set(JPH_USE_VK OFF CACHE BOOL "" FORCE)
set(JPH_USE_MTL OFF CACHE BOOL "" FORCE)
set(JPH_USE_CPU_COMPUTE OFF CACHE BOOL "" FORCE)
add_subdirectory(JoltPhysics/Build Jolt)
if (MSVC)
  # Under Jolt's own `/fp:fast`, MSVC 14.52 turns the `-0.0f` of its sign masks into `0.0f`, and its
  # rotations are wrong (JoltPhysics #2222, after the pinned commit). The last `/fp` given wins.
  target_compile_options(Jolt PRIVATE /fp:precise)
endif ()

if (COOK)
  add_library(joltCook STATIC cook/cook.cpp)
  target_include_directories(joltCook PRIVATE drivers/jolt)
  target_link_libraries(joltCook PUBLIC Jolt)
  return()
endif ()
# The flat C API's sources (`drivers/jolt/`), shared by the web module, the native library and the
# native bench. Their order is the link's: another order gives a module of other bytes.
if (RAGDOLL)
  set(MODULES TRILLION_RAGDOLL=1)
  set(RAGDOLL_EXPORTS ",'_jolt_ragdolls','_jolt_ragdoll_words','_jolt_reflex_visits','_jolt_held_visits','_jolt_drive_visits','_jolt_scene_cast_visits'")
  set(RAGDOLL_SOURCES
    ragdoll/ragdoll.cpp ragdoll/ragdollDrive.cpp ragdoll/ragdollGrounded.cpp
    ragdoll/ragdollReflexes.cpp ragdoll/ragdollBalance.cpp ragdoll/ragdollStep.cpp
    ragdoll/ragdollBrace.cpp ragdoll/ragdollLying.cpp ragdoll/ragdollPassive.cpp
    ragdoll/ragdollEdge.cpp ragdoll/ragdollWall.cpp ragdoll/ragdollWindmill.cpp
    ragdoll/ragdollRoll.cpp ragdoll/ragdollLook.cpp ragdoll/ragdollAim.cpp ragdoll/ragdollGrab.cpp
    ragdoll/ragdollTargets.cpp ragdoll/ragdollShot.cpp ragdoll/ragdollActs.cpp
    ragdoll/ragdollActsStand.cpp ragdoll/ragdollActsHang.cpp ragdoll/ragdollActsObjects.cpp
    ragdoll/ragdollActsBodies.cpp ragdoll/ragdollActsWall.cpp ragdoll/ragdollRise.cpp
    ragdoll/ragdollCrawl.cpp ragdoll/ragdollGround.cpp ragdoll/ragdollFracture.cpp
    ragdoll/ragdollJointPose.cpp ragdoll/ragdollActsRide.cpp ragdoll/ragdollTear.cpp
    ragdoll/ragdollHeld.cpp ragdoll/ragdollActsMedia.cpp)
else ()
  set(MODULES TRILLION_RAGDOLL=0)
endif ()
set(PHYSICS_SOURCES
  world/world.cpp world/filters.cpp world/contacts.cpp world/commands.cpp world/shapes.cpp
  world/report.cpp world/restore.cpp world/carry.cpp world/overlap.cpp world/triangles.cpp
  character/character.cpp
  water/buoyancy.cpp water/submerged.cpp water/polyVolume.cpp joints/joints.cpp
  joints/jointHolds.cpp joints/jointSettings.cpp joints/jointMotors.cpp joints/keptPath.cpp
  vehicle/vehicles.cpp vehicle/vehicleSettings.cpp vehicle/vehicleTune.cpp
  vehicle/vehicleWheelsTune.cpp vehicle/vehicleDrive.cpp soft/soft.cpp soft/softContacts.cpp
  water/waterPlanes.cpp water/roundVolume.cpp
  ${RAGDOLL_SOURCES}
  terrain/terrain.cpp terrain/terrainLift.cpp terrain/terrainWheels.cpp)
list(TRANSFORM PHYSICS_SOURCES PREPEND drivers/jolt/)
if (NOT EMSCRIPTEN)
  # Jolt is built without RTTI: a constraint of ours derived from its classes (`keptPath.cpp`) too.
  if (MSVC)
    set(NATIVE_OPTIONS /GR-)
  else ()
    set(NATIVE_OPTIONS -O3 -fno-rtti)
  endif ()
  # The C API compiled once, for the library and the bench.
  add_library(trillion3dPhysicsObjects OBJECT ${PHYSICS_SOURCES})
  target_include_directories(trillion3dPhysicsObjects PRIVATE drivers/jolt)
  target_link_libraries(trillion3dPhysicsObjects PUBLIC Jolt)
  target_compile_definitions(trillion3dPhysicsObjects PRIVATE ${MODULES})
  target_compile_options(trillion3dPhysicsObjects PRIVATE ${NATIVE_OPTIONS})
  # The native library: the same C API as the web module, linked by a native application.
  add_library(trillion3dPhysics STATIC $<TARGET_OBJECTS:trillion3dPhysicsObjects>)
  target_include_directories(trillion3dPhysics PUBLIC drivers/jolt)
  target_link_libraries(trillion3dPhysics PUBLIC Jolt)
  # The native bench (`bench/native.cpp`), for comparison with the web module; never shipped.
  add_executable(joltBench bench/native.cpp $<TARGET_OBJECTS:trillion3dPhysicsObjects> ${PROFILE_SOURCES})
  target_link_libraries(joltBench PRIVATE Jolt)
  target_compile_options(joltBench PRIVATE ${NATIVE_OPTIONS})
  return()
endif ()

add_executable(${NAME} ${PHYSICS_SOURCES} drivers/jolt/world/heap.cpp ${SOURCES} ${PROFILE_SOURCES})
target_include_directories(${NAME} PRIVATE drivers/jolt)
target_link_libraries(${NAME} PRIVATE Jolt)
set_target_properties(${NAME} PROPERTIES SUFFIX ".wasm")
target_compile_definitions(${NAME} PRIVATE ${MODULES})
# Jolt is built without RTTI: a constraint of ours derived from its classes (`keptPath.cpp`) too.
target_compile_options(${NAME} PRIVATE -O3 -msimd128 -fno-rtti)
target_link_options(${NAME} PRIVATE
  -O3 -msimd128 --no-entry ${THREAD_OPTIONS}
  -sSTANDALONE_WASM=1 -sIMPORTED_MEMORY=1 -sALLOW_MEMORY_GROWTH=1
  -sINITIAL_MEMORY=33554432 -sMAXIMUM_MEMORY=4294967296 -sSTACK_SIZE=1048576
  -sFILESYSTEM=0 -sASSERTIONS=0 -sERROR_ON_UNDEFINED_SYMBOLS=1
  "-sEXPORTED_FUNCTIONS=['_jolt_init','_jolt_buffer','_jolt_step','_jolt_event_count','_jolt_dropped_events','_jolt_update_error','_jolt_refused_count','_jolt_refused','_jolt_diverged_count','_jolt_diverged','_jolt_centred_count','_jolt_centred','_jolt_centre','_jolt_error','_jolt_active_count','_jolt_owed_leaves','_jolt_cast_buffer','_jolt_cast','_jolt_ignore_set','_jolt_overlap_buffer','_jolt_overlap','_jolt_overlap_hits','_jolt_shape_triangles','_jolt_shape_triangle_buffer','_jolt_shape_triangles_release','_jolt_character','_jolt_water_query','_jolt_water_pieces','_jolt_broken_count','_jolt_broken','_jolt_link_visits','_jolt_break_visits','_jolt_place_visits','_jolt_layout_digest','_jolt_vehicles','_jolt_vehicle_words','_jolt_soft','_jolt_soft_words','_jolt_concurrency','_jolt_restitution','_jolt_penetration_slop','_jolt_fixed_step','_jolt_carry_ids','_jolt_carry_save','_jolt_carry_buffer','_jolt_carry_load','_jolt_wave_buffer','_jolt_water_planes'${RAGDOLL_EXPORTS},'_jolt_field_remakes','_jolt_heap_bytes'${THREAD_EXPORTS}${PROFILE_EXPORTS}]")
