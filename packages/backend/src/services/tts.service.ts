import path from 'path'
import fs from 'fs/promises'
import {
  AUDIO_DIR,
  STATIC_DOMAIN,
  EDGE_API_LIMIT,
  SEGMENT_MAX_RETRIES,
  SEGMENT_RETRY_BASE_DELAY_MS,
} from '../config'
import { logger } from '../utils/logger'
import { getPrompt } from '../llm/prompt/generateSegment'
import { ensureDir, generateId, getLangConfig, safeRunWithRetry } from '../utils'
import { generateSingleVoice, generateSrt } from './edge-tts.service'
import { synthesizeMingSegment } from './ming-tts.service'
import { mingTtsEngine } from '../tts/engines/mingTts'
import audioCacheInstance from './audioCache.service'
import taskManager, { Task } from '../utils/taskManager'
import { planSpeech, preprocessTextForTts } from './textNormalize'
import { silentMp3 } from '../utils/mp3'
import { toSegmentDoc } from '../utils/subtitle'
import { buildSrtFromSegments, concatAudioFiles } from './subtitle.service'
import {
  CastSegment,
  defaultVoiceFor,
  ErrorMessages,
  fetchLLMSegment,
  formatLlmSegments,
  isEnglishVoiceMismatch,
  publicLlmReason,
  runConcurrentTasks,
  SynthesisParams,
  unitsToCast,
} from './tts.shared'

export { ErrorMessages }

/**
 * 生成文本转语音 (TTS) 的音频和字幕（非流式：/generate 与 /create）
 */
export async function generateTTS(params: SynthesisParams, task?: Task): Promise<TTSResult> {
  const { pitch, rate, volume, useLLM } = params
  const ming = params.engine === 'ming'
  const voice = params.voice || (ming ? mingTtsEngine.defaultVoice : '')
  // `text` keeps pause markers (cache identity); `spoken` is it without markers
  const text = params.text
  const spoken = preprocessTextForTts(text)
  const engine = ming ? mingTtsEngine.name : undefined
  const cacheKey = taskManager.generateTaskId({ text, pitch, voice, rate, volume, engine },
    ming ? { prefix: 'ming-prosody-v1' } : undefined)
  if (!useLLM) {
    const cache = await audioCacheInstance.getAudio(cacheKey)
    if (cache) {
      logger.info(`Cache hit: ${voice} ${text.slice(0, 10)}`)
      return cache
    }
  }

  const segment: Segment = { id: generateId(ming ? 'ming' : useLLM ? 'aigen-' : voice, spoken), text: spoken }
  const { lang, voiceList } = ming ? { lang: '', voiceList: [] } : await getLangConfig(segment.text)
  if (!ming && !useLLM && isEnglishVoiceMismatch(lang, voice, segment.text)) {
    throw new Error(ErrorMessages.ENG_MODEL_INVALID_TEXT)
  }

  const units = planSpeech(text)
  let cast: CastSegment[]
  let warning: string | undefined
  if (useLLM) {
    const fallbackVoice = voice && voice.includes('-') ? voice : defaultVoiceFor(lang, spoken)
    cast = []
    for (let i = 0; i < units.length; i++) {
      const unit = units[i]
      if (unit.type === 'break') {
        cast.push({ text: '', voice: fallbackVoice, rate, pitch, volume, silenceMs: unit.ms })
        continue
      }
      try {
        const resp = await fetchLLMSegment(getPrompt(lang, voiceList, unit.text), params.llm)
        const list = formatLlmSegments(resp?.segments || [], { voiceList, fallbackVoice })
        if (!list.length) throw new Error('empty casting')
        cast.push(...list)
      } catch (err) {
        logger.warn(`LLM casting failed for chunk ${i + 1}, fallback voice: ${(err as Error).message}`)
        warning = `AI 分角失败，已用默认音色朗读（${publicLlmReason(err)}）`
        cast.push({ text: unit.text, voice: fallbackVoice, rate, pitch, volume })
      }
      task?.updateProgress?.(task.id, Number((((i + 1) / units.length) * 50).toFixed(2)))
    }
  } else {
    cast = unitsToCast(units, { voice, rate, pitch, volume, engine })
  }
  if (!cast.length) throw new Error('Nothing to synthesize')

  const result =
    cast.length === 1 && !useLLM && !cast[0].silenceMs
      ? await buildSegment(segment, cast[0])
      : await buildSegmentList(segment, cast, task, useLLM ? 50 : 0, ming)
  task?.updateProgress?.(task.id, 100)
  if (warning) result.warning = warning

  if (!result.audio) throw new Error(`${ErrorMessages.INCOMPLETE_RESULT} for segment ${segment.id}`)
  if (result.partial) {
    logger.warn(`Partial result detected, some splits generated audio failed!`)
  } else if (!useLLM) {
    await audioCacheInstance.setAudio(cacheKey, { text, voice, pitch, rate, volume, ...result })
  }
  return result
}

