import path from 'path'
import { Readable, PassThrough } from 'stream'
import { finished } from 'node:stream/promises'
import type { WriteStream } from 'node:fs'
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
    if (useLLM) {
      const fallbackVoice = voice && voice.includes('-') ? voice : defaultVoiceFor(lang, spoken)
      const state: { warning?: string } = {}
      await streamSegments(
        task,
        castWithLLM(units, { lang, voiceList, fallbackVoice, llm: params.llm, task, state }),
        () => state.warning
      )
    } else {
      await streamSegments(task, fromList(unitsToCast(units, { voice, rate, pitch, volume, engine })))
    }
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

export async function generateTTSStreamJson(formatedBody: DialogueParams[], task: Task, tracked = false): Promise<DialogueOutcome> {
  try {
    return await streamSegments(task, fromList(planJsonItems(formatedBody)), undefined, tracked)
  } catch (err) {
    failStream(task, err as Error)
    return { status: 'failed', message: (err as Error).message }
  }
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

/**
 * Single streaming engine for every stream path (plain / LLM / json).
 * Segments are synthesized sequentially and piped into one HTTP response + local mp3.
 * Each segment writes `<id>_tmp/seg-NNNN.json` containing word cues AND its frame-accurate
 * audio duration; the SRT is built from those in index order *before* the response ends,
 * so the client can fetch it as soon as the audio stream completes.
 */
async function streamSegments(
  task: Task,
  source: AsyncIterable<CastSegment>,
  getWarning?: () => string | undefined,
  tracked = false
): Promise<DialogueOutcome> {
  const { res, segment } = task.context as Required<NonNullable<Task['context']>>
  // Pull the first segment before sending headers so a first-chunk AI fallback can be flagged.
  const iterator = source[Symbol.asyncIterator]()
  const first = await iterator.next()
  const rest: AsyncIterable<CastSegment> = {
    [Symbol.asyncIterator]: () => {
      let pendingFirst = !first.done
      return {
        next: () => {
          if (pendingFirst) {
            pendingFirst = false
            return Promise.resolve(first)
          }
          return iterator.next()
        },
      }
    },
  }
  const warning = getWarning?.()
  const output = path.resolve(AUDIO_DIR, segment.id)
  const tmpDir = output + '_tmp'
  await ensureDir(tmpDir)
  const outputStream = new PassThrough()
  let cancelled = false
  let current: Readable | null = null
  const abort = new AbortController()
  // settles as soon as the client goes away, so no await below can outlive the request
  let onCancel: () => void = () => {}
  const cancelledP = new Promise<void>((resolve) => (onCancel = resolve))

  const onClose = () => {
    if (res.writableFinished || cancelled) return
    cancelled = true
    abort.abort()
    task.endTask?.(task.id)
    logger.info(`Streaming ${task.id} closed (client disconnect / cancel)`)
    current?.destroy()
    onCancel()
  }
  res.once('close', onClose)
  if (res.destroyed) onClose()
  let started = false
  let fileSaved: Promise<Error | undefined> | undefined
  let localFile: WriteStream | undefined
  const discardOutput = async () => {
    if (!tracked || !started) return
    localFile?.destroy()
    await fileSaved
    await Promise.all([fs.rm(output, { force: true }), fs.rm(output.replace(/\.mp3$/, '.srt'), { force: true })])
  }
  const startResponse = () => {
    if (started) return
    started = true
    localFile = streamToResponse(res, outputStream, {
      headers: {
        'content-type': 'application/octet-stream',
        'x-generate-tts-type': 'stream',
        'x-generate-tts-id': segment.id,
        ...(warning ? { 'x-generate-tts-warning': warning } : {}),
        'Access-Control-Expose-Headers': 'x-generate-tts-type, x-generate-tts-id, x-generate-tts-warning',
      },
      fileName: segment.id,
      endResponse: !tracked,
      onEnd: () => {
        task.endTask?.(task.id)
        logger.info(`Streaming ${task.id} finished`)
      },
    })
    if (localFile) {
      fileSaved = finished(localFile).then(() => undefined, (err: Error) => {
        if (!tracked) logger.error(`Audio file write failed: ${err.message}`)
        return err
      })
    }
  }

  const jsonPaths: string[] = []
  let index = 0
  let liveDone = false
  let mingReferences: Map<string, string> | undefined
  const writeOut = async (buf: Buffer) => {
    if (cancelled) return
    startResponse()
    if (!outputStream.write(buf)) {
      await Promise.race([
        new Promise<void>((resolve) => outputStream.once('drain', () => resolve())),
        cancelledP,
      ])
    }
  }
  try {
    for await (const seg of rest) {
      if (cancelled) break
      const subtitlePath = segmentSubtitlePath(tmpDir, index)
      const retryOpts = {
        retries: SEGMENT_MAX_RETRIES,
        baseDelayMs: SEGMENT_RETRY_BASE_DELAY_MS,
        onError: (err: unknown, attempt: number) =>
          logger.warn(`Segment ${index + 1} failed (attempt ${attempt}/${SEGMENT_MAX_RETRIES}): ${(err as Error).message}`),
      }
      if (seg.silenceMs) {
        // Real silence: Edge-format silent frames + an empty cue list whose duration
        // shifts every later subtitle by exactly the inserted gap.
        const { buffer, durationMs } = silentMp3(seg.silenceMs)
        await fs.writeFile(subtitlePath, JSON.stringify(toSegmentDoc([], durationMs)))
        await writeOut(buffer)
      } else if (seg.engine === 'ming') {
        if (seg.emotion) mingReferences ??= new Map()
        const audio = await synthesizeMingSegment(seg, subtitlePath, abort.signal, mingReferences)
        await writeOut(audio)
      } else if (seg.engine === 'azure') {
        const { audio, durationMs } = await azureTtsEngine.synthesizeSegment(seg.text, { ...seg, signal: abort.signal })
        const cue = { part: seg.text, start: 0, end: durationMs, kind: 'segment' as const }
        await fs.writeFile(subtitlePath, JSON.stringify(toSegmentDoc([cue], durationMs)), { signal: abort.signal })
        await writeOut(audio)
      } else if (!liveDone) {
        liveDone = true
        // First spoken segment is piped live for low time-to-first-audio. Only connection
        // failures are retryable here; once bytes are on the wire a mid-stream drop
        // fails the request (see catch below) instead of silently truncating.
        const pending = safeRunWithRetry(
          () =>
            generateSingleVoiceStream({ ...seg, output, outputType: 'stream', subtitlePath }) as Promise<Readable>,
          retryOpts
        ) as Promise<Readable>
        const audio = await Promise.race([pending, cancelledP.then(() => null)])
        if (cancelled || !audio) {
          // cancelled while Edge was still connecting: drop that segment's stream when it arrives
          pending.then((a) => a?.destroy()).catch(() => {})
          break
        }
        current = audio
        startResponse()
        await new Promise<void>((resolve, reject) => {
          audio.on('end', resolve)
          audio.on('error', (e) => (cancelled ? resolve() : reject(e)))
          audio.on('close', () => (cancelled ? resolve() : undefined))
          cancelledP.then(() => resolve())
          audio.pipe(outputStream, { end: false })
        })
        current = null
      } else {
        // Later segments: synthesize the whole segment (retrying any WebSocket drop,
        // including mid-segment 1006s) and only then append it. Playback is already
        // far behind the producer, so this costs no audible latency but guarantees
        // every segment is either complete or retried — never half-written.
        const pending = safeRunWithRetry(
          () => generateSingleVoiceBuffer({ ...seg, output, subtitlePath }),
          retryOpts
        )
        const buf = await Promise.race([pending, cancelledP.then(() => null)])
        if (cancelled || !buf) {
          pending.catch(() => {})
          break
        }
        await writeOut(buf)
      }
      if (cancelled) break
      jsonPaths.push(subtitlePath)
      logger.info(
        seg.silenceMs
          ? `Segment ${index + 1} streamed: silence ${seg.silenceMs}ms`
          : `Segment ${index + 1} streamed: ${seg.text.slice(0, 12)}…`
      )
      index++
    }
  } catch (err) {
    const error = err as Error
    logger.error(`Stream segment ${index + 1} failed: ${error.message}`)
    if (!cancelled) {
      if (res.headersSent) {
        outputStream.emit('error', error)
        task.endTask?.(task.id)
      } else {
        outputStream.destroy()
        failStream(task, error)
      }
    }
    await cleanupTmp(tmpDir)
    await discardOutput()
    return cancelled ? { status: 'cancelled', message: '已取消生成。' } : { status: 'failed', message: error.message }
  }

  if (cancelled) {
    logger.info(`Streaming ${task.id} cancelled after ${index} segment(s); skipping SRT`)
    await cleanupTmp(tmpDir)
    await discardOutput()
    return { status: 'cancelled', message: '已取消生成。' }
  }
  let subtitleError: Error | undefined
  try {
    const srtPath = output.replace(/\.mp3$/, '.srt')
    const { durationMs, cues } = await buildSrtFromSegments(
      jsonPaths.map((json) => ({ json })),
      srtPath
    )
    logger.info(`SRT built: ${cues} cues, ${(durationMs / 1000).toFixed(2)}s over ${jsonPaths.length} segment(s)`)
  } catch (err) {
    subtitleError = err as Error
    logger.error(`SRT build failed: ${(err as Error).message}`)
  }
  await cleanupTmp(tmpDir)
  if (cancelled) {
    await discardOutput()
    return { status: 'cancelled', message: '已取消生成。' }
  }
  if (tracked && subtitleError) {
    if (res.headersSent) outputStream.emit('error', subtitleError)
    else failStream(task, subtitleError)
    task.endTask?.(task.id)
    await discardOutput()
    return { status: 'failed', message: subtitleError.message }
  }
  startResponse()
  outputStream.end()
  const fileError = tracked ? await fileSaved : undefined
  if (fileError || cancelled) {
    await discardOutput()
    return cancelled ? { status: 'cancelled', message: '已取消生成。' }
      : { status: 'failed', message: '无法保存生成的音频。' }
  }
  return { status: 'completed', file: segment.id }
}

function failStream(task: Task, error: Error) {
  logger.error(`Stream task ${task.id} failed: ${error.message}`)
  const res = task.context?.res
  task.endTask?.(task.id)
  if (res && !res.headersSent) {
    res.status(500).json({ code: 500, success: false, message: error.message })
  } else if (res && !res.writableEnded) {
    res.end()
  }
}
