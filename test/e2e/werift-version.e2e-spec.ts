import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'

import { describe, expect, it } from 'vitest'

// werift changes quickly between releases, and the camera relay depends on its packet and sender behaviour
// (payload type and timestamp rewriting, sending before the connection is up). Moving to another version needs
// a full live-view test on real cameras (direct and relayed, H.264 and HEVC, Chrome and Safari); then update both here.
// Keep it in step with the werift version HAP-NodeJS pins, since its own WebRTC (the direct live view) uses that one.
const TESTED_WERIFT_VERSION = '0.29.2'

function readJson(path: string): any {
  return JSON.parse(readFileSync(resolve(process.cwd(), path), 'utf8'))
}

describe('werift version', () => {
  it('is pinned to the tested version in package.json', () => {
    expect(readJson('package.json').dependencies.werift).toBe(TESTED_WERIFT_VERSION)
  })

  it('is the tested version in node_modules', () => {
    expect(readJson('node_modules/werift/package.json').version).toBe(TESTED_WERIFT_VERSION)
  })
})
