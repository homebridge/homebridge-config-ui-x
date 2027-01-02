import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'

/**
 * The SHA-256 that a `SHASUMS256.txt` file of nodejs.org names for a file.
 * Each line of it is the checksum, two spaces, and the file name.
 * @param shasums - the text of the checksum file
 * @param fileName - the file to look up, e.g. `node-v24.11.0-linux-arm64.tar.gz`
 */
export function findChecksum(shasums: string, fileName: string): string | undefined {
  for (const line of shasums.split('\n')) {
    const [checksum, name] = line.trim().split(/\s+/)
    if (name === fileName && /^[a-f0-9]{64}$/.test(checksum)) {
      return checksum
    }
  }
  return undefined
}

/**
 * The SHA-256 of a file, as lower case hex.
 */
export async function sha256OfFile(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(filePath), hash)
  return hash.digest('hex')
}
