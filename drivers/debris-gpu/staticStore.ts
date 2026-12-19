// The static world on the GPU: the words of each static body where they were first put, and the tree
// over the bodies, written again as one comes or goes. A change costs that body and that small tree.
import { STATIC_BODY_WORDS, STATIC_NODE_WORDS, STATIC_TRIANGLE_FLOATS } from './debrisLayout.ts'
import { createRanges } from './ranges.ts'
import {
  staticTree,
  worldTree,
  type PlacedTree,
  type StaticPiece,
  type StaticTree,
} from './staticWorld.ts'

/** Units a buffer has room for at first. */
const ROOM = 256

/** The most bytes a storage buffer of `device` binds. */
export const mostBytes = ({ limits }: Pick<GPUDevice, 'limits'>) =>
  Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize)

/** A storage buffer of units of `words` words, made again twice as large where it lacks room. */
export function growingBuffer(device: GPUDevice, what: string, words: number) {
  const most = mostBytes(device),
    unit = 4 * words
  const made = (size: number) => {
    const { STORAGE, COPY_DST, COPY_SRC } = GPUBufferUsage
    return device.createBuffer({
      ...{ label: `Trillion3D debris ${what}`, size },
      usage: STORAGE | COPY_DST | COPY_SRC,
    })
  }
  let buffer = made(Math.min(unit * ROOM, most))
  return {
    buffer: () => buffer,
    /** Makes room for `count` units, those there kept; a `RangeError` where the device has none. */
    fit(count: number) {
      const bytes = unit * count
      if (bytes <= buffer.size) return
      if (bytes > most)
        throw new RangeError(`the ${what} take ${bytes} bytes, the device binds ${most}`)
      const larger = made(Math.min(Math.max(bytes, 2 * buffer.size), most - (most % unit))),
        encoder = device.createCommandEncoder({ label: `Trillion3D debris ${what}` })
      encoder.copyBufferToBuffer(buffer, 0, larger, 0, buffer.size)
      device.queue.submit([encoder.finish()])
      buffer.destroy()
      buffer = larger
    },
    write(first: number, data: ArrayBuffer | Float32Array<ArrayBuffer>) {
      device.queue.writeBuffer(buffer, unit * first, data)
    },
  }
}

/** A body's place in the buffers, once it has one, and its words until then. */
type Kept = PlacedTree & { nodes: number; triangles: number; words?: StaticTree }

export type StaticStore = ReturnType<typeof createStaticStore>

export function createStaticStore(device: GPUDevice) {
  const nodes = growingBuffer(device, 'static nodes', STATIC_NODE_WORDS),
    triangles = growingBuffer(device, 'static triangles', STATIC_TRIANGLE_FLOATS),
    worldNodes = growingBuffer(device, 'nodes over the static bodies', STATIC_NODE_WORDS),
    bodies = growingBuffer(device, 'static bodies', STATIC_BODY_WORDS),
    nodeRanges = createRanges(),
    triangleRanges = createRanges(),
    kept = new Map<number, Kept>()

  /** Gives a body its place and writes its words there. Without room, it keeps them and has none. */
  function place(one: Kept, words: StaticTree) {
    const firstNode = nodeRanges.take(one.nodes),
      firstTriangle = triangleRanges.take(one.triangles)
    try {
      nodes.fit(nodeRanges.end())
      triangles.fit(triangleRanges.end())
    } catch (error) {
      nodeRanges.give(firstNode, one.nodes)
      triangleRanges.give(firstTriangle, one.triangles)
      throw error
    }
    nodes.write(firstNode, words.nodes)
    triangles.write(firstTriangle, words.triangles)
    Object.assign(one, { firstNode, firstTriangle, words: undefined })
  }

  return {
    /** Adds a static body: its own tree is built here, whatever the world holds. */
    add(id: number, piece: StaticPiece) {
      const words = staticTree(piece)
      if (!words) return
      kept.set(id, {
        ...{ centre: words.centre, half: words.half, firstNode: 0, firstTriangle: 0, words },
        nodes: words.nodes.byteLength / (4 * STATIC_NODE_WORDS),
        triangles: words.triangles.length / STATIC_TRIANGLE_FLOATS,
      })
    },
    /** Takes a static body out, and answers the box it had; none for one that has no triangle. */
    remove(id: number): Pick<PlacedTree, 'centre' | 'half'> | undefined {
      const one = kept.get(id)
      if (!one) return undefined
      kept.delete(id)
      if (!one.words) {
        nodeRanges.give(one.firstNode, one.nodes)
        triangleRanges.give(one.firstTriangle, one.triangles)
      }
      return one
    },
    /** Writes what changed since it was last called, the bodies' places from `origin`: one that
     *  moved writes no triangle. A `RangeError` where the device has no room. */
    send(origin: readonly number[]) {
      for (const one of kept.values()) if (one.words) place(one, one.words)
      const tree = worldTree([...kept.values()], origin)
      worldNodes.fit(tree.nodes.byteLength / (4 * STATIC_NODE_WORDS))
      bodies.fit(kept.size)
      worldNodes.write(0, tree.nodes)
      bodies.write(0, tree.bodies)
    },
    /** The buffers the step reads: others once `send` made one larger. */
    buffers: () => ({
      ...{ nodes: nodes.buffer(), triangles: triangles.buffer() },
      ...{ worldNodes: worldNodes.buffer(), bodies: bodies.buffer() },
    }),
    dispose() {
      for (const one of [nodes, triangles, worldNodes, bodies]) one.buffer().destroy()
    },
  }
}
