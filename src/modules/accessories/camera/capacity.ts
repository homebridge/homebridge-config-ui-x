/**
 * How many live camera views and snapshots this machine can take, from its cores, memory and video encoder.
 * Read once; whether the machine is busy right now is checked on each request.
 */
import os from 'node:os'

/** A machine whose 1-minute load is above this many times its cores is busy: new live views and snapshots wait */
export const LOAD_PER_CORE_LIMIT = 1.5

export interface CameraCapacity {
  cores: number
  memoryGb: number
  /** A hardware H.264 encoder is available to ffmpeg */
  hardwareEncoder: boolean
  /** The most live views at once on this machine */
  maxStreams: number
  /** HEVC cameras can be converted to H.264 here */
  hevcAllowed: boolean
}

/** The capacity tiers: 1 view for a small machine, 2 for a modest one, else 4 */
export function capacityFor(host: { cores: number, totalMemory: number, hardwareEncoder: boolean, convertible: boolean }): CameraCapacity {
  const memoryGb = host.totalMemory / 1024 ** 3
  const small = host.cores <= 2 || memoryGb < 2
  const modest = host.cores <= 4
  const software = host.cores >= 4 && memoryGb >= 4
  return {
    cores: host.cores,
    memoryGb: Math.round(memoryGb * 10) / 10,
    hardwareEncoder: host.hardwareEncoder,
    maxStreams: small
      ? 1
      : (modest
          ? 2
          : 4),
    hevcAllowed: host.convertible && (host.hardwareEncoder || software),
  }
}

/** Whether the machine's 1-minute load is too high to start work for a camera now */
export function isOverloaded(): boolean {
  return os.loadavg()[0] > os.cpus().length * LOAD_PER_CORE_LIMIT
}
