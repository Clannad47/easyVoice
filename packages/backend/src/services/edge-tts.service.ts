import fs from 'fs/promises'
import { Readable } from 'node:stream'
import { EdgeSchema } from '../schema/generate'
import { EdgeTTS } from '../lib/node-edge-tts/edge-tts-fixed'
import { readSegmentSubtitle, writeSrt } from './subtitle.service'

type EdgeVoiceParams = Pick<EdgeSchema, 'text' | 'voice' | 'pitch' | 'rate' | 'volume'>

export async function runEdgeTTS({
  text,
  pitch,
  volume,
  voice,
  rate,
  output,
  outputType = 'file',
  subtitlePath,
  signal,
}: EdgeVoiceParams & { output: string; outputType?: 'file' | 'stream' | 'buffer'; subtitlePath?: string; signal?: AbortSignal }) {
  const lang = /([a-zA-Z]{2,5}-[a-zA-Z]{2,5}\b)/.exec(voice)?.[1]
  const tts = new EdgeTTS({
    voice,
    lang,
    outputFormat: 'audio-24khz-96kbitrate-mono-mp3',
    saveSubtitles: true,
    pitch,
    rate,
    volume,
    timeout: 30_000,
  })
  if (outputType === 'file') {
    await tts.ttsPromise(text, { audioPath: output, outputType, subtitlePath, signal })
    return {
      audio: output,
      srt: output.replace('.mp3', '.srt'),
      file: '',
    }
  }
  return tts.ttsPromise(text, { audioPath: output, outputType, subtitlePath, signal })
}
export const generateSingleVoice = async (
  params: EdgeVoiceParams & { output: string; subtitlePath?: string }
) => {
  // Retries are owned by callers (SEGMENT_MAX_RETRIES); nesting another retry loop here
  // used to multiply attempts (5 x N) and hide persistent failures for minutes.
  return (await runEdgeTTS({ ...params })) as TTSResult
}
export const generateSingleVoiceStream = async (
  params: EdgeVoiceParams & {
    output: string
    subtitlePath?: string
    signal?: AbortSignal
  }
) => {
  const audio = await runEdgeTTS({ ...params, outputType: 'stream' })
  if (!(audio instanceof Readable)) throw new Error('Edge TTS did not return an audio stream')
  return audio
}

/** Whole segment in memory (used to retry mid-segment WebSocket drops safely). */
export const generateSingleVoiceBuffer = async (
  params: EdgeVoiceParams & { output: string; subtitlePath?: string; signal?: AbortSignal }
): Promise<Buffer> => {
  const buf = await runEdgeTTS({ ...params, outputType: 'buffer' })
  if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('Empty audio from Edge TTS')
  return buf
}

/**
 * Convert one segment subtitle json (v2 or legacy array) into an SRT file.
 * Always (re)writes: a stale SRT from an earlier run must never win.
 */
export const generateSrt = async (jsonPath: string, srtPath: string, deleteJson = false) => {
  try {
    const seg = await readSegmentSubtitle(jsonPath)
    await writeSrt(seg.cues, srtPath)
    if (deleteJson) await fs.unlink(jsonPath)
    return srtPath
  } catch (err) {
    console.error(`Error converting subtitles ${jsonPath}:`, (err as Error).message)
    return
  }
}
