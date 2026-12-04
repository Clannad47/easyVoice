import path from 'path'
import { PassThrough } from 'node:stream'
import { finished } from 'node:stream/promises'
import { createWriteStream } from 'node:fs'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import type { Response } from 'express'
import type { DataItem } from '../schema/generate'
import type { DialogueOutcome } from '../storage/dialogueTasks'
import { AUDIO_DIR, SEGMENT_MAX_RETRIES, SEGMENT_RETRY_BASE_DELAY_MS } from '../config'
import { logger } from '../utils/logger'
import { getPrompt } from '../llm/prompt/generateSegment'
import { ensureDir, generateId, getLangConfig, safeRunWithRetry, streamToResponse } from '../utils'
import fs from 'fs/promises'
import { planSpeech, preprocessTextForTts, SpeechUnit } from './textNormalize'
import { generateSingleVoiceBuffer, generateSingleVoiceStream } from './edge-tts.service'
import { synthesizeMingSegment } from './ming-tts.service'
import { azureTtsEngine } from '../tts/engines/azureTts'
import { mingTtsEngine } from '../tts/engines/mingTts'
import { silentMp3 } from '../utils/mp3'
import { toSegmentDoc } from '../utils/subtitle'
import audioCacheInstance from './audioCache.service'
import taskManager, { Task } from '../utils/taskManager'
import { buildSrtFromSegments, removeDirQuiet, segmentSubtitlePath } from './subtitle.service'
import {
  CastSegment,
  defaultVoiceFor,
  ErrorMessages,
  fetchLLMSegment,
  formatLlmSegments,
  isEnglishVoiceMismatch,
  LlmConfig,
  SynthesisParams,
  unitsToCast,
} from './tts.shared'

/** Set KEEP_TTS_TMP=true to keep per-segment subtitle json (debug / sync audits). */
const cleanupTmp = (dir: string) =>
  process.env.KEEP_TTS_TMP === 'true' ? Promise.resolve() : removeDirQuiet(dir)

/**
 * 流式生成文本转语音 (TTS) 的音频和字幕
 */
export async function generateTTSStream(params: SynthesisParams, task: Task) {
  const res = task.context?.res
  try {
    const { pitch, rate, volume, useLLM } = params
    const engine = params.engine === 'ming' ? mingTtsEngine.name : undefined
    const voice = params.voice || (engine ? mingTtsEngine.defaultVoice : '')
    // `text` keeps pause markers (part of the cache identity); `spoken` is it without markers
    const text = params.text
    const spoken = preprocessTextForTts(text)
    const segment: Segment = { id: generateId(engine || (useLLM ? 'aigen-' : voice), spoken), text: spoken }
    const { lang, voiceList } = engine ? { lang: '', voiceList: [] } : await getLangConfig(segment.text)
    task.context!.segment = segment
    task.context!.lang = lang
    task.context!.voiceList = voiceList

    if (!engine && !useLLM && isEnglishVoiceMismatch(lang, voice, segment.text)) {
      res?.status(400).send({ code: 400, success: false, message: ErrorMessages.ENG_MODEL_INVALID_TEXT })
      task.endTask?.(task.id)
      return
    }

    const cacheKey = taskManager.generateTaskId({ text, pitch, voice, rate, volume, engine },
      engine === 'ming' ? { prefix: 'ming-prosody-v1' } : undefined)
    const cache = !useLLM ? await audioCacheInstance.getAudio(cacheKey) : null
    if (cache) {
      logger.info(`Cache hit: ${voice} ${text.slice(0, 10)}`)
      res?.setHeader('x-generate-tts-type', 'application/json')
      res?.setHeader('Access-Control-Expose-Headers', 'x-generate-tts-type')
      res?.json({
        code: 200,
        success: true,
        data: { ...cache, file: path.parse(cache.audio).base, srt: path.parse(cache.srt).base, text: '' },
      })
      task.endTask?.(task.id)
      return
    }

    const units = planSpeech(text)
    let outcome: DialogueOutcome
    if (useLLM) {
      const fallbackVoice = voice && voice.includes('-') ? voice : defaultVoiceFor(lang, spoken)
      const state: { warning?: string } = {}
      outcome = await streamSegments(segment.id,
        castWithLLM(units, { lang, voiceList, fallbackVoice, llm: params.llm, task, state }),
        { res, warning: () => state.warning })
    } else {
      outcome = await streamSegments(segment.id, fromList(unitsToCast(units, { voice, rate, pitch, volume, engine })), { res })
    }
    if (outcome.status === 'failed') failStream(task, new Error(outcome.message))
    else task.endTask?.(task.id)
  } catch (err) {
    failStream(task, err as Error)
  }
}

type DialogueParams = Omit<SynthesisParams, 'engine'> & Pick<CastSegment, 'engine' | 'emotion'> & { pauseBeforeMs?: number; pauseAfterMs?: number }

