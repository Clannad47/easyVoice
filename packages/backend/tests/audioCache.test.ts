import { mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import type audioCache from '../src/services/audioCache.service'

let cacheDir: string
jest.mock('../src/config', () => ({
  ...jest.requireActual('../src/config'),
  AUDIO_CACHE_DIR: cacheDir,
}))

const audio = {
  voice: 'zh-CN-XiaoxiaoNeural',
  text: '你好',
  rate: '+0%',
  pitch: '+0Hz',
  volume: '+0%',
  audio: 'sample.mp3',
  srt: 'sample.srt',
}
const yearMs = 31_536_000_000

test.each<[string | undefined, number]>([
  ['1500', 1500],
  [undefined, yearMs],
  ['', yearMs],
  ['0', yearMs],
  ['-1000', yearMs],
  ['1.5', yearMs],
  ['1000ms', yearMs],
  ['9007199254740992', yearMs],
])('audio cache expiry with AUDIO_CACHE_TTL_MS="%s"', async (configuredTtl, ttl) => {
  cacheDir = await mkdtemp(join(tmpdir(), 'easyvoice-audio-cache-'))
  try {
    jest.replaceProperty(process, 'env', { ...process.env, AUDIO_CACHE_TTL_MS: configuredTtl })
    jest.resetModules()
    // Load the singleton after setting the environment for this case.
    const { default: cache } = jest.requireActual<{ default: typeof audioCache }>(
      '../src/services/audioCache.service',
    )
    const now = 1_700_000_000_000
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now)

    await cache.setAudio(audio.text, audio)

    clock.mockReturnValue(now + ttl - 1)
    expect(await cache.getAudio(audio.text)).toEqual(audio)

    clock.mockReturnValue(now + ttl + 1)
    expect(await cache.getAudio(audio.text)).toBeNull()
  } finally {
    jest.restoreAllMocks()
    await rm(cacheDir, { recursive: true, force: true })
  }
})
