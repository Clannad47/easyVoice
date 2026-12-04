import { mp3DurationMs, parseFrameHeader } from '../../utils/mp3'

const EMOTION_STYLES: Record<string, string> = {
  高兴: 'cheerful',
  悲伤: 'sad',
  愤怒: 'angry',
  恐惧: 'fearful',
  厌恶: 'disgusted',
  惊讶: 'surprised',
}
const EMOTION_ENTRIES = Object.entries(EMOTION_STYLES)
const CATALOG_TTL_MS = 60 * 60 * 1000
const CATALOG_TIMEOUT_MS = 10_000
const SYNTHESIS_TIMEOUT_MS = 60_000

interface Voice {
  id: string
  name: string
  language: string
  emotions: string[]
}

interface Config {
  endpoint: string
  key: string
}

interface SynthesisOptions {
  voice: string
  rate?: string
  pitch?: string
  volume?: string
  emotion?: string
  signal?: AbortSignal
}

const XML_ENTITIES: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => XML_ENTITIES[char])
}

function prosodyAttribute(name: 'rate' | 'pitch' | 'volume', value?: string): string {
  const input = value?.trim()
  if (!input) return ''
  const unit = name === 'pitch' ? 'Hz' : '%'
  const pattern = name === 'pitch' ? /^(?:[+-]?\d{1,2}Hz|\d{1,2})$/ : /^(?:[+-]?\d{1,2}%|\d{1,2})$/
  if (!pattern.test(input)) {
    throw new Error(`Azure Speech ${name} must be an integer from -99 to +99 with ${unit} units`)
  }
  const delta = Number.parseInt(input, 10)
  return delta ? ` ${name}="${delta > 0 ? '+' : ''}${delta}${unit}"` : ''
}

export function parseAzureProsody(input: Pick<SynthesisOptions, 'rate' | 'pitch' | 'volume'>): string {
  return prosodyAttribute('rate', input.rate) + prosodyAttribute('pitch', input.pitch) +
    prosodyAttribute('volume', input.volume)
}

// Individual MP3 responses can include tags and seek headers whose frame counts
// describe only one segment. Strip them before the segments are concatenated.
function stripMp3Metadata(buffer: Buffer): Buffer {
  let start = 0
  let end = buffer.length
  while (start + 10 <= end && buffer.toString('ascii', start, start + 3) === 'ID3') {
    const size = (buffer[start + 6] << 21) | (buffer[start + 7] << 14) |
      (buffer[start + 8] << 7) | buffer[start + 9]
    const footer = buffer[start + 3] === 4 && (buffer[start + 5] & 0x10) ? 10 : 0
    start += 10 + size + footer
  }
  if (end - start >= 128 && buffer.toString('ascii', end - 128, end - 125) === 'TAG') end -= 128

  const header = parseFrameHeader(buffer, start)
  if (header && start + header.length <= end) {
    // MPEG-2 Layer III mono: 4 header bytes, optional CRC, 9 side-info bytes.
    const xingOffset = start + 13 + ((buffer[start + 1] & 1) ? 0 : 2)
    const xing = buffer.toString('ascii', xingOffset, xingOffset + 4)
    if (xing === 'Xing' || xing === 'Info' || buffer.toString('ascii', start + 36, start + 40) === 'VBRI') {
      start += header.length
    }
  }
  return buffer.subarray(start, end)
}

export class AzureTtsEngine {
  private cache?: { config: Config; voices: Map<string, Voice>; expiresAt: number }

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  private config(): Config | undefined {
    const region = this.env.AZURE_SPEECH_REGION?.trim().toLowerCase()
    const key = this.env.AZURE_SPEECH_KEY?.trim()
    if (!region || !/^[a-z0-9]{1,63}$/.test(region) || !key) return undefined
    return { endpoint: `https://${region}.tts.speech.microsoft.com`, key }
  }

  get configured(): boolean {
    return this.config() !== undefined
  }

  private requireConfig(): Config {
    const config = this.config()
    if (!config) throw new Error('Azure Speech requires a valid AZURE_SPEECH_REGION and AZURE_SPEECH_KEY')
    return config
  }

