// The modules of this build, and the points they plug into: the one file that names a module. The
// world, its joints and its water call the points below and name none; a point calls the function
// of each module the build has (`-DRAGDOLL=OFF` leaves the ragdoll out), straight, inline and chosen
// as it compiles: a module left out costs nothing, and its functions are declared here alone.
// A part, here and in the world, is a body a module made and drives (`Slot::part`).
#pragma once

#include "world/binding.h"

#ifndef TRILLION_RAGDOLL
#error "TRILLION_RAGDOLL is 1 or 0: CMakeLists.txt sets it from its RAGDOLL option"
#endif

namespace trillion {

constexpr bool HAS_RAGDOLL = TRILLION_RAGDOLL != 0;

/// The ragdolls' commands (`ragdoll.cpp`, ragdollLayout.ts): RAGDOLL followed by its parts,
/// RAGDOLL_DRIVE and RAGDOLL_POSE by their per-part words.
/// Runs one ragdoll command, its word count in `words`; false (with `world().error`) on a bad one.
bool ragdollCommand(const uint32_t *w, uint32_t &words);
/// Takes out the ragdoll whose part is in slot `index`, every part with it (`removeBody`).
void dropRagdollOf(uint32_t index);
/// The ragdoll whose part is in slot `index` was pushed by `impulse` (N·s, world): its stagger and
/// its head guard (`ragdollReflexes.cpp`), and a planted sole swept past what its friction holds
/// (`ragdollGround.cpp`). Struck by a body (`contacts.cpp`) moving at `striker` m/s into the part
/// along `impulse` as they met, one too light to move it (`stagger.struck` of `stagger.speed`) is
/// none, and its reflexes feel `bump.felt` of the share that body brought (`bump.share`); a blow
/// they answer is written for a ragdoll that asks it (`EVENT_STRUCK`), naming that body, engine id
/// `by`.
void noteRagdollHit(uint32_t index, JPH::Vec3 impulse, bool struckByBody = false, float striker = 0,
                    uint32_t by = MISS);
/// Whether slot `index` is a part of a ragdoll whose reflexes run and answer the blows of a body
/// whose filter is `by` — its channel one of the ragdoll's `struckBy` (RAGDOLL_COLLISION): what a
/// blow on it is noted for. Read during the step, from any thread: nothing written.
bool ragdollReacts(uint32_t index, JPH::ObjectLayer by);
/// The mass of the ragdoll's part in slot `index` and of all that hangs from it, kg, as simulated —
/// what its reflexes weigh a blow on it against (`noteRagdollHit`); 0 for a slot of no ragdoll's
/// part. Read during the step, from any thread: nothing written.
float ragdollStruckMass(uint32_t index);
/// Whether slot `index` is a part of a ragdoll whose acts read the water (`noteRagdollWater`): one
/// asked none is borne up by the water alone, nothing of it noted.
bool ragdollReadsWater(uint32_t index);
/// The water reaches the ragdoll's part in slot `index` at this step (`buoyancy.cpp`), one whose
/// acts read it (`ragdollReadsWater`): `share` of its volume under the surface, which stands `level`
/// high along up over it, the water a medium of `yield` and `suction` Pa (none: water) — what its
/// acts in a medium read (`ragdollActsMedia.cpp`), noted before the ragdolls are driven; a part the
/// water does not reach is noted nothing.
void noteRagdollWater(uint32_t index, float share, float level, float yield, float suction);
/// The density of the flesh of the ragdoll's part in slot `index`, kg/m³: its flesh's own mass over
/// its capsule's volume (`RAGDOLL_PART_AT.flesh`), never the mass it is simulated at, held near its
/// parent's along its chain — what the world's water bears it as (`buoyancy.cpp`); 0 for a slot of
/// no ragdoll's part.
float ragdollFleshDensity(uint32_t index);
/// Whether slot `index` is a part of a ragdoll the level of detail paused (`RAGDOLL_ASLEEP`): it
/// waits asleep as it is until its drive wakes it (`ragdoll.cpp`).
bool ragdollPaused(uint32_t index);
/// A body left the world: no ragdoll grips it, aims with it or carries it any more
/// (`ragdollTargets.cpp`).
void forgetBody(JPH::BodyID body);
/// `ground` left the world for good: each ragdoll a planted sole of which stood on it is roused
/// (`rouseRig`), asleep on its feet or not — it feels its ground go, falls or hangs, and what it
/// grips bears its weight as it tires (`ragdollTargets.cpp`).
void rouseStanding(JPH::BodyID ground);
/// A body a ragdoll's hand grips was put elsewhere at once: each ragdoll gripping it runs its
/// controller before the next step, at rest or not, which opens a grip whose ends parted
/// (`ragdollGrab.cpp` holdGrip) rather than have its joint yank them together.
void redriveHolders(JPH::BodyID body);
/// The page jointed (`on`) or unjointed the body `body` and the ragdoll part in slot `part`, by
/// the joint `joint`: what the part's ragdoll carries, its balance counts (`joints.cpp`).
void carryBody(uint32_t part, JPH::BodyID body, uint32_t joint, bool on);
/// Whether the ragdoll whose part is in slot `part` holds `other`: what a hand aims with, or what
/// the part — the end of an arm — grips, closed around it. The two never collide (`contacts.cpp`).
/// `ragdollsHold` says whether any ragdoll holds or grips a body (`noteHeld`).
bool ragdollHolds(uint32_t part, JPH::BodyID other);
extern bool ragdollsHold;
/// Drives each ragdoll's parts for a step of `dt` seconds, before the bodies move.
void driveRagdolls(float dt);
/// Closes, once the bodies have stepped, the joints of each ragdoll held to what the solve never
/// moves, outward from its holds (`ragdollHeld.cpp`).
void closeHeldRagdolls();
/// Writes the ragdolls' state once the bodies have stepped.
void writeRagdolls();

// Commands.

/// Whether `op` is a module's command, whether or not the build has that module.
inline bool isModuleCommand(uint32_t op) {
  return op == RAGDOLL || op == RAGDOLL_DRIVE || op == RAGDOLL_POSE || (op >= RAGDOLL_TARGET && op <= RAGDOLL_COLLISION);
}
/// Runs one module command, its word count in `words`; false (with `world().error`) on a bad one,
/// as every command of a module left out is.
inline bool moduleCommand(const uint32_t *w, uint32_t &words) {
  if constexpr (HAS_RAGDOLL) return ragdollCommand(w, words);
  else return (world().error = BAD_COMMAND, false);
}

// The step.

/// Before the bodies move, for a step of `dt` seconds.
inline void beforeStep(float dt) {
  if constexpr (HAS_RAGDOLL) driveRagdolls(dt);
}
/// Once the bodies have stepped and the joints the step broke are out.
inline void afterStep() {
  if constexpr (HAS_RAGDOLL) closeHeldRagdolls();
}
/// Writes the modules' state, after every run, a step taken or not.
inline void writeModules() {
  if constexpr (HAS_RAGDOLL) writeRagdolls();
}

// What happens to a body.

/// The part in slot `index` is removed: its module takes out all that goes with it.
inline void dropPart(uint32_t index) {
  if constexpr (HAS_RAGDOLL) dropRagdollOf(index);
}
/// `body`, no part, is leaving the simulation.
inline void bodyLeaves(JPH::BodyID body) {
  if constexpr (HAS_RAGDOLL) forgetBody(body);
}
/// `body`, no part, left the world for good: what stood on it stands on nothing.
inline void supportGone(JPH::BodyID body) {
  if constexpr (HAS_RAGDOLL) rouseStanding(body);
}
/// `body`, one a part holds (`Slot::held`), was put elsewhere at once.
inline void heldBodyMoved(JPH::BodyID body) {
  if constexpr (HAS_RAGDOLL) redriveHolders(body);
}
/// The page changed the friction of `body`: kept until the next drive reads it, which empties the
/// list (`World::frictionChanged`); with no module to read it, nothing is kept.
inline void frictionSet(JPH::BodyID body) {
  if constexpr (HAS_RAGDOLL) world().frictionChanged.push_back(body);
}
/// The page jointed (`on`) or unjointed `body`, no part, and the part in slot `part`, by `joint`.
inline void partJointed(uint32_t part, JPH::BodyID body, uint32_t joint, bool on) {
  if constexpr (HAS_RAGDOLL) carryBody(part, body, joint, on);
}
/// Whether slot `index` is a part its module paused: it waits asleep, and nothing else wakes it.
inline bool partPaused(uint32_t index) {
  if constexpr (HAS_RAGDOLL) return ragdollPaused(index);
  else return false;
}

// Contacts. Those read during the step are read from any thread, and write nothing.

/// Whether any part holds a body; and whether the part in slot `part` holds `other`: the two never
/// collide. Read during the step.
inline bool partsHold() {
  if constexpr (HAS_RAGDOLL) return ragdollsHold;
  else return false;
}
inline bool partHolds(uint32_t part, JPH::BodyID other) {
  if constexpr (HAS_RAGDOLL) return ragdollHolds(part, other);
  else return false;
}
/// Whether the part in slot `index` answers the blows of a body whose filter is `by`. Read during
/// the step.
inline bool partAnswers(uint32_t index, JPH::ObjectLayer by) {
  if constexpr (HAS_RAGDOLL) return ragdollReacts(index, by);
  else return false;
}
/// The mass a blow on the part in slot `index` is weighed against, kg; 0 for none. Read during the
/// step.
inline float partStruckMass(uint32_t index) {
  if constexpr (HAS_RAGDOLL) return ragdollStruckMass(index);
  else return 0;
}
/// The page pushed the part in slot `index` by `impulse` (N·s, world).
inline void partPushed(uint32_t index, JPH::Vec3 impulse) {
  if constexpr (HAS_RAGDOLL) noteRagdollHit(index, impulse);
}
/// The body of engine id `by`, coming at `striker` m/s along `impulse` (N·s, world), gave it to the
/// part in slot `index` (`partAnswers`): told once the step is done, in the events' order.
inline void partStruck(uint32_t index, JPH::Vec3 impulse, float striker, uint32_t by) {
  if constexpr (HAS_RAGDOLL) noteRagdollHit(index, impulse, true, striker, by);
}

// Water.

/// Whether the part in slot `index` is told the water that reaches it (`partInWater`).
inline bool partReadsWater(uint32_t index) {
  if constexpr (HAS_RAGDOLL) return ragdollReadsWater(index);
  else return false;
}
/// The water reaches the part in slot `index` at this step, before the modules' `beforeStep`:
/// `share` of its volume is under the surface, `level` high along up; the medium yields at `yield`
/// and `suction` Pa, 0 for water.
inline void partInWater(uint32_t index, float share, float level, float yield, float suction) {
  if constexpr (HAS_RAGDOLL) noteRagdollWater(index, share, level, yield, suction);
}
/// The density the water bears the part in slot `index` at, kg/m³; 0, its simulated mass decides.
inline float partDensity(uint32_t index) {
  if constexpr (HAS_RAGDOLL) return ragdollFleshDensity(index);
  else return 0;
}

}  // namespace trillion
