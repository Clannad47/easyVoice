import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { TTS_MING_BASE_URL, TTS_MING_VOICE } from '../../config'
import { mp3DurationMs } from '../../utils/mp3'
import { toSpeechText } from '../../utils/numberSpeech'
import type { TTSEngine, TtsOptions } from '../types'

const voicesSchema = z.object({
  voices: z.array(z.object({ id: z.string().min(1), name: z.string(), language: z.string() })),
})
const wavSchema = z.object({ wav_path: z.string() })
const healthSchema = z.object({ status: z.string(), loaded: z.boolean(), error: z.string().optional() })

function mingError(message: string, cause: unknown) {
  return Object.assign(new Error(message), { cause })
}

export class MingTtsEngine implements TTSEngine {
  readonly name = 'ming' as const

  constructor(
    private readonly baseUrl = TTS_MING_BASE_URL,
    readonly defaultVoice = TTS_MING_VOICE
  ) {}

  private async request<T>(route: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
    let response: Response
    try {
      response = await fetch(`${this.baseUrl.replace(/\/+$/, '')}${route}`, {
        ...init,
        redirect: 'error',
      })
    } catch (err) {
      init?.signal?.throwIfAborted()
      throw mingError('无法连接本地 Ming TTS，请确认服务已启动。', err)
    }
    const data: unknown = await response.json().catch(() => undefined)
    init?.signal?.throwIfAborted()
    if (!response.ok) {
      const detail = z.object({ error: z.string() }).safeParse(data)
      throw new Error(`Ming TTS：${detail.success ? detail.data.error : `HTTP ${response.status}`}`)
    }
    const parsed = schema.safeParse(data)
    if (!parsed.success) throw new Error(`Ming TTS ${route} 返回了无效响应。`)
    return parsed.data
  }

  async getVoices() {
    const signal = AbortSignal.timeout(3000)
    try {
      const health = await this.request('/health', healthSchema, { signal })
      if (health.status !== 'ok' || !health.loaded) {
        throw new Error(`Ming TTS：${health.error || '模型尚未就绪，请稍后重试。'}`)
      }
      return (await this.request('/voices', voicesSchema, { signal })).voices
    } catch (err) {
      if (signal.aborted) throw mingError('连接本地 Ming TTS 超时，请稍后重试。', err)
      throw err
    }
  }

  async getSupportedLanguages() {
    return ['zh', 'en']
  }

  async getVoiceOptions() {
    return (await this.getVoices()).map((voice) => voice.id)
  }

  async synthesize(text: string, options: TtsOptions & { signal?: AbortSignal }): Promise<Buffer> {
    const { voice, signal } = options
    const timeout = AbortSignal.timeout(120_000)
    const { wav_path: wavPath } = await this.request('/tts', wavSchema, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: toSpeechText(text).spoken, voice: voice || this.defaultVoice, seed: 0 }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    }).catch((err) => {
      signal?.throwIfAborted()
      if (timeout.aborted) throw mingError('Ming TTS 合成超时，请缩短文本或重试。', err)
      throw err
    })
    if (!path.isAbsolute(wavPath) || path.extname(wavPath).toLowerCase() !== '.wav') {
      throw new Error('Ming TTS 未返回有效的本地 WAV 路径。')
    }
    if (!(await stat(wavPath).catch(() => null))?.isFile()) {
      throw new Error('EasyVoice 无法读取 Ming TTS 的 WAV 文件，请确认两个服务共享输出路径。')
    }
    return encodeMp3(wavPath, signal)
  }

  async synthesizeSegment(text: string, voice: string, signal?: AbortSignal) {
    const audio = await this.synthesize(text, { voice, signal })
    const durationMs = mp3DurationMs(audio)
    if (!durationMs) throw new Error('Ming TTS 未生成有效音频。')
    return { audio, durationMs }
  }
}

async function encodeMp3(wavPath: string, signal?: AbortSignal): Promise<Buffer> {
  // Use the same frame format as Edge and explicit pauses, with no per-segment metadata.
  const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', '-f', 'wav', '-i', wavPath,
    '-vn', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-ar', '24000', '-ac', '1', '-b:a', '96k',
    '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', 'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'pipe'], signal })
  const chunks: Buffer[] = []
  let stderr = ''
  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
  const [code] = await once(child, 'close').catch((err) => {
    if (signal?.aborted) throw signal.reason
    throw mingError('Ming TTS 无法启动 FFmpeg，请确认 FFmpeg 已安装或设置 FFMPEG_PATH。', err)
  })
  if (code !== 0) throw mingError('Ming TTS 的 WAV 转 MP3 失败。', new Error(stderr))
  return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks)
}

export const mingTtsEngine = new MingTtsEngine()
