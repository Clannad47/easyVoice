import { MingTtsEngine } from '../src/tts/engines/mingTts'

const engine = new MingTtsEngine('http://127.0.0.1:8765', '灵小柔')

afterEach(() => jest.restoreAllMocks())

test('reports loading without requesting the voice list', async () => {
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ status: 'ok', loaded: false })
  )
  await expect(engine.getVoices()).rejects.toThrow('模型尚未就绪')
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['http://127.0.0.1:8765/health'])
})

test('a failed synthesis sends only one request, to Ming, with the default voice', async () => {
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ error: 'model unavailable' }, { status: 503 })
  )
  await expect(engine.synthesize('这是本地文本。', {})).rejects.toThrow('model unavailable')
  const [call] = fetcher.mock.calls
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(call[0]).toBe('http://127.0.0.1:8765/tts')
  expect(JSON.parse(String(call[1]?.body))).toEqual({ text: '这是本地文本。', voice: '灵小柔', seed: 0 })
})

test.each(['relative.wav', 'https://example.com/file.wav'])('rejects a non-local WAV path: %s', async (wav_path) => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ wav_path }))
  await expect(engine.synthesize('这是本地文本。', { voice: '灵小萌' })).rejects.toThrow('本地 WAV 路径')
})
