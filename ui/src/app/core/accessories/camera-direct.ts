/**
 * Helpers for a live view the browser plays straight from an iOS 27 camera. The camera's WebRTC offer has one video
 * section per tier it streams (each with an `a=rid` line giving its largest size), then its audio.
 */

export interface DirectTier {
  /** The video section's mid */
  mid: string
  width: number
  height: number
  /** The most bits per second the camera sends at this tier, when its offer says */
  bitrate?: number
  fps?: number
}

/** A tier's size, as `width×height` */
export function tierKey(tier: { width: number, height: number }): string {
  return `${tier.width}×${tier.height}`
}

/** Whether this browser can take HEVC over WebRTC, which every iOS 27 camera sends */
export function canPlayDirect(): boolean {
  try {
    return typeof RTCRtpReceiver !== 'undefined'
      && !!RTCRtpReceiver.getCapabilities?.('video')?.codecs.some(c => c.mimeType.toLowerCase() === 'video/h265')
  } catch {
    return false
  }
}

/**
 * The tiers of a camera's offer, largest first.
 * @param sdp - the camera's SDP offer
 */
export function offerTiers(sdp: string): DirectTier[] {
  const tiers: DirectTier[] = []
  for (const section of sdp.split(/\r?\n(?=m=)/).filter(s => s.startsWith('m=video'))) {
    const mid = section.match(/^a=mid:(\S+)/m)?.[1]
    const rid = section.match(/^a=rid:\S+ send (\S+)/m)?.[1] ?? ''
    const width = Number(rid.match(/max-width=(\d+)/)?.[1])
    const height = Number(rid.match(/max-height=(\d+)/)?.[1])
    if (mid !== undefined && width > 0 && height > 0) {
      const bitrate = Number(rid.match(/max-br=(\d+)/)?.[1]) || undefined
      const fps = Number(rid.match(/max-fps=(\d+)/)?.[1]) || undefined
      tiers.push({ mid, width, height, bitrate, fps })
    }
  }
  return tiers.sort((a, b) => b.width * b.height - a.width * a.height)
}

/**
 * The offer as a browser takes it. The camera writes Opus without its channel count, which WebRTC requires, so a
 * browser would turn the audio down.
 * @param sdp - the camera's SDP offer
 */
export function browserOffer(sdp: string): string {
  return sdp.replace(/^(a=rtpmap:\d+ opus\/48000)(\r?)$/gim, '$1/2$2')
}

/**
 * Whether a camera's offer takes the viewer's voice.
 * @param sdp - the camera's SDP offer
 */
export function offerHearsViewer(sdp: string): boolean {
  return sdp.split(/\r?\n(?=m=)/).some(section => section.startsWith('m=audio') && /^a=sendrecv\s*$/m.test(section))
}

/** How long a tier that showed no picture here keeps the larger tiers of every camera from being tried first */
export const TIER_LIMIT_MS = 10 * 60_000
const TIER_LIMIT_KEY = 'uix-camera-tier-limit'

/** The size of the smallest tier that showed no picture on this browser's connection lately */
export interface TierLimit {
  width: number
  height: number
  at: number
}

/**
 * The tier limit still in force, if any. A browser without storage just has none.
 * @param now - the time now
 */
export function readTierLimit(now = Date.now()): TierLimit | undefined {
  try {
    const limit = JSON.parse(localStorage.getItem(TIER_LIMIT_KEY) ?? 'null') as TierLimit | null
    return limit && now - limit.at < TIER_LIMIT_MS && limit.width > 0 && limit.height > 0
      ? limit
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Remember that a tier showed no picture here, so that for a while every camera starts below it.
 * @param tier - the tier that failed
 * @param now - the time now
 */
export function rememberFailedTier(tier: DirectTier, now = Date.now()): void {
  const limit = readTierLimit(now)
  const smaller = !limit || tier.width * tier.height < limit.width * limit.height
    ? tier
    : limit
  try {
    localStorage.setItem(TIER_LIMIT_KEY, JSON.stringify({ width: smaller.width, height: smaller.height, at: now }))
  } catch { /* no storage: nothing is remembered */ }
}

/**
 * The tiers below a limit, largest first; with no limit, or when every tier is at or above it, all of them.
 * @param tiers - the tiers, largest first
 * @param limit - the size that failed
 */
export function underLimit(tiers: DirectTier[], limit?: TierLimit): DirectTier[] {
  const under = limit
    ? tiers.filter(t => t.width * t.height < limit.width * limit.height)
    : tiers
  return under.length
    ? under
    : tiers
}
