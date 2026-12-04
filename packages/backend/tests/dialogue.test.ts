import type { Request, Response } from 'express'
import { dialogueScriptSchema, scriptToSegments } from '../src/schema/dialogue'
import { validateJson } from '../src/schema/generate'
import { planJsonItems } from '../src/services/tts.stream.service'
import { mergeSegmentSubtitles } from '../src/utils/subtitle'

const roles = [
  { id: 'guest', name: '来客', engine: 'ming', voice: '灵小柔' },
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
  expect(cast[1]).toMatchObject({ engine: 'ming', voice: '灵小柔', emotion: '高兴' })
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
])('rejects %s before starting synthesis', (_, body, path) => {
  const { res, next } = validate(body)
  expect(res.status).toHaveBeenCalledWith(400)
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ errors: expect.arrayContaining([expect.objectContaining({ path })]) }))
  expect(next).not.toHaveBeenCalled()
})
