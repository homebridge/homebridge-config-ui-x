import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

/**
 * Read the Homebridge startup options saved by the UI.
 *
 * Returns `undefined` only when there is no such file, as on a new install. A file that is there but can't be read
 * is tried again, then the error is thrown, so the caller can tell the two apart.
 */
export async function readStartupOptions(path: string, attempts = 3, delayMs = 500): Promise<Record<string, any> | undefined> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const options = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
      if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new Error('the file is not a JSON object')
      }
      return options
    } catch (e) {
      if (e?.code === 'ENOENT') {
        return undefined
      }
      if (attempt >= attempts) {
        throw e
      }
      await sleep(delayMs)
    }
  }
}