/**
 * /generateJson: caller supplies the segment list. Each item goes through the same plan
 * as plain text (pause markers, code-like numbers) and oversized items are split, so one
 * long item can no longer exceed Edge's 10-minute-per-request limit (#62).
 */
export function planJsonItems(items: DialogueParams[]): CastSegment[] {
  return items.flatMap(({ text, voice, rate, pitch, volume, engine, emotion, pauseBeforeMs, pauseAfterMs }) => {
    const prosody = { voice, rate, pitch, volume, engine, emotion }
    const units = planSpeech(text)
    if (pauseBeforeMs) units.unshift({ type: 'break', ms: pauseBeforeMs })
    if (pauseAfterMs) units.push({ type: 'break', ms: pauseAfterMs })
    return unitsToCast(units, prosody)
  })
}

interface RenderTarget {
  res?: Response
  signal?: AbortSignal
  warning?: () => string | undefined
}

export function renderDialogueFile(data: DataItem[], signal: AbortSignal): Promise<DialogueOutcome> {
  return renderDialogue(data, { signal })
}

export function renderDialogue(data: DataItem[], target: RenderTarget): Promise<DialogueOutcome> {
  const file = generateId(`dialogue-${randomUUID()}`, preprocessTextForTts(data[0].text))
  const items = data.map((item) => ({
    ...item, text: item.text.trim(), voice: item.voice ?? '', useLLM: false,
    rate: item.rate && item.rate !== '0' ? item.rate : '+0%',
    pitch: item.pitch && item.pitch !== '0' ? item.pitch : '+0Hz',
    volume: item.volume && item.volume !== '0' ? item.volume : '+0%',
  }))
  return streamSegments(file, fromList(planJsonItems(items)), target)
}

async function* fromList(list: CastSegment[]): AsyncGenerator<CastSegment> {
  for (const s of list) yield s
}

/**
 * Cast each text chunk with the LLM lazily (so audio for chunk 1 streams while chunk 2
 * is being cast). If the LLM fails for a chunk, read that chunk with the fallback voice
 * instead of aborting the whole stream.
 */
async function* castWithLLM(
  units: SpeechUnit[],
  opts: {
    lang: string
    voiceList: VoiceConfig[]
    fallbackVoice: string
    llm?: LlmConfig
    task: Task
    state: { warning?: string }
  }
): AsyncGenerator<CastSegment> {
  const total = units.length
  for (let i = 0; i < total; i++) {
    const unit = units[i]
    if (unit.type === 'break') {
      yield { text: '', voice: opts.fallbackVoice, rate: '+0%', pitch: '+0Hz', volume: '+0%', silenceMs: unit.ms }
      continue
    }
    const chunk = unit.text
    let cast: CastSegment[] = []
    try {
      const resp = await fetchLLMSegment(getPrompt(opts.lang, opts.voiceList, chunk), opts.llm)
      cast = formatLlmSegments(resp?.segments || [], {
        voiceList: opts.voiceList,
        fallbackVoice: opts.fallbackVoice,
      })
      logger.info(
        `LLM cast chunk ${i + 1}/${total}: ${cast.length} segments ` +
          JSON.stringify(cast.map((c) => [c.character || '-', c.voice, c.rate, c.pitch, c.text.slice(0, 24)]))
      )
    } catch (err) {
      logger.warn(`LLM casting failed for chunk ${i + 1}, fallback voice: ${(err as Error).message}`)
      opts.state.warning = 'ai-fallback'
    }
    if (!cast.length) {
      cast = [{ text: chunk, voice: opts.fallbackVoice, rate: '+0%', pitch: '+0Hz', volume: '+0%' }]
    }
    for (const s of cast) yield s
    opts.task.updateProgress?.(opts.task.id, Number((((i + 1) / total) * 100).toFixed(2)))
  }
}

