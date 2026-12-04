import { MING_MIN_RATE, type DialogueEngine, type DialogueScript } from '@/api/tts'

export interface DialogueRole {
  id: string | number
  name: string
  voice: string
  engine?: DialogueEngine
  rate?: number | ''
  pitch?: number | ''
  volume?: number | ''
}

export interface DialogueLine {
  id: number
  roleId: DialogueRole['id']
  text: string
  // Older drafts store the after-line pause under this name.
  pauseSeconds?: number | ''
  pauseBeforeSeconds?: number | ''
  emotion?: string
}

const MING_VOICE_PREFIX = 'ming:'

export function dialogueRoleEngine(role: DialogueRole) {
  // Numeric IDs identify drafts saved before the engine was stored separately.
  return role.engine ?? (typeof role.id === 'number' && role.voice.startsWith(MING_VOICE_PREFIX) ? 'ming' : undefined)
}

export function dialogueRoleVoice(role: DialogueRole) {
  return !role.engine && dialogueRoleEngine(role) === 'ming'
    ? role.voice.slice(MING_VOICE_PREFIX.length)
    : role.voice
}

export function dialogueRoleRateMin(role: DialogueRole) {
  return dialogueRoleEngine(role) === 'ming' ? MING_MIN_RATE : -99
}

export function dialogueLineEmotion(engine: DialogueEngine | undefined, emotion: string | undefined, options?: string[]) {
  const neutral = engine === 'azure' && emotion === '中性' ? emotion : undefined
  const problem = emotion && !neutral && !options?.includes(emotion)
    ? `当前音色无法使用情绪「${emotion}」，设置已保留。请重置情绪或选择支持该情绪的音色。`
    : undefined
  if (options?.length || problem) return { options, neutral, problem }
}

function pauseMs(seconds: number | '' | undefined, label: string) {
  if (seconds === undefined || seconds === '') return undefined
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 30) {
    throw new Error(`${label}停顿须在 0–30 秒之间。`)
  }
  return Math.round(seconds * 1000)
}

function prosody(value: number | '' | undefined, role: string, field: string, min = -99) {
  if (value === undefined || value === '') return undefined
  if (!Number.isInteger(value) || value < min || value > 99) {
    throw new Error(`角色「${role}」的${field}须为 ${min} 至 99 之间的整数。`)
  }
  return value
}

export function buildDialogueDraft(roles: DialogueRole[], lines: DialogueLine[]): DialogueScript {
  return {
    version: 1,
    roles: roles.map((role) => ({
      id: String(role.id), name: role.name, voice: dialogueRoleVoice(role), engine: dialogueRoleEngine(role),
      rate: role.rate === '' ? undefined : role.rate,
      pitch: role.pitch === '' ? undefined : role.pitch,
      volume: role.volume === '' ? undefined : role.volume,
    })),
    lines: lines.map((line) => ({
      roleId: String(line.roleId), text: line.text, emotion: line.emotion || undefined,
      pauseBeforeMs: line.pauseBeforeSeconds === '' || line.pauseBeforeSeconds === undefined
        ? undefined : Math.round(line.pauseBeforeSeconds * 1000),
      pauseAfterMs: line.pauseSeconds === '' || line.pauseSeconds === undefined
        ? undefined : Math.round(line.pauseSeconds * 1000),
    })),
  }
}

export function buildDialogueScript(roles: DialogueRole[], lines: DialogueLine[]): DialogueScript {
  const roleById = new Map(roles.map((role) => [role.id, role]))
  const scriptLines = lines.map((line, index) => {
    const role = roleById.get(line.roleId)
    const label = `第 ${index + 1} 句`
    if (!role || !dialogueRoleVoice(role).trim()) throw new Error(`请为${label}的角色选择音色。`)
    if (!line.text.trim()) throw new Error(`请填写${label}台词。`)
    const engine = dialogueRoleEngine(role)
    if (line.emotion && engine !== 'ming' && engine !== 'azure') {
      throw new Error(`${label}的角色不支持情绪，请重置情绪或改用支持情绪的音色。`)
    }
    return {
      roleId: String(line.roleId),
      text: line.text,
      emotion: line.emotion || undefined,
      pauseBeforeMs: pauseMs(line.pauseBeforeSeconds, `${label}的句前`),
      pauseAfterMs: pauseMs(line.pauseSeconds, `${label}的句后`),
    }
  })

  return {
    version: 1,
    roles: roles.map((role, index) => {
      const name = role.name.trim() || `角色 ${index + 1}`
      const voice = dialogueRoleVoice(role)
      if (!voice.trim()) throw new Error(`请为角色「${name}」选择音色，或删除未使用的角色。`)
      return {
        id: String(role.id), name, voice, engine: dialogueRoleEngine(role),
        rate: prosody(role.rate, name, '语速', dialogueRoleRateMin(role)),
        pitch: prosody(role.pitch, name, '音调'),
        volume: prosody(role.volume, name, '音量'),
      }
    }),
    lines: scriptLines,
  }
}

export function scriptToDialogueDraft(script: DialogueScript): { roles: DialogueRole[]; lines: DialogueLine[] } {
  return {
    roles: script.roles.map((role) => ({ ...role })),
    lines: script.lines.map(({ roleId, text, emotion, pauseBeforeMs, pauseAfterMs }, index) => ({
      id: index + 1,
      roleId,
      text,
      emotion,
      pauseBeforeSeconds: pauseBeforeMs === undefined ? undefined : pauseBeforeMs / 1000,
      pauseSeconds: pauseAfterMs === undefined ? undefined : pauseAfterMs / 1000,
    })),
  }
}
