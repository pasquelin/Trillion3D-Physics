// What a thread with no GPU device needs to build a static body's tree for the debris driver
// (`addStaticTree`). It imports no WebGPU code: a worker's bundle holds the tree's code alone.
export { staticTree } from './staticWorld.ts'
export type { StaticPiece, StaticTree } from './staticWorld.ts'
export type { Triangles } from './staticTriangles.ts'