/** Render one segment at a time into a browser stream or a private staging file. */
async function streamSegments(file: string, source: AsyncIterable<CastSegment>, { res, signal, warning }: RenderTarget): Promise<DialogueOutcome> {
  const output = path.resolve(AUDIO_DIR, file)
  const tmpDir = res ? output + '_tmp' : path.join(AUDIO_DIR, `.render-${file}`)
  const audioPath = res ? output : path.join(tmpDir, file)
  const srtPath = audioPath.replace(/\.mp3$/, '.srt')
  const abort = new AbortController()
  const onCancel = () => abort.abort()
  const onClose = () => { if (!res?.writableFinished) onCancel() }
  res?.once('close', onClose)
  signal?.addEventListener('abort', onCancel, { once: true })
  if (res?.destroyed || signal?.aborted) onCancel()

  const stream = new PassThrough()
  let started = false
  let publishedSrt = false
  let publishedAudio = false
  let completed = false
  let localFile: ReturnType<typeof createWriteStream> | undefined
  let fileSaved: Promise<void> | undefined
  const startOutput = () => {
    if (started) return
    started = true
    if (res) {
      const notice = warning?.()
      localFile = streamToResponse(res, stream, {
        headers: {
          'content-type': 'application/octet-stream',
          'x-generate-tts-type': 'stream',
          'x-generate-tts-id': file,
          ...(notice ? { 'x-generate-tts-warning': notice } : {}),
          'Access-Control-Expose-Headers': 'x-generate-tts-type, x-generate-tts-id, x-generate-tts-warning',
        },
        fileName: file,
      })
    } else {
      localFile = createWriteStream(audioPath)
      stream.pipe(localFile)
    }
    if (localFile) fileSaved = finished(localFile).catch((err: Error) => { abort.abort(err) })
  }
  const writeOut = async (buffer: Buffer) => {
    abort.signal.throwIfAborted()
    startOutput()
    if (!stream.write(buffer)) {
      await once(stream, 'drain', { signal: abort.signal })
    }
  }

  const subtitleFiles: { json: string }[] = []
  let liveDone = false
  let mingReferences: Map<string, string> | undefined
  try {
    abort.signal.throwIfAborted()
    await ensureDir(tmpDir)
    for await (const seg of source) {
      abort.signal.throwIfAborted()
      const index = subtitleFiles.length
      const subtitlePath = segmentSubtitlePath(tmpDir, index)
      const retry = {
        retries: SEGMENT_MAX_RETRIES,
        baseDelayMs: SEGMENT_RETRY_BASE_DELAY_MS,
        onError: (err: unknown, attempt: number) =>
          logger.warn(`Segment ${index + 1} failed (attempt ${attempt}/${SEGMENT_MAX_RETRIES}): ${(err as Error).message}`),
        signal: abort.signal,
      }
      if (seg.silenceMs) {
        const { buffer, durationMs } = silentMp3(seg.silenceMs)
        await fs.writeFile(subtitlePath, JSON.stringify(toSegmentDoc([], durationMs)), { signal: abort.signal })
        await writeOut(buffer)
      } else if (seg.engine === 'ming') {
        if (seg.emotion) mingReferences ??= new Map()
        await writeOut(await synthesizeMingSegment(seg, subtitlePath, abort.signal, mingReferences))
      } else if (seg.engine === 'azure') {
        const { audio, durationMs } = await azureTtsEngine.synthesizeSegment(seg.text, { ...seg, signal: abort.signal })
        const cue = { part: seg.text, start: 0, end: durationMs, kind: 'segment' as const }
        await fs.writeFile(subtitlePath, JSON.stringify(toSegmentDoc([cue], durationMs)), { signal: abort.signal })
        await writeOut(audio)
      } else if (res && !liveDone) {
        liveDone = true
        const audio = await safeRunWithRetry(() => generateSingleVoiceStream({ ...seg, output, subtitlePath, signal: abort.signal }), retry)
        startOutput()
        audio.pipe(stream, { end: false })
        await finished(audio, { cleanup: true })
      } else {
        const audio = await safeRunWithRetry(() => generateSingleVoiceBuffer({ ...seg, output, subtitlePath, signal: abort.signal }), retry)
        await writeOut(audio)
      }
      subtitleFiles.push({ json: subtitlePath })
    }

    abort.signal.throwIfAborted()
    const { durationMs, cues } = await buildSrtFromSegments(subtitleFiles, srtPath)
    logger.info(`SRT built: ${cues} cues, ${(durationMs / 1000).toFixed(2)}s over ${subtitleFiles.length} segment(s)`)
    stream.end()
    await fileSaved
    abort.signal.throwIfAborted()
    if (!res) {
      await fs.rename(srtPath, output.replace(/\.mp3$/, '.srt'))
      publishedSrt = true
      abort.signal.throwIfAborted()
      await fs.rename(audioPath, output)
      publishedAudio = true
      await cleanupTmp(tmpDir)
      abort.signal.throwIfAborted()
    }
    completed = true
    return { status: 'completed', file }
  } catch (err) {
    if (signal?.aborted || (res?.destroyed && !res.writableFinished)) return { status: 'cancelled', message: '已取消生成。' }
    const error = err instanceof Error ? err : new Error(String(err))
    logger.error(`Dialogue render ${file} failed: ${error.message}`)
    if (res?.headersSent) res.destroy(error)
    return { status: 'failed', message: error.message }
  } finally {
    signal?.removeEventListener('abort', onCancel)
    res?.off('close', onClose)
    if (!completed) {
      stream.destroy()
      localFile?.destroy()
      await fileSaved
      if ((res && started) || publishedAudio) await fs.rm(output, { force: true })
      if ((res && started) || publishedSrt) await fs.rm(output.replace(/\.mp3$/, '.srt'), { force: true })
    }
    if (res || !completed) await cleanupTmp(tmpDir)
  }
}

function failStream(task: Task, error: Error) {
  logger.error(`Stream task ${task.id} failed: ${error.message}`)
  const res = task.context?.res
  task.endTask?.(task.id)
  if (res && !res.headersSent && !res.destroyed) {
    res.status(500).json({ code: 500, success: false, message: error.message })
  } else if (res && !res.writableEnded && !res.destroyed) {
    res.end()
  }
}
