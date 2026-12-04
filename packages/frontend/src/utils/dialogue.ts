import type { DialogueSegment } from '@/api/tts'

export interface DialogueRole {
  id: number
  name: string
  voice: string
  rate: number | ''
  pitch: number | ''
  volume: number | ''
}

export interface DialogueLine {
  id: number
  roleId: number
  text: string
  pauseSeconds: number | ''
}

const signed = (value: number | '', unit: string) =>
  value === '' ? `+0${unit}` : `${value < 0 ? '' : '+'}${value}${unit}`

export function buildDialogueSegments(roles: DialogueRole[], lines: DialogueLine[]): DialogueSegment[] {
  const roleById = new Map(roles.map((role) => [role.id, role]))
  return lines.map((line, index) => {
    const role = roleById.get(line.roleId)
    const number = index + 1
    if (!role?.voice) throw new Error(`请为第 ${number} 句的角色选择音色。`)
    const text = line.text.trim()
    if (!text) throw new Error(`请填写第 ${number} 句台词。`)
    const pause = line.pauseSeconds === '' ? 0 : line.pauseSeconds
    if (!Number.isFinite(pause) || pause < 0 || pause > 30) {
      throw new Error(`第 ${number} 句的停顿须在 0–30 秒之间。`)
    }
    const pauseMs = Math.round(pause * 1000)
    return {
      text: pauseMs ? `${text}[pause:${pauseMs}ms]` : text,
      voice: role.voice,
      rate: signed(role.rate, '%'),
      pitch: signed(role.pitch, 'Hz'),
      volume: signed(role.volume, '%'),
    }
  })
}
