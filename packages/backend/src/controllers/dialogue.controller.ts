import type { Request, Response } from 'express'
import { ZodError } from 'zod'
import { dialogueDraftSchema, dialogueScriptSchema } from '../schema/dialogue'
import { verifyAzureScript } from '../services/azure-dialogue.service'
import { dialogueAIAvailable, dialogueSourceSchema, planDialogue } from '../services/dialogue.service'
import { LlmRequestError } from '../utils/openai'

export function validateScript(req: Request, res: Response) {
  const draft = req.query.mode === 'draft'
  const schema = draft ? dialogueDraftSchema : dialogueScriptSchema
  const script = schema.safeParse(req.body)
  if (!script.success) {
    res.status(400).json({ code: 400, success: false, errors: script.error.issues })
    return
  }
  const respond = () => res.json({ code: 200, success: true, data: script.data })
  if (draft) respond()
  else verifyAzureScript(script.data, res, respond)
}

export async function planScript(req: Request, res: Response) {
  const input = dialogueSourceSchema.safeParse(req.body)
  if (!input.success) {
    res.status(400).json({ code: 400, success: false, errors: input.error.issues })
    return
  }
  if (!dialogueAIAvailable()) {
    res.status(503).json({ code: 503, success: false, message: '服务器尚未配置 AI 台本编排。' })
    return
  }
  try {
    const script = await planDialogue(input.data.text)
    res.json({ code: 200, success: true, data: script })
  } catch (err) {
    const message = err instanceof LlmRequestError ? err.publicMessage
      : err instanceof ZodError || err instanceof SyntaxError ? 'AI 返回的台本格式无效，请重试。'
      : 'AI 没有生成可用的台本，请重试或手动编排。'
    res.status(502).json({ code: 502, success: false, message })
  }
}
