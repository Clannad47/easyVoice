import { createPinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import type { DialogueScript } from '@/api/tts'
import { useDialogueStore } from '@/stores/dialogue'
import { buildDialogueScript } from '@/utils/dialogue'

const a = { id: 1, name: '旁白', voice: 'zh-CN-XiaoxiaoNeural', rate: 10, pitch: -5, volume: 0 }
const b = { id: 2, name: '来客', voice: 'ming:灵小柔', rate: 0, pitch: 0, volume: 0 }
const line = { id: 3, roleId: 1, text: '我来了。', pauseSeconds: 0 }
const asJson = (value: DialogueScript) => JSON.parse(JSON.stringify(value))

describe('dialogue scripts', () => {
  it('generates a v1 script from an existing draft without losing spoken order, pauses, or inline markers', () => {
    expect(asJson(buildDialogueScript([a, b], [
      { id: 4, roleId: 2, text: '等一下。', pauseBeforeSeconds: 0.002, pauseSeconds: 1.234, emotion: '惊讶' },
      { ...line, text: '我来了。(((停顿2秒)))别急。' },
      { id: 5, roleId: 2, text: '走吧。', pauseSeconds: 30 },
    ]))).toEqual({
      version: 1,
      roles: [
        { ...a, id: '1' },
        { ...b, id: '2', engine: 'ming', voice: '灵小柔' },
      ],
      lines: [
        { roleId: '2', text: '等一下。', emotion: '惊讶', pauseBeforeMs: 2, pauseAfterMs: 1234 },
        { roleId: '1', text: '我来了。(((停顿2秒)))别急。', pauseAfterMs: 0 },
        { roleId: '2', text: '走吧。', pauseAfterMs: 30000 },
      ],
    })
  })

  it('replaces the draft and exports the same optional values, IDs, and text', () => {
    const script: DialogueScript = {
      version: 1,
      roles: [
        { id: 'actor:1', name: '演员', voice: '灵小柔', engine: 'ming', volume: 0, rate: -99 },
        { id: '3', name: '来客', voice: 'zh-CN-YunxiNeural', engine: 'edge', pitch: 99 },
        { id: 'guest', name: '旁白', voice: a.voice },
      ],
      lines: [
        { roleId: 'actor:1', text: '你好！\n请进。', emotion: '中性', pauseBeforeMs: 1001, pauseAfterMs: 1 },
        { roleId: '3', text: '好的。', pauseBeforeMs: 0 },
      ],
    }
    const store = useDialogueStore(createPinia())
    store.replaceDraft(script)
    expect(asJson(buildDialogueScript(store.roles, store.lines))).toEqual(script)

    // An imported role ID can coincide with the next locally allocated ID.
    store.addRole()
    const role = store.roles[store.roles.length - 1]
    role.name = '新演员'
    role.voice = a.voice
    store.addLine()
    const newLine = store.lines[store.lines.length - 1]
    newLine.text = '下一句。'
    newLine.roleId = role.id
    const next = buildDialogueScript(store.roles, store.lines)
    expect(next.roles.filter(({ id }) => id === '3')).toEqual([script.roles[1]])
    expect(next.lines[2].roleId).toBe(next.roles[3].id)
  })

  it('rejects missing voices and blank dialogue instead of silently dropping a line', () => {
    expect(() => buildDialogueScript([{ ...a, voice: '' }], [line])).toThrow('第 1 句的角色')
    expect(() => buildDialogueScript([a], [line, { ...line, id: 4, text: '  ' }])).toThrow('第 2 句台词')
  })

  it('omits cleared optional controls while retaining explicit zero', () => {
    const script = asJson(buildDialogueScript([{ ...a, rate: '', pitch: '', volume: 0 }], [
      { ...line, pauseSeconds: '', pauseBeforeSeconds: 0, emotion: '' },
    ]))
    expect(script.roles).toEqual([{ id: '1', voice: a.voice, name: a.name, volume: 0 }])
    expect(script.lines).toEqual([{ roleId: '1', text: line.text, pauseBeforeMs: 0 }])
  })

  it('does not submit stale emotion after a line is reassigned to an Edge role', () => {
    const delivery = { ...line, roleId: 2, emotion: '高兴' }
    expect(buildDialogueScript([a, b], [delivery]).lines[0].emotion).toBe('高兴')
    const reassigned = { ...delivery, roleId: 1 }
    expect(() => buildDialogueScript([a, b], [reassigned])).toThrow('第 1 句的角色不支持情绪')
    expect(asJson(buildDialogueScript([a, b], [{ ...reassigned, emotion: undefined }])).lines[0]).not.toHaveProperty('emotion')
  })

  it.each([-1, 30.001, NaN])('rejects a gap of %s seconds', (seconds) => {
    expect(() => buildDialogueScript([a], [{ ...line, pauseBeforeSeconds: seconds }])).toThrow('句前停顿须在 0–30 秒')
    expect(() => buildDialogueScript([a], [{ ...line, pauseSeconds: seconds }])).toThrow('句后停顿须在 0–30 秒')
  })
})
