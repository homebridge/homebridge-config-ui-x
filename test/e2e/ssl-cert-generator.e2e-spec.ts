import { X509Certificate } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { randomSerialNumber, SslCertGeneratorService } from '../../src/core/ssl/ssl-cert-generator.service.js'

describe('SslCertGeneratorService', () => {
  let storagePath: string

  beforeEach(async () => {
    storagePath = await mkdtemp(join(tmpdir(), 'hb-ssl-'))
    vi.stubEnv('UIX_STORAGE_PATH', storagePath)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(storagePath, { recursive: true, force: true })
  })

  it('gives each certificate a serial number of its own', async () => {
    // Regression: every certificate had the serial 01. A browser that had seen one refused the next one, made for
    // a new host name, as it had the same issuer and the same serial
    const generator = new SslCertGeneratorService()

    const first = new X509Certificate((await generator.generateCertificate(['homebridge.local'])).certificate)
    const second = new X509Certificate((await generator.generateCertificate(['homebridge.local', '192.168.1.10'])).certificate)

    expect(first.serialNumber).not.toBe(second.serialNumber)
    expect(first.serialNumber).toMatch(/^[0-9A-F]{32}$/)
    expect(second.subjectAltName).toBe('DNS:homebridge.local, IP Address:192.168.1.10')
  })

  it('loads the certificate it made before, and does not make another', async () => {
    const generator = new SslCertGeneratorService()
    const made = await generator.generateOrLoadCertificate(['homebridge.local'])

    const loaded = await new SslCertGeneratorService().generateOrLoadCertificate(['homebridge.local'])

    expect(loaded.certificate.toString()).toBe(made.certificate.toString())
  })

  it('makes serial numbers that are positive, with no leading zero byte', () => {
    for (let i = 0; i < 500; i++) {
      const first = Number.parseInt(randomSerialNumber().slice(0, 2), 16)
      expect(first).toBeGreaterThanOrEqual(0x01)
      expect(first).toBeLessThanOrEqual(0x7F)
    }
  })
})
