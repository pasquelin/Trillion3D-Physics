/** The bytes of the Jolt module beside this package's code, read as the host reads a file. */
export async function packagedWasm(): Promise<BufferSource> {
  const url = new URL('../../joltPhysics.wasm', import.meta.url)
  if (url.protocol === 'file:') {
    // Asked of the process, not imported: a browser's bundler would look for the module.
    const { readFile } = globalThis.process.getBuiltinModule('node:fs/promises')
    return readFile(url)
  }
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.arrayBuffer()
}
