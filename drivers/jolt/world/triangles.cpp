// The triangles of a cooked shape, for a driver that meets the static world outside Jolt: the page
// holds a cooked shape as Jolt's binary state alone (`world/restore.cpp`).
#include "world/binding.h"
#include "world/restore.h"

#include <Jolt/Physics/Collision/CollisionCollectorImpl.h>
#include <Jolt/Physics/Collision/TransformedShape.h>

using namespace JPH;

namespace trillion {

namespace {

/// Nine floats a triangle: its three corners, metres in the shape's own frame.
std::vector<Float3> corners;

/// Adds to `corners` the triangles of `leaf`, a shape that holds no other.
void readLeaf(const TransformedShape &leaf, const AABox &box) {
  constexpr int BATCH = 256;
  static_assert(BATCH >= Shape::cGetTrianglesMinTrianglesRequested);
  Shape::GetTrianglesContext context;
  leaf.GetTrianglesStart(context, box, RVec3::sZero());
  for (size_t count = corners.size();;) {
    corners.resize(count + BATCH * 3);
    const int found = leaf.GetTrianglesNext(context, BATCH, corners.data() + count);
    count += size_t(found) * 3;
    if (found == 0) return corners.resize(count);
  }
}

/// Fills `corners` with the triangles of `shape`. Only a leaf gives its triangles: a compound, or a
/// shape scaled, turned or moved, is walked down to its leaves first.
void readTriangles(const Shape &shape) {
  const Vec3 centre = shape.GetCenterOfMass();
  AABox box = shape.GetLocalBounds();
  box.Translate(centre);
  // The box only leaves out what is far from it: a margin keeps a triangle that lies on its side.
  box.ExpandBy(Vec3::sOne());
  AllHitCollisionCollector<TransformedShapeCollector> leaves;
  TransformedShape(RVec3(centre), Quat::sIdentity(), &shape, BodyID()).CollectTransformedShapes(box, leaves);
  for (const TransformedShape &leaf : leaves.mHits) readLeaf(leaf, box);
}

}  // namespace

}  // namespace trillion

extern "C" {

/// Reads the triangles of the cooked shape `handle` (RESTORE's) and returns their count; 0 when the
/// handle is unknown.
uint32_t jolt_shape_triangles(uint32_t handle) {
  trillion::corners.clear();
  if (RefConst<Shape> shape = trillion::cookedShape(handle, Vec3::sOne())) trillion::readTriangles(*shape);
  return uint32_t(trillion::corners.size() / 3);
}
/// The triangles last read, nine floats each, until the next read or release.
const float *jolt_shape_triangle_buffer() { return reinterpret_cast<const float *>(trillion::corners.data()); }
/// Gives the buffer's memory back.
void jolt_shape_triangles_release() { std::vector<Float3>().swap(trillion::corners); }

}  // extern "C"
