import { describe, expect, it } from 'vitest'
import { buildDialogueSegments } from '@/utils/dialogue'

const a = { id: 1, name: '旁白', voice: 'zh-CN-XiaoxiaoNeural', rate: 10, pitch: -5, volume: 0 }
const b = { id: 2, name: '来客', voice: 'zh-CN-YunxiNeural', rate: 0, pitch: 0, volume: -10 }

describe('dialogue synthesis', () => {
  it('keeps the edited order, reuses character settings and puts pauses after their line', () => {
    const segments = buildDialogueSegments([a, b], [
      { id: 4, roleId: 2, text: ' 等一下。 ', pauseSeconds: 1.234 },
      { id: 3, roleId: 1, text: '我来了。(((停顿2秒)))别急。', pauseSeconds: 0 },
      { id: 5, roleId: 2, text: '走吧。', pauseSeconds: 30 },
    ])
    expect(segments).toEqual([
      { text: '等一下。[pause:1234ms]', voice: b.voice, rate: '+0%', pitch: '+0Hz', volume: '-10%' },
      { text: '我来了。(((停顿2秒)))别急。', voice: a.voice, rate: '+10%', pitch: '-5Hz', volume: '+0%' },
      { text: '走吧。[pause:30000ms]', voice: b.voice, rate: '+0%', pitch: '+0Hz', volume: '-10%' },
    ])
  })

  const line = { id: 3, roleId: 1, text: '我来了。', pauseSeconds: 0 }
  it('rejects missing voices and blank dialogue instead of silently dropping a line', () => {
    expect(() => buildDialogueSegments([{ ...a, voice: '' }], [line])).toThrow('第 1 句的角色')
    expect(() => buildDialogueSegments([a], [line, { ...line, id: 4, text: '  ' }])).toThrow('第 2 句台词')
  })

  it('treats cleared optional controls as neutral', () => {
    const [segment] = buildDialogueSegments([{ ...a, rate: '', pitch: '', volume: '' }], [
      { ...line, pauseSeconds: '' },
    ])
    expect(segment).toEqual({ text: '我来了。', voice: a.voice, rate: '+0%', pitch: '+0Hz', volume: '+0%' })
  })

  it('routes a Ming role locally without changing other roles or dropping pauses', () => {
    const segments = buildDialogueSegments([{ ...a, voice: 'ming:灵小柔' }, b], [
      { ...line, pauseSeconds: 0.5 },
      { ...line, id: 4, roleId: 2, text: '等一下。' },
    ])
    expect(segments).toEqual([
      { text: '我来了。[pause:500ms]', engine: 'ming', voice: '灵小柔', rate: '+0%', pitch: '+0Hz', volume: '+0%' },
      { text: '等一下。', voice: b.voice, rate: '+0%', pitch: '+0Hz', volume: '-10%' },
    ])
  })

  it.each([-1, 30.001, NaN])('rejects a pause of %s seconds', (pauseSeconds) => {
    expect(() => buildDialogueSegments([a], [{ ...line, pauseSeconds }])).toThrow('0–30 秒')
  })
})
