import { AzureTtsEngine, parseAzureProsody } from '../src/tts/engines/azureTts'
import { mp3DurationMs, silentMp3 } from '../src/utils/mp3'

const env = { AZURE_SPEECH_REGION: ' EastUS ', AZURE_SPEECH_KEY: 'test-speech-key' }
const endpoint = 'https://eastus.tts.speech.microsoft.com/cognitiveservices'
const voice = 'zh-CN-YunxiNeural'
const neutralVoice = 'en-US-JennyNeural'
const rows = [
  { ShortName: voice, Locale: 'zh-CN', LocalName: '云希', StyleList: ['chat', 'cheerful', 'sad', 'terrified', 'disgruntled', 'neutral'] },
  { ShortName: neutralVoice, Locale: 'en-US', DisplayName: 'Jenny' },
]

afterEach(() => jest.restoreAllMocks())

test('requests the authenticated regional catalog, lists only exact supported styles and refreshes upon expiry', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(0)
  const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(rows))
  const engine = new AzureTtsEngine(env)
  const catalog = await engine.getVoices()
  expect(catalog).toEqual([
    { id: voice, name: '云希', language: 'zh-CN', emotions: ['高兴', '悲伤'] },
    { id: neutralVoice, name: 'Jenny', language: 'en-US', emotions: [] },
  ])
  const [[url, request]] = fetcher.mock.calls
  expect(url).toBe(`${endpoint}/voices/list`)
  expect(request?.redirect).toBe('error')
  expect(new Headers(request?.headers).get('Ocp-Apim-Subscription-Key')).toBe(env.AZURE_SPEECH_KEY)
  catalog[0].emotions.push('惊讶')
  expect((await engine.getVoices())[0].emotions).toEqual(['高兴', '悲伤'])
  expect(fetcher).toHaveBeenCalledTimes(1)
  clock.mockReturnValue(60 * 60 * 1000)
  await engine.getVoices()
  expect(fetcher).toHaveBeenCalledTimes(2)
})

test.each([{}, { AZURE_SPEECH_REGION: 'eastus' }, { ...env, AZURE_SPEECH_REGION: 'evil.test/?' }])(
  'refuses to fetch with invalid configuration (%p)', async (config) => {
    const fetcher = jest.spyOn(globalThis, 'fetch')
    const engine = new AzureTtsEngine(config)
    expect(engine.configured).toBe(false)
    await expect(engine.getVoices()).rejects.toThrow('AZURE_SPEECH_REGION and AZURE_SPEECH_KEY')
    expect(fetcher).not.toHaveBeenCalled()
  },
)

test('renders escaped text with supported emotion and relative prosody, returning concat-ready MP3 frames', async () => {
  const speech = silentMp3(48).buffer
  const seekHeader = silentMp3(24).buffer
  seekHeader.write('Xing', 13)
  const id3v2 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 2, 0, 0])
  const id3v1 = Buffer.alloc(128)
  id3v1.write('TAG')
  const payload = Buffer.concat([id3v2, seekHeader, speech, id3v1])
  const fetcher = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(rows))
    .mockResolvedValueOnce(new Response(Uint8Array.from(payload)))
  const rendered = await new AzureTtsEngine(env).synthesizeSegment(`A & <b> "词" '😀'`, {
    voice, emotion: '高兴', rate: ' 12 ', pitch: '-6Hz', volume: '+08%',
  })
  const [url, request] = fetcher.mock.calls[1]
  expect(url).toBe(`${endpoint}/v1`)
  expect(request).toMatchObject({ method: 'POST', redirect: 'error' })
  const headers = new Headers(request?.headers)
  expect(headers.get('Ocp-Apim-Subscription-Key')).toBe(env.AZURE_SPEECH_KEY)
  expect(headers.get('Content-Type')).toBe('application/ssml+xml')
  expect(headers.get('X-Microsoft-OutputFormat')).toBe('audio-24khz-96kbitrate-mono-mp3')
  expect(request?.body).toBe(
    '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="zh-CN">' +
    '<voice name="zh-CN-YunxiNeural"><mstts:express-as style="cheerful"><prosody rate="+12%" pitch="-6Hz" volume="+8%">' +
    'A &amp; &lt;b&gt; &quot;词&quot; &apos;😀&apos;</prosody></mstts:express-as></voice></speak>',
  )
  expect(rendered.audio).toEqual(speech)
  expect(rendered.durationMs).toBe(48)
  expect(mp3DurationMs(Buffer.concat([rendered.audio, rendered.audio]))).toBe(96)
})

