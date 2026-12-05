import { createPinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import type { DialogueScript } from '@/api/tts'
import { useDialogueStore } from '@/stores/dialogue'
import { buildDialogueDraft, buildDialogueScript, dialogueLineEmotion } from '@/utils/dialogue'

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
        { id: 'actor:1', name: '演员', voice: '灵小柔', engine: 'ming', volume: 0, rate: -75 },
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

  it('keeps an imported Azure voice separate from Edge and preserves unavailable styles in the draft', () => {
    const script: DialogueScript = {
      version: 1,
      roles: [
        { id: 'azure-role', name: '演员', voice: a.voice, engine: 'azure', rate: -99, pitch: 22, volume: -12 },
        { id: 'edge-role', name: '旁白', voice: a.voice, engine: 'edge' },
      ],
      lines: [
        { roleId: 'azure-role', text: '欢迎！', emotion: '高兴', pauseBeforeMs: 23 },
        { roleId: 'edge-role', text: '你好。', emotion: '惊讶' },
      ],
    }
    const store = useDialogueStore(createPinia())
    store.replaceDraft(script)
    expect(asJson(buildDialogueDraft(store.roles, store.lines))).toEqual(script)
    expect(dialogueLineEmotion('azure', store.lines[0].emotion, ['悲伤'])?.problem).toContain('高兴')
    expect(dialogueLineEmotion('azure', store.lines[0].emotion, ['高兴'])?.problem).toBeUndefined()
    expect(dialogueLineEmotion('azure', store.lines[0].emotion)?.problem).toContain('高兴')
    expect(dialogueLineEmotion('azure', '中性')).toBeUndefined()
    expect(dialogueLineEmotion('azure', undefined)).toBeUndefined()
    expect(() => buildDialogueScript(store.roles, store.lines)).toThrow('第 2 句的角色不支持情绪')
    store.lines[1].emotion = undefined
    const ready = asJson(buildDialogueScript(store.roles, store.lines))
    expect(ready.roles).toEqual(script.roles)
    expect(ready.lines).toEqual([script.lines[0], { roleId: 'edge-role', text: '你好。' }])
  })

  it('preserves a legacy Ming rate in the draft but rejects synthesis until it is corrected', () => {
    const roles = [{ ...b, rate: -76, pitch: -99, volume: 99 }]
    const lines = [{ ...line, roleId: b.id, emotion: '悲伤' }]
    expect(buildDialogueDraft(roles, lines).roles[0].rate).toBe(-76)
    expect(() => buildDialogueScript(roles, lines)).toThrow('语速须为 -75 至 99')
    roles[0].rate = -75
    const script = buildDialogueScript(roles, lines)
    expect(script.roles[0]).toMatchObject({ engine: 'ming', rate: -75, pitch: -99, volume: 99 })
    expect(script.lines[0].emotion).toBe('悲伤')
  })

  it.each([-1, 30.001, NaN])('rejects a gap of %s seconds', (seconds) => {
    expect(() => buildDialogueScript([a], [{ ...line, pauseBeforeSeconds: seconds }])).toThrow('句前停顿须在 0–30 秒')
    expect(() => buildDialogueScript([a], [{ ...line, pauseSeconds: seconds }])).toThrow('句后停顿须在 0–30 秒')
  })

  it('initializes default roles with edge engine and supports insertLineAfter / duplicateLine', () => {
    const store = useDialogueStore(createPinia())
    expect(store.roles.map((r) => r.engine)).toEqual(['edge', 'edge'])

    store.lines[0].text = '第一句'
    store.lines[0].pauseSeconds = 1.5
    const dup = store.duplicateLine(0)
    expect(dup).toBeDefined()
    expect(store.lines).toHaveLength(3)
    expect(store.lines[1].text).toBe('第一句')
    expect(store.lines[1].pauseSeconds).toBe(1.5)
    expect(store.lines[1].id).not.toBe(store.lines[0].id)

    const inserted = store.insertLineAfter(0, '2')
    expect(store.lines).toHaveLength(4)
    expect(store.lines[1].id).toBe(inserted.id)
    expect(store.lines[1].roleId).toBe('2')
    expect(store.lines[1].text).toBe('')
  })
})
