import type { Response } from 'express'
import type { DialogueEngine, DialogueScript } from '../schema/dialogue'
import { azureTtsEngine } from '../tts/engines/azureTts'

interface CheckedLine {
  engine?: DialogueEngine
  voice?: string
  emotion?: string
}

export function verifyAzureSegments(lines: CheckedLine[], collection: 'lines' | 'data', res: Response, onValid: () => void) {
  if (!lines.some(({ engine }) => engine === 'azure')) {
    onValid()
    return
  }
  void azureTtsEngine.getVoices().then((voices) => {
    if (res.destroyed) return
    const byId = new Map(voices.map((voice) => [voice.id, voice]))
    const errors = []
    for (const [index, line] of lines.entries()) {
      if (line.engine !== 'azure') continue
      const voice = line.voice && byId.get(line.voice)
      if (!voice) {
        errors.push({ path: [collection, index, 'voice'], message: `第 ${index + 1} 句的 Azure 音色不可用。` })
      } else if (line.emotion && line.emotion !== '中性' && !voice.emotions.includes(line.emotion)) {
        errors.push({ path: [collection, index, 'emotion'], message: `第 ${index + 1} 句的 Azure 音色 ${voice.id} 不支持「${line.emotion}」。` })
      }
    }
    if (errors.length) res.status(400).json({ code: 400, success: false, errors })
    else onValid()
  }, (error: Error) => {
    if (!res.destroyed) res.status(503).json({ code: 503, success: false, message: error.message })
  })
}

export function verifyAzureScript(script: DialogueScript, res: Response, onValid: () => void) {
  if (!script.roles.some(({ engine }) => engine === 'azure')) {
    onValid()
    return
  }
  const roles = new Map(script.roles.map((role) => [role.id, role]))
  verifyAzureSegments(script.lines.map(({ roleId, emotion }) => {
    const role = roles.get(roleId)!
    return { engine: role.engine, voice: role.voice, emotion }
  }), 'lines', res, onValid)
}
