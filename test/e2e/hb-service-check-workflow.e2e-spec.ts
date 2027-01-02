import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/**
 * The workflow that checks hb-service (`.github/workflows/hb-service-check.yml`) installs Homebridge as a service. One
 * of the macOS machines is our own and is not thrown away after a job. The service used to keep running there, and
 * wrote into ~/.homebridge while the machine cleared that folder for its next job, which then failed before its first
 * step ("rm: /Users/runner/.homebridge: Directory not empty").
 *
 * The last step of the workflow now stops and removes the service. The step is run here as the shell script it is,
 * with stand-ins for `sudo`, `hb-service`, `launchctl`, `pgrep` and `sleep`, which write down how they were called.
 */
const workflow = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../../.github/workflows/hb-service-check.yml'),
  'utf8',
).replaceAll('\r\n', '\n') // Git on Windows writes other line ends

// The steps of the one job, each as its lines without the indent of the list
const steps = workflow
  .slice(workflow.indexOf('    steps:\n') + '    steps:\n'.length)
  .split(/\n(?= {6}- )/)
  .map(step => step.split('\n').filter(line => !line.trim().startsWith('#')).map(line => line.slice(8)))

function value(step: string[], key: string): string | undefined {
  return step.find(line => line.startsWith(`${key}: `))?.slice(key.length + 2)
}

function script(step: string[]): string {
  const start = step.indexOf('run: |')
  return step.slice(start + 1).map(line => line.slice(2)).join('\n')
}

const cleanUp = steps.find(step => value(step, 'name') === 'Stop and remove the service (macOS)')!

describe('the clean-up at the end of the hb-service check', () => {
  it('is the last step, after the step that reads the log of the service', () => {
    const names = steps.map(step => value(step, 'name') ?? value(step, 'run') ?? value(step, 'uses'))

    expect(cleanUp).toBeDefined()
    expect(names.at(-1)).toBe('Stop and remove the service (macOS)')
    expect(names.at(-2)).toBe('View Errors')
  })

  it('runs on macOS after a failed or cancelled test too', () => {
    expect(value(cleanUp, 'if')).toBe(`\${{ always() && runner.os == 'macOS' }}`)
  })

  it('leaves the result of a failed test alone', () => {
    // `continue-on-error` on an earlier step would turn a failed test into a passed job
    expect(workflow).not.toContain('continue-on-error')
    expect(value(steps.find(step => value(step, 'name') === 'Test hb-service install')!, 'run')).toBe('hb-service status --port 8581')
  })

  describe.skipIf(process.platform === 'win32')('as a shell script', () => {
    let folder: string
    let bin: string
    let calls: string

    /**
     * Put a stand-in for a command on the path. It writes its name and arguments to the list of calls, and then does
     * what `body` says.
     */
    function standIn(name: string, body = 'exit 0') {
      writeFileSync(join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${calls}"\n${body}\n`)
      chmodSync(join(bin, name), 0o755)
    }

    /** Run the step as GitHub runs it (`bash -e`), with only the stand-ins and the system's own tools on the path. */
    function run() {
      const result = spawnSync('bash', [
        '-e',
        '-c',
        script(cleanUp),
      ], {
        encoding: 'utf8',
        env: { PATH: `${bin}:/usr/bin:/bin` },
      })
      let called: string[] = []
      try {
        called = readFileSync(calls, 'utf8').trim().split('\n')
      } catch {
        // no stand-in was called
      }
      return { called, output: result.stdout + result.stderr, status: result.status }
    }

    beforeEach(() => {
      folder = mkdtempSync(join(tmpdir(), 'hb-service-check-'))
      bin = join(folder, 'bin')
      calls = join(folder, 'calls')
      mkdirSync(bin)

      // `sudo env "PATH=$PATH" hb-service uninstall` and `sudo launchctl …` run the command after it
      standIn('sudo', 'exec "$@"')
      standIn('sleep')
    })

    afterEach(() => {
      rmSync(folder, { force: true, recursive: true })
    })

    it('stops and removes the service, and waits until it is gone', () => {
      standIn('hb-service')
      // launchd still knows the service for the first two looks, and its process is there for one look more
      standIn('launchctl', `[ "$(grep -c '^launchctl ' "${calls}")" -gt 2 ] && exit 113; exit 0`)
      standIn('pgrep', `[ "$(grep -c '^pgrep ' "${calls}")" -gt 1 ] && exit 1; exit 0`)

      const { called, output, status } = run()

      expect(status).toBe(0)
      expect(output).toContain('The Homebridge service is stopped and removed.')
      expect(called).toContain('hb-service uninstall')
      expect(called).toContain('launchctl print system/com.homebridge.server')
      expect(called).toContain('pgrep -f ^hb-service')
      // Three looks that still found it, so three waits of a second
      expect(called.filter(call => call === 'sleep 1')).toHaveLength(3)
      // The service is removed before the first look
      expect(called.indexOf('hb-service uninstall')).toBeLessThan(called.indexOf('launchctl print system/com.homebridge.server'))
    })

    it('fails when the service is still there after 60 seconds, so that it is seen here and not in the next job', () => {
      standIn('hb-service')
      standIn('launchctl', 'exit 113')
      standIn('pgrep', 'exit 0')

      const { called, output, status } = run()

      expect(status).toBe(1)
      expect(output).toContain('::error::The Homebridge service is still running 60 seconds after hb-service uninstall.')
      expect(called.filter(call => call === 'sleep 1')).toHaveLength(60)
    })

    it('has nothing to do when the install failed before hb-service was there', () => {
      const { called, output, status } = run()

      expect(status).toBe(0)
      expect(output).toContain('hb-service is not installed, so there is no service to stop.')
      expect(called).toEqual([])
    })
  })
})
