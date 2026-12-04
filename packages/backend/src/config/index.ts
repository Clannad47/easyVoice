import dotenv from 'dotenv'
import { resolve, join } from 'path'

dotenv.config({
  path: [
    resolve(__dirname, '..', '..', '.env'),
    resolve(__dirname, '..', '..', '..', '..', '.env'),
  ],
})
export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
}

export const AUDIO_DIR = join(__dirname, '..', '..', 'audio')
export const AUDIO_CACHE_DIR = join(AUDIO_DIR, '.cache')
const audioCacheTtlMs = Number(process.env.AUDIO_CACHE_TTL_MS)
export const AUDIO_CACHE_TTL_MS =
  Number.isSafeInteger(audioCacheTtlMs) && audioCacheTtlMs > 0
    ? audioCacheTtlMs
    : 365 * 24 * 60 * 60 * 1000
export const PUBLIC_DIR = join(__dirname, '..', '..', 'public')
export const ALLOWED_EXTENSIONS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.srt'])

export const OPENAI_BASE_URL = process.env.OPENAI_BASE_URL
export const OPENAI_API_KEY = process.env.OPENAI_API_KEY
export const MODEL_NAME = process.env.MODEL_NAME

export const STATIC_DOMAIN = process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : ''

export const RATE_LIMIT_WINDOW = parseInt(process.env.RATE_LIMIT_WINDOW || '0') || 10
export const RATE_LIMIT = parseInt(process.env.RATE_LIMIT || '0') || 1e6

export const EDGE_API_LIMIT = parseInt(process.env.EDGE_API_LIMIT || '3') || 3

export const PORT = parseInt(process.env.PORT || '3000') || 3000

export const REGISTER_OPENAI_TTS = process.env.REGISTER_OPENAI_TTS || false

export const REGISTER_KOKORO = process.env.REGISTER_KOKORO || false
export const TTS_KOKORO_URL = process.env.TTS_KOKORO_URL || 'http://localhost:8880/v1'

export const TTS_MING_BASE_URL = process.env.TTS_MING_BASE_URL?.trim() || 'http://127.0.0.1:8765'
export const TTS_MING_VOICE = process.env.TTS_MING_VOICE?.trim() || '灵小柔'

export const LIMIT_TEXT_LENGTH = parseInt(process.env.LIMIT_TEXT_LENGTH || '0')
export const LIMIT_TEXT_LENGTH_ERROR_MESSAGE = process.env.LIMIT_TEXT_LENGTH_ERROR_MESSAGE
export const USE_HELMET = process.env.USE_HELMET === 'true' || false
export const USE_LIMIT = process.env.USE_LIMIT === 'true' || false
export const DIRECT_GEN_LIMIT = process.env.DIRECT_GEN_LIMIT || 200

export const SEGMENT_MAX_RETRIES = parseInt(process.env.SEGMENT_MAX_RETRIES || '3', 10) || 3
export const SEGMENT_RETRY_BASE_DELAY_MS = parseInt(process.env.SEGMENT_RETRY_BASE_DELAY_MS || '1000', 10) || 1000
