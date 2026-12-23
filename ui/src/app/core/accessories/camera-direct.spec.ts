import { beforeEach, describe, expect, it } from 'vitest'

import { browserOffer, offerHearsViewer, offerTiers, readTierLimit, rememberFailedTier, TIER_LIMIT_MS, underLimit } from './camera-direct'

function video(mid: number, w: number, h: number) {
  return [
    'm=video 9 UDP/TLS/RTP/SAVPF 99',
    `a=mid:${mid}`,
    `a=rid:r${mid} send max-width=${w};max-height=${h}`,
  ].join('\r\n')
}

const SDP = `${[
  'v=0',
  video(0, 3840, 2160),
  video(2, 640, 360),
  video(1, 1280, 720),
  'm=audio 9 UDP/TLS/RTP/SAVPF 110',
  'a=mid:3',
  'a=rtpmap:110 opus/48000',
].join('\r\n')}\r\n`

describe('offerTiers', () => {
  it('lists the video tiers largest first, with their mids', () => {
    expect(offerTiers(SDP)).toEqual([
      { mid: '0', width: 3840, height: 2160 },
      { mid: '1', width: 1280, height: 720 },
      { mid: '2', width: 640, height: 360 },
    ])
  })
})

describe('browserOffer', () => {
  it('adds the channel count to opus', () => {
    expect(browserOffer(SDP)).toContain('a=rtpmap:110 opus/48000/2\r\n')
  })

  it('leaves an existing channel count alone', () => {
    const sdp = 'a=rtpmap:110 opus/48000/2\r\n'
    expect(browserOffer(sdp)).toBe(sdp)
  })
})

describe('the tier limit', () => {
  const big = { mid: '0', width: 3840, height: 2160 }
  const mid = { mid: '1', width: 1280, height: 720 }
  const small = { mid: '2', width: 640, height: 360 }

  beforeEach(() => localStorage.clear())

  it('remembers a failed tier for ten minutes, then forgets it', () => {
    rememberFailedTier(big, 1000)
    expect(readTierLimit(1000 + TIER_LIMIT_MS - 1)).toMatchObject({ width: 3840, height: 2160 })
    expect(readTierLimit(1000 + TIER_LIMIT_MS)).toBeUndefined()
  })

  it('keeps the smaller of two failed tiers', () => {
    rememberFailedTier(mid, 1000)
    rememberFailedTier(big, 2000)
    expect(readTierLimit(2000)).toMatchObject({ width: 1280, height: 720 })
  })

  it('starts below the limit, and uses every tier when none is below it', () => {
    expect(underLimit([big, mid, small], { width: 3840, height: 2160, at: 0 })).toEqual([mid, small])
    expect(underLimit([big, mid, small])).toEqual([big, mid, small])
    expect(underLimit([big], { width: 1280, height: 720, at: 0 })).toEqual([big])
  })

  it('reads nothing from storage it can not parse', () => {
    localStorage.setItem('uix-camera-tier-limit', '{oops')
    expect(readTierLimit()).toBeUndefined()
  })
})

describe('offerHearsViewer', () => {
  it('is true only when the audio section takes audio too', () => {
    const offer = (audio: string) => [
      'v=0',
      'm=video 9 X 99',
      'a=sendrecv',
      'm=audio 9 X 110',
      `a=${audio}`,
      '',
    ].join('\r\n')
    expect(offerHearsViewer(offer('sendrecv'))).toBe(true)
    expect(offerHearsViewer(offer('sendonly'))).toBe(false)
  })
})
