import path from 'path'
import { randomUUID } from 'node:crypto'
import { Request, Response, NextFunction } from 'express'
import { logger } from '../utils/logger'
import taskManager from '../utils/taskManager'
import type { DialogueEngine } from '../schema/dialogue'
import type { EdgeSchema, JsonSchema } from '../schema/generate'
import { generateTTSStream, generateTTSStreamJson } from '../services/tts.stream.service'
import { generateId, streamWithLimit } from '../utils'
import { preprocessTextForTts } from '../services/textNormalize'
import type { DialogueOutcome } from '../storage/dialogueTasks'
function formatBody<Engine extends DialogueEngine>(body: Omit<EdgeSchema, 'engine'> & { engine?: Engine; openaiBaseUrl?: string; openaiKey?: string; openaiModel?: string }) {
  const { text, pitch, voice, volume, rate, engine, useLLM } = body
  const positivePercent = (value: string | undefined) => {
    if (value === '0%' || value === '0' || value === undefined || value === '') return '+0%'
    return value
  }
  const positiveHz = (value: string | undefined) => {
    if (value === '0Hz' || value === '0' || value === undefined || value === '') return '+0Hz'
    return value
  }
  return {
    text: text.trim(),
    pitch: positiveHz(pitch),
    voice: (voice || '').trim(),
    engine,
    rate: positivePercent(rate),
    volume: positivePercent(volume),
    useLLM,
    // per-request LLM endpoint (validated + SSRF-checked in schema middleware)
    llm: useLLM
      ? { baseURL: body.openaiBaseUrl, apiKey: body.openaiKey, model: body.openaiModel }
      : undefined,
  }
}
/**
 * @description 流式返回音频, 支持长文本
 * @param req
 * @param res
 * @param next
 * @returns ReadableStream
 */
export async function createTaskStream(req: Request, res: Response, next: NextFunction) {
  try {
    if (req.query?.mock) {
      logger.info('Mocking audio stream...')
      streamWithLimit(res, path.join(__dirname, '../../mock/flying.mp3'), 1280) // Mock stream with limit
      return
    }
    logger.debug('Generating audio with body:', { ...req.body, openaiKey: req.body?.openaiKey ? '***' : undefined })
    const formattedBody = formatBody<NonNullable<EdgeSchema['engine']>>(req.body)
    // never put the API key into task fields (tasks are readable via GET /task/:id)
    const { llm: _llm, ...taskFields } = formattedBody
    const task = taskManager.createTask(taskFields)
    task.context = { req, res, body: req.body }
    logger.info(`Generated stream task ID: ${task.id}`)
    generateTTSStream(formattedBody, task)
  } catch (error) {
    console.log(`createTaskStream error:`, error)
    next(error)
  }
}
export async function generateJson(
  req: Request, res: Response, next: NextFunction, onOutcome?: (outcome: DialogueOutcome) => void
) {
  try {
    const { data }: JsonSchema = req.body
    logger.debug('generateJson with body:', data)
    const formatedBody = data.map(({ emotion, pauseBeforeMs, pauseAfterMs, ...item }) => ({
      ...formatBody({ ...item, voice: item.voice ?? '', useLLM: false }),
      emotion,
      pauseBeforeMs,
      pauseAfterMs,
    }))
    const text = data.map((item) => item.text).join('')
    const taskParams = { text, segments: data }
    const task = taskManager.createTask(taskParams)

    const spoken = preprocessTextForTts(text)
    const segment: Segment = { id: generateId(`dialogue-${randomUUID()}`, spoken), text: spoken }
    task.context = { req, res, segment, body: req.body }
    logger.info(`Generated stream task ID: ${task.id}`)
    const outcome = await generateTTSStreamJson(formatedBody, task, !!onOutcome)
    onOutcome?.(outcome)
    if (onOutcome && !res.writableEnded && !res.destroyed) {
      if (outcome.status === 'failed') res.destroy(new Error(outcome.message))
      else res.end()
    }
  } catch (error) {
    onOutcome?.({ status: 'failed', message: (error as Error).message })
    next(error)
  }
}