test('a voice without styles accepts explicit neutral while preserving its prosody', async () => {
  const fetcher = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(rows))
    .mockResolvedValueOnce(new Response(Uint8Array.from(silentMp3(24).buffer)))
  await new AzureTtsEngine(env).synthesizeSegment('Hello', {
    voice: neutralVoice, emotion: '中性', pitch: '', volume: '-99%', rate: '+0%',
  })
  expect(fetcher.mock.calls[1][1]?.body).toContain(
    '<voice name="en-US-JennyNeural"><prosody volume="-99%">Hello</prosody></voice>',
  )
})

test.each([
  [{ voice: 'unknown' }, 'Unknown Azure Speech voice'],
  [{ voice, emotion: '恐惧' }, 'does not support emotion 恐惧'],
  [{ voice, emotion: 'cheerful' }, 'does not support emotion cheerful'],
  [{ voice: neutralVoice, emotion: '高兴' }, 'does not support emotion 高兴'],
] as const)('rejects unsupported selections before POST (%p)', async (options, message) => {
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(rows))
  await expect(new AzureTtsEngine(env).synthesizeSegment('你好', options)).rejects.toThrow(message)
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([`${endpoint}/voices/list`])
})

test.each([
  { rate: '+100%' }, { rate: '+5Hz' }, { pitch: '+3%' }, { volume: '+2.5%' }, { volume: `+10%" pitch="600Hz` },
])('preflight rejects invalid prosody (%p)', (prosody) => {
  expect(() => parseAzureProsody(prosody)).toThrow('must be an integer')
})

test.each(['catalog', 'synthesis'])('cancelling during %s aborts the request', async (phase) => {
  const controller = new AbortController()
  const engine = new AzureTtsEngine(env)
  const fetcher = jest.spyOn(globalThis, 'fetch')
  if (phase === 'synthesis') {
    fetcher.mockResolvedValueOnce(Response.json(rows))
    await engine.getVoices()
  }
  let start!: (signal: AbortSignal) => void
  const started = new Promise<AbortSignal>((resolve) => { start = resolve })
  fetcher.mockImplementationOnce((_url, request) => new Promise((_resolve, reject) => {
    const signal = request!.signal!
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    start(signal)
  }))
  const render = engine.synthesizeSegment('你好', { voice, signal: controller.signal })
  const signal = await started
  controller.abort()
  await expect(render).rejects.toMatchObject({ name: 'AbortError' })
  expect(signal.aborted).toBe(true)
  expect(fetcher).toHaveBeenCalledTimes(phase === 'catalog' ? 1 : 2)
})

test('the synthesis timeout stays active through the response body', async () => {
  const timeout = new AbortController()
  const engine = new AzureTtsEngine(env)
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(rows))
  await engine.getVoices()
  jest.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal)
  fetcher.mockImplementationOnce(async (_url, request) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        request!.signal!.addEventListener('abort', () => controller.error(request!.signal!.reason))
      },
      pull() { timeout.abort() },
    })
    return new Response(body)
  })
  await expect(engine.synthesizeSegment('你好', { voice })).rejects.toThrow('synthesis timed out')
})

test('failed requests neither leak upstream content nor poison the cached catalog', async () => {
  const fetcher = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(env.AZURE_SPEECH_KEY, { status: 401 }))
    .mockResolvedValueOnce(Response.json(rows))
    .mockRejectedValueOnce(new Error(env.AZURE_SPEECH_KEY))
    .mockResolvedValueOnce(new Response('not audio'))
  const engine = new AzureTtsEngine(env)
  await expect(engine.getVoices()).rejects.toMatchObject({ message: 'Azure Speech voice catalog failed (HTTP 401)' })
  await expect(engine.synthesizeSegment('你好', { voice })).rejects.toMatchObject({ message: 'Azure Speech synthesis request failed' })
  await expect(engine.synthesizeSegment('你好', { voice })).rejects.toThrow('no playable MP3 audio')
  expect(fetcher.mock.calls.filter(([url]) => url === `${endpoint}/voices/list`)).toHaveLength(2)
})