/** 单段：直接生成到最终文件，并在返回前写好 SRT（此前是 200ms 定时器，存在竞态）。 */
async function buildSegment(segment: Segment, params: CastSegment): Promise<TTSResult> {
  const output = path.resolve(AUDIO_DIR, segment.id)
  await synthesizeToFile(params, output)
  await generateSrt(`${output}.json`, output.replace(/\.mp3$/, '.srt'))
  return {
    audio: `${STATIC_DOMAIN}/${segment.id}`,
    srt: `${STATIC_DOMAIN}/${segment.id.replace(/\.mp3$/, '.srt')}`,
  }
}

async function synthesizeToFile(params: CastSegment, output: string) {
  if (params.engine === 'ming') {
    const audio = await synthesizeMingSegment(params, `${output}.json`)
    await fs.writeFile(output, audio)
    return
  }
  await safeRunWithRetry(() => generateSingleVoice({ ...params, output }), {
    retries: SEGMENT_MAX_RETRIES,
    baseDelayMs: SEGMENT_RETRY_BASE_DELAY_MS,
    onError: (err, attempt) =>
      logger.warn(`buildSegment failed (attempt ${attempt}/${SEGMENT_MAX_RETRIES}): ${(err as Error).message}`),
  })
}

/**
 * 多段：并发生成，按 *段索引* 而不是完成顺序/文件名 拼接音频与字幕。
 * （旧实现把缓存命中的其他任务文件名混入 fileList 后按 `N_splits` 排序，顺序会错。）
 */
async function buildSegmentList(
  segment: Segment,
  segments: CastSegment[],
  task?: Task,
  progressBase = 0,
  ming = false
): Promise<TTSResult> {
  if (!segments.length) throw new Error(`No segments found for task ${task?.id || 'unknown'}!`)
  const { id } = segment
  const tmpDirPath = path.resolve(AUDIO_DIR, id.replace(/\.mp3$/, ''))
  await ensureDir(tmpDirPath)
  await fs.writeFile(path.resolve(tmpDirPath, 'segments.json'), JSON.stringify(segments, null, 2))
  let done = 0
  const span = 100 - progressBase

  const tasks = segments.map((seg, index) => async () => {
    const { text, pitch, voice, rate, volume, engine } = seg
    if (seg.silenceMs) {
      const output = path.resolve(tmpDirPath, `${index + 1}_splits.mp3`)
      const { buffer, durationMs } = silentMp3(seg.silenceMs)
      await fs.writeFile(output, buffer)
      await fs.writeFile(`${output}.json`, JSON.stringify(toSegmentDoc([], durationMs)))
      done++
      return output
    }
    const cacheKey = taskManager.generateTaskId({ text, pitch, voice, rate, volume, engine },
      engine === 'ming' ? { prefix: 'ming-segment-prosody-v1' } : undefined)
    const cache = await audioCacheInstance.getAudio(cacheKey)
    let audio: string
    if (cache?.audio && (await exists(cache.audio)) && (await exists(`${cache.audio}.json`))) {
      logger.info(`Cache hit[segments]: ${voice} ${text.slice(0, 10)}`)
      audio = cache.audio
    } else {
      const output = path.resolve(tmpDirPath, `${index + 1}_splits.mp3`)
      await synthesizeToFile(seg, output)
      audio = output
      await audioCacheInstance.setAudio(cacheKey, {
        text, pitch, voice, rate, volume, audio: output, srt: output.replace(/\.mp3$/, '.srt'),
      })
    }
    done++
    task?.updateProgress?.(task.id, Number((progressBase + (done / segments.length) * span).toFixed(2)))
    return audio
  })

  const ordered: string[] = []
  let partial = false
  if (ming) {
    // The local model runs on one device. Stop on the first failure; no partial audio.
    for (const synthesize of tasks) ordered.push(await synthesize())
  } else {
    const results = await runConcurrentTasks(tasks, EDGE_API_LIMIT)
    for (const result of results) {
      if (result?.success && result.value) ordered.push(result.value)
      else partial = true
    }
  }
  if (!ordered.length) throw new Error(ErrorMessages.TTS_GENERATION_FAILED)
  if (partial) logger.warn(`Partial result: ${segments.length - ordered.length} segment(s) failed`)

  const outputFile = path.resolve(AUDIO_DIR, id)
  await concatAudioFiles(ordered, outputFile, tmpDirPath)
  await buildSrtFromSegments(
    ordered.map((audio) => ({ audio, json: `${audio}.json` })),
    outputFile.replace(/\.mp3$/, '.srt'),
    path.resolve(tmpDirPath, 'all_splits.mp3.json')
  )
  return {
    audio: `${STATIC_DOMAIN}/${id}`,
    srt: `${STATIC_DOMAIN}/${id.replace(/\.mp3$/, '.srt')}`,
    partial,
  }
}

async function exists(p: string) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}