  private async request<T>(
    config: Config,
    path: string,
    operation: string,
    timeoutMs: number,
    read: (response: Response) => Promise<T>,
    init: RequestInit = {},
  ): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs)
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
    let response: Response
    try {
      signal.throwIfAborted()
      const headers = new Headers(init.headers)
      headers.set('Ocp-Apim-Subscription-Key', config.key)
      response = await fetch(config.endpoint + path, { ...init, headers, redirect: 'error', signal })
    } catch {
      init.signal?.throwIfAborted()
      if (timeout.aborted) throw new Error(`Azure Speech ${operation} timed out`)
      throw new Error(`Azure Speech ${operation} request failed`)
    }
    init.signal?.throwIfAborted()
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      init.signal?.throwIfAborted()
      if (timeout.aborted) throw new Error(`Azure Speech ${operation} timed out`)
      throw new Error(`Azure Speech ${operation} failed (HTTP ${response.status})`)
    }
    try {
      const result = await read(response)
      signal.throwIfAborted()
      return result
    } catch {
      init.signal?.throwIfAborted()
      if (timeout.aborted) throw new Error(`Azure Speech ${operation} timed out`)
      throw new Error(`Azure Speech ${operation} returned an invalid response`)
    }
  }

  private async catalog(config: Config, signal?: AbortSignal): Promise<Map<string, Voice>> {
    signal?.throwIfAborted()
    const cached = this.cache
    if (cached && cached.expiresAt > Date.now() &&
        cached.config.endpoint === config.endpoint && cached.config.key === config.key) return cached.voices

    const voices = await this.request(config, '/cognitiveservices/voices/list', 'voice catalog', CATALOG_TIMEOUT_MS, async (response) => {
      const rows: unknown = await response.json()
      if (!Array.isArray(rows)) throw new Error('Expected an array of Azure Speech voices')
      const voices = new Map<string, Voice>()
      for (const row of rows) {
        if (!row || typeof row.ShortName !== 'string' || !row.ShortName ||
            typeof row.Locale !== 'string' || !row.Locale) continue
        const styles: unknown[] = Array.isArray(row.StyleList) ? row.StyleList : []
        const emotions: string[] = []
        for (const [emotion, style] of EMOTION_ENTRIES) {
          if (styles.includes(style)) emotions.push(emotion)
        }
        voices.set(row.ShortName, {
          id: row.ShortName,
          name: [row.LocalName, row.DisplayName].find((name) => typeof name === 'string' && name) ?? row.ShortName,
          language: row.Locale,
          emotions,
        })
      }
      if (!voices.size) throw new Error('Azure Speech returned no usable voices')
      return voices
    }, { signal })
    this.cache = { config, voices, expiresAt: Date.now() + CATALOG_TTL_MS }
    return voices
  }

  async getVoices(): Promise<Voice[]> {
    const voices = await this.catalog(this.requireConfig())
    return Array.from(voices.values(), (voice) => ({ ...voice, emotions: [...voice.emotions] }))
  }

  async synthesizeSegment(text: string, options: SynthesisOptions): Promise<{ audio: Buffer; durationMs: number }> {
    const { signal, emotion } = options
    signal?.throwIfAborted()
    if (/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(text)) {
      throw new Error('Azure Speech text contains characters not allowed in XML')
    }
    const attrs = parseAzureProsody(options)
    const config = this.requireConfig()
    const voice = (await this.catalog(config, signal)).get(options.voice)
    if (!voice) throw new Error(`Unknown Azure Speech voice: ${options.voice}`)

    let content = escapeXml(text)
    if (attrs) content = `<prosody${attrs}>${content}</prosody>`
    if (emotion && emotion !== '中性') {
      if (!voice.emotions.includes(emotion)) {
        throw new Error(`Azure Speech voice ${voice.id} does not support emotion ${emotion}`)
      }
      content = `<mstts:express-as style="${EMOTION_STYLES[emotion]}">${content}</mstts:express-as>`
    }
    const body = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${escapeXml(voice.language)}">` +
      `<voice name="${escapeXml(voice.id)}">${content}</voice></speak>`
    const audio = await this.request(config, '/cognitiveservices/v1', 'synthesis', SYNTHESIS_TIMEOUT_MS, async (response) => {
      return stripMp3Metadata(Buffer.from(await response.arrayBuffer()))
    }, {
      method: 'POST', signal, body,
      headers: {
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-96kbitrate-mono-mp3',
        'User-Agent': 'easyVoice',
      },
    })
    const durationMs = mp3DurationMs(audio)
    if (!durationMs) throw new Error('Azure Speech synthesis returned no playable MP3 audio')
    return { audio, durationMs }
  }
}

export const azureTtsEngine = new AzureTtsEngine()
