import type * as ChildProcess from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { MingTtsEngine } from '../src/tts/engines/mingTts'
import { silentMp3 } from '../src/utils/mp3'

const engine = new MingTtsEngine('http://127.0.0.1:8765', '灵小柔')

afterEach(() => jest.restoreAllMocks())

test('reports loading without requesting the voice list', async () => {
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ status: 'ok', loaded: false })
  )
  await expect(engine.getVoices()).rejects.toThrow('模型尚未就绪')
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['http://127.0.0.1:8765/health'])
})

test.each([undefined, ''])('synthesis without explicit emotion (%p) makes only the plain TTS request', async (emotion) => {
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ error: 'model unavailable' }, { status: 503 })
  )
  await expect(engine.synthesize('这是本地文本。', { emotion })).rejects.toThrow('model unavailable')
  const [call] = fetcher.mock.calls
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(call[0]).toBe('http://127.0.0.1:8765/tts')
  expect(JSON.parse(String(call[1]?.body))).toEqual({ text: '这是本地文本。', voice: '灵小柔', seed: 0 })
})

test.each(['relative.wav', 'https://example.com/file.wav'])('rejects a non-local WAV path: %s', async (wav_path) => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ wav_path }))
  await expect(engine.synthesize('这是本地文本。', { voice: '灵小萌' })).rejects.toThrow('本地 WAV 路径')
})

test.each([
  { tasks: ['TTS', 'EMOTION'], expected: ['高兴', '中性'] },
  { tasks: ['TTS'], expected: [] },
])('only lists emotions when the engine supports EMOTION ($tasks)', async ({ tasks, expected }) => {
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    expect(url).toBe('http://127.0.0.1:8765/capabilities')
    return Response.json({ tasks, emotions: ['高兴', '中性'] })
  })
  await expect(engine.getEmotions()).resolves.toEqual(expected)
})

test('emotional synthesis uses a neutral reference per voice per render', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easyvoice-ming-'))
  try {
    const chineseReference = join(dir, 'zh.wav')
    const englishReference = join(dir, 'en.wav')
    const newRenderReference = join(dir, 'new-render.wav')
    const generatedWav = join(dir, 'result.wav')
    await Promise.all([chineseReference, englishReference, newRenderReference, generatedWav].map((file) => writeFile(file, '')))

    const { buffer: audio, durationMs } = silentMp3(48)
    const childProcess = jest.requireActual<typeof ChildProcess>('node:child_process')
    jest.spyOn(childProcess, 'spawn').mockImplementation((_command, args) => {
      expect(args).toContain(generatedWav)
      const child = Object.assign(new childProcess.ChildProcess(), { stdout: new PassThrough(), stderr: new PassThrough() })
      queueMicrotask(() => {
        child.stdout.end(audio)
        child.emit('close', 0)
      })
      return child
    })

    const fetcher = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected Ming request'))
    for (const wav_path of [chineseReference, generatedWav, generatedWav, englishReference, generatedWav, newRenderReference, generatedWav]) {
      fetcher.mockResolvedValueOnce(Response.json({ wav_path }))
    }

    const referenceByVoice = new Map<string, string>()
    await expect(engine.synthesizeSegment('我们到了。', { emotion: '高兴', referenceByVoice })).resolves.toEqual({ audio, durationMs })
    await engine.synthesizeSegment('门开了。', { emotion: '中性', referenceByVoice })
    await engine.synthesizeSegment('We are here.', { voice: 'UK_George', emotion: '惊讶', referenceByVoice })
    await engine.synthesizeSegment('进来吧。', { emotion: '高兴', referenceByVoice: new Map() })

    const calls = fetcher.mock.calls.map(([url, init]) => [new URL(String(url)).pathname, JSON.parse(String(init?.body))])
    const chineseTts = ['/tts', { text: expect.stringMatching(/[\u4e00-\u9fff]/), voice: '灵小柔', seed: 0 }]
    const emotional = (text: string, prompt_wav_path: string, emotion: string) => [
      '/generate', { task: 'EMOTION', text, prompt_wav_path, controls: { emotion }, seed: 0 },
    ]
    expect(calls).toEqual([
      chineseTts,
      emotional('我们到了。', chineseReference, '高兴'),
      emotional('门开了。', chineseReference, '中性'),
      ['/tts', { text: expect.stringMatching(/^[a-z ,.!]+$/i), voice: 'UK_George', seed: 0 }],
      emotional('We are here.', englishReference, '惊讶'),
      chineseTts,
      emotional('进来吧。', newRenderReference, '高兴'),
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('rejects an invalid reference without sending it back to Ming', async () => {
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ wav_path: 'relative.wav' }))
  await expect(engine.synthesize('我们到了。', { emotion: '高兴' })).rejects.toThrow('本地 WAV 路径')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test.each([undefined, '高兴'])('cancelling synthesis (%p) aborts the active request', async (emotion) => {
  const controller = new AbortController()
  const reason = new Error('render cancelled')
  const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    const signal = init?.signal
    if (!signal) throw new Error('Missing Ming request signal')
    await once(signal, 'abort')
    throw signal.reason
  })
  const pending = engine.synthesize('我们到了。', { emotion, signal: controller.signal })
  controller.abort(reason)
  await expect(pending).rejects.toBe(reason)
  expect(fetcher).toHaveBeenCalledTimes(1)
})
