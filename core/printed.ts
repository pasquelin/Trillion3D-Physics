// Files a script prints and the repository keeps: written, or with `--check` compared and refused
// when one is stale.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The printed files, by path, whose text on disk is not `files`' one; a missing file is stale. */
export const staleOf = (files: ReadonlyMap<URL, string>) =>
  [...files].filter(([path, text]) => textAt(path) !== text).map(([path]) => fileURLToPath(path))

function textAt(path: URL) {
  try {
    // A checkout with CR LF line ends holds the same text.
    return readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** Runs a printing script: writes `files`, or checks them when the command line says `--check`. */
export function print(files: ReadonlyMap<URL, string>) {
  if (!process.argv.includes('--check')) {
    for (const [path, text] of files) writeFileSync(path, text)
    return
  }
  const stale = staleOf(files)
  for (const path of stale) console.error(`stale: ${path} (run "npm run generate" in web/)`)
  if (stale.length) process.exitCode = 1
}
