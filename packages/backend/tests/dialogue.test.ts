import type { Request, Response } from 'express'
import { dialogueScriptSchema, scriptToSegments } from '../src/schema/dialogue'
import { validateScript } from '../src/controllers/dialogue.controller'
import { azureTtsEngine } from '../src/tts/engines/azureTts'
import { validateJson } from '../src/schema/generate'
import { planJsonItems } from '../src/services/tts.stream.service'
import { mergeSegmentSubtitles } from '../src/utils/subtitle'

const roles = [
  { id: 'guest', name: '来客', engine: 'ming', voice: '灵小柔', rate: 35, pitch: -20, volume: -10 },
  { id: 'host', name: '主人', voice: 'zh-CN-YunxiNeural', rate: -10 },
]
const lines = [
  { roleId: 'guest', text: '你好[pause:480ms]再见', emotion: '高兴', pauseBeforeMs: 240, pauseAfterMs: 120 },
  { roleId: 'host', text: '欢迎回来。', pauseBeforeMs: 360 },
]
const version = 1

function validate(body: unknown) {
  const req = { body } as Request
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() }
  const next = jest.fn()
  validateJson(req, res as unknown as Response, next)
  return { req, res, next }
}

test('a dialogue script keeps the cast, emotion and additive pauses on the audio timeline', () => {
  const script = dialogueScriptSchema.parse({ version, roles, lines })
  const cast = planJsonItems(scriptToSegments(script).map((line) => ({ ...line, useLLM: false })))
  expect(cast.map(({ text, silenceMs }) => silenceMs ?? text)).toEqual([
    240, '你好', 480, '再见', 120, 360, '欢迎回来。',
  ])
  expect(cast[1]).toMatchObject({ engine: 'ming', voice: '灵小柔', emotion: '高兴', rate: '+35%', pitch: '-20Hz', volume: '-10%' })
  expect(cast[3]).toMatchObject({ engine: 'ming', voice: '灵小柔', emotion: '高兴' })
  expect(cast[6]).toMatchObject({ voice: 'zh-CN-YunxiNeural', rate: '-10%' })
  const subtitles = mergeSegmentSubtitles(cast.map(({ text, silenceMs }) => silenceMs
    ? { cues: [], durationMs: silenceMs }
    : { cues: [{ part: text, start: 0, end: 100 }], durationMs: 100 }))
  expect(subtitles.cues.map(({ part, start }) => [part, start])).toEqual([
    ['你好', 240], ['再见', 820], ['欢迎回来。', 1400],
  ])
})

test('legacy API keeps its format and accepts structured pauses', () => {
  const { req, next } = validate({ data: [{ text: '回来了。', voice: '灵小柔', engine: 'ming', emotion: '惊讶', pauseAfterMs: 30000 }] })
  expect(next).toHaveBeenCalledTimes(1)
  expect(req.body.data[0]).toMatchObject({ emotion: '惊讶', pauseAfterMs: 30000, voice: '灵小柔' })
})

test.each([
  ['unknown role', { version, roles, lines: [{ ...lines[0], roleId: 'nobody' }] }, ['lines', 0, 'roleId']],
  ['duplicate role', { version, roles: [roles[0], roles[0]], lines }, ['roles', 1, 'id']],
  ['emotion on Edge', { version, roles, lines: [{ ...lines[1], emotion: '悲伤' }] }, ['lines', 0, 'emotion']],
  ['pause too long', { version, roles, lines: [{ ...lines[0], pauseAfterMs: 30001 }] }, ['lines', 0, 'pauseAfterMs']],
  ['fractional pause', { version, roles, lines: [{ ...lines[0], pauseBeforeMs: 12.5 }] }, ['lines', 0, 'pauseBeforeMs']],
  ['only silence', { version, roles, lines: [{ ...lines[0], text: '[pause:480ms]' }] }, ['lines', 0, 'text']],
  ['emotion on legacy Edge', { data: [{ text: '好极了。', voice: 'zh-CN-YunxiNeural', emotion: '高兴' }] }, ['data', 0, 'emotion']],
  ['Ming rate too slow', { version, roles: [{ ...roles[0], rate: -76 }], lines: [lines[0]] }, ['roles', 0, 'rate']],
  ['invalid legacy Ming pitch', { data: [{ text: '好极了。', engine: 'ming', pitch: '+20%' }] }, ['data', 0, 'pitch']],
  ['invalid legacy Azure volume', { data: [{ text: '好极了。', engine: 'azure', voice: 'zh-CN-XiaoxiaoNeural', volume: '-100%' }] }, ['data', 0, 'volume']],
])('rejects %s before starting synthesis', (_, body, path) => {
  const { res, next } = validate(body)
  expect(res.status).toHaveBeenCalledWith(400)
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ errors: expect.arrayContaining([expect.objectContaining({ path })]) }))
  expect(next).not.toHaveBeenCalled()
})

describe('Azure capability validation', () => {
  const voice = 'zh-CN-XiaoxiaoNeural'
  const azureScript = (emotion: string) => ({ version,
    roles: [{ id: 'guest', name: '来客', engine: 'azure', voice }],
    lines: [{ roleId: 'guest', text: '你真的来了。', emotion, pauseBeforeMs: 240 }],
  })
  afterEach(() => jest.restoreAllMocks())

  test('rejects unsupported voice emotion before starting a structured render', async () => {
    jest.spyOn(azureTtsEngine, 'getVoices').mockResolvedValue([{ id: voice, name: '晓晓', language: 'zh-CN', emotions: ['高兴'] }])
    const { res, next } = validate(azureScript('悲伤'))
    await Promise.resolve()
    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ errors: [expect.objectContaining({ path: ['lines', 0, 'emotion'] })] }))
    expect(next).not.toHaveBeenCalled()
  })

  test('preserves Azure style through the plan and accepts neutral on a voice without styles', async () => {
    const catalog = jest.spyOn(azureTtsEngine, 'getVoices')
    catalog.mockResolvedValueOnce([{ id: voice, name: '晓晓', language: 'zh-CN', emotions: ['高兴'] }])
    catalog.mockResolvedValueOnce([{ id: voice, name: '晓晓', language: 'zh-CN', emotions: [] }])
    const styled = validate(azureScript('高兴'))
    const neutral = validate(azureScript('中性'))
    await Promise.resolve()
    expect(styled.next).toHaveBeenCalledTimes(1)
    expect(neutral.next).toHaveBeenCalledTimes(1)
    const [pause, spoken] = planJsonItems(styled.req.body.data.map((item: object) => ({ ...item, useLLM: false })))
    expect(pause.silenceMs).toBe(240)
    expect(spoken).toMatchObject({ engine: 'azure', voice, emotion: '高兴' })
  })

  test('retains unavailable Azure roles in drafts but reports service unavailability when validating for synthesis', async () => {
    const catalog = jest.spyOn(azureTtsEngine, 'getVoices').mockRejectedValue(new Error('Azure Speech is unavailable'))
    const script = azureScript('高兴')
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() }
    validateScript({ query: { mode: 'draft' }, body: script } as unknown as Request, res as unknown as Response)
    expect(res.json).toHaveBeenCalledWith({ code: 200, success: true, data: script })
    expect(catalog).not.toHaveBeenCalled()
    const render = validate(script)
    await Promise.resolve()
    expect(render.res.status).toHaveBeenCalledWith(503)
    expect(render.next).not.toHaveBeenCalled()
  })
})
