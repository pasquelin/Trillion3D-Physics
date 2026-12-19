// The triangles of a cooked shape, for a driver that meets the static world outside Jolt: the page
// holds a cooked shape as Jolt's binary state alone (`world/restore.cpp`).
#include "world/binding.h"
#include "world/restore.h"

using namespace JPH;

namespace trillion {

namespace {

/// Nine floats a triangle: its three corners, metres in the shape's own frame.
std::vector<Float3> corners;

/// Fills `corners` with the triangles of `shape`.
void readTriangles(const Shape &shape) {
  constexpr int BATCH = 256;
  static_assert(BATCH >= Shape::cGetTrianglesMinTrianglesRequested);
  const Vec3 centre = shape.GetCenterOfMass();
  AABox box = shape.GetLocalBounds();
  box.Translate(centre);
  // The box only leaves out what is far from it: a margin keeps a triangle that lies on its side.
  box.ExpandBy(Vec3::sOne());
  Shape::GetTrianglesContext context;
  shape.GetTrianglesStart(context, box, centre, Quat::sIdentity(), Vec3::sOne());
  for (size_t count = 0;;) {
    corners.resize((count + BATCH) * 3);
    const int found = shape.GetTrianglesNext(context, BATCH, corners.data() + count * 3);
    count += size_t(found);
    if (found == 0) return corners.resize(count * 3);
  }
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
