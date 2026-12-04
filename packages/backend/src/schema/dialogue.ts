import { z } from 'zod'
import { MAX_PAUSE_SECONDS, stripPauseMarkers } from '../services/textNormalize'
import { MING_PROSODY_BOUNDS } from '../tts/mingProsody'

export const dialogueEmotions = ['高兴', '悲伤', '愤怒', '恐惧', '厌恶', '惊讶', '中性'] as const
export const dialogueEngine = z.enum(['edge', 'ming', 'azure'])
export type DialogueEngine = z.infer<typeof dialogueEngine>
const pauseMs = z.number().int().min(0).max(MAX_PAUSE_SECONDS * 1000)
export const dialoguePerformance = {
  emotion: z.enum(dialogueEmotions).optional(),
  pauseBeforeMs: pauseMs.optional(),
  pauseAfterMs: pauseMs.optional(),
}

const prosody = z.number().int().min(-99).max(99).optional()
const role = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(40),
  voice: z.string().trim().min(1),
  engine: dialogueEngine.optional(),
  rate: prosody,
  pitch: prosody,
  volume: prosody,
})
const line = z.object({
  roleId: z.string().trim().min(1),
  text: z.string().trim().min(1, '请填写台词。'),
  ...dialoguePerformance,
})

export const dialogueDraftSchema = z.object({
  version: z.literal(1),
  roles: z.array(role.extend({ name: z.string().max(40), voice: z.string() })).min(1),
  lines: z.array(line.extend({ text: z.string() })).min(1),
}).superRefine(({ roles, lines }, ctx) => {
  const ids = new Set<string>()
  roles.forEach(({ id }, index) => {
    if (ids.has(id)) ctx.addIssue({ code: 'custom', path: ['roles', index, 'id'], message: '角色 ID 重复。' })
    ids.add(id)
  })
  lines.forEach(({ roleId }, index) => {
    if (!ids.has(roleId)) ctx.addIssue({ code: 'custom', path: ['lines', index, 'roleId'], message: '台词引用了不存在的角色。' })
  })
})

export type DialogueDraft = z.infer<typeof dialogueDraftSchema>

export const dialogueScriptSchema = z.object({
  version: z.literal(1),
  roles: z.array(role).min(1),
  lines: z.array(line).min(1),
}).superRefine(({ roles, lines }, ctx) => {
  const roleById = new Map<string, z.infer<typeof role>>()
  roles.forEach((entry, i) => {
    if (roleById.has(entry.id)) {
      ctx.addIssue({ code: 'custom', path: ['roles', i, 'id'], message: `角色 ID 重复：${entry.id}` })
    }
    roleById.set(entry.id, entry)
    if (entry.engine === 'ming' && (entry.rate ?? 0) < MING_PROSODY_BOUNDS.rate.min) {
      ctx.addIssue({ code: 'custom', path: ['roles', i, 'rate'], message: 'Ming 语速最低为 -75%。' })
    }
  })
  lines.forEach((entry, i) => {
    const speaker = roleById.get(entry.roleId)
    if (!speaker) {
      ctx.addIssue({ code: 'custom', path: ['lines', i, 'roleId'], message: `第 ${i + 1} 句引用了不存在的角色。` })
    } else if (entry.emotion && (!speaker.engine || speaker.engine === 'edge')) {
      ctx.addIssue({ code: 'custom', path: ['lines', i, 'emotion'], message: `第 ${i + 1} 句：Edge 音色不支持情绪，请使用 Ming 或 Azure。` })
    }
    if (entry.text && !stripPauseMarkers(entry.text).trim()) {
      ctx.addIssue({ code: 'custom', path: ['lines', i, 'text'], message: `第 ${i + 1} 句不能只有停顿。` })
    }
  })
})

export type DialogueScript = z.infer<typeof dialogueScriptSchema>

const signed = (value: number | undefined, unit: string) => `${(value ?? 0) >= 0 ? '+' : ''}${value ?? 0}${unit}`

export function scriptToSegments(script: DialogueScript) {
  const roles = new Map(script.roles.map((role) => [role.id, role]))
  return script.lines.map(({ roleId, ...line }) => {
    const { voice, engine, rate, pitch, volume } = roles.get(roleId)!
    return { ...line, voice, engine, rate: signed(rate, '%'), pitch: signed(pitch, 'Hz'), volume: signed(volume, '%') }
  })
}
