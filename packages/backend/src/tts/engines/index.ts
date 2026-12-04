import { ttsPluginManager } from '../pluginManager'
import { EdgeTtsEngine } from './edgeTts'
import { OpenAITtsEngine } from './openaiTts'
import { KokoroTtsEngine } from './kokoroTts'
import { mingTtsEngine } from './mingTts'
import { REGISTER_KOKORO, REGISTER_OPENAI_TTS, TTS_KOKORO_URL } from '../../config'

export function registerEngines() {
  ttsPluginManager.registerEngine(new EdgeTtsEngine())
  ttsPluginManager.registerEngine(mingTtsEngine)
  if (REGISTER_OPENAI_TTS) {
    ttsPluginManager.registerEngine(new OpenAITtsEngine(process.env.OPENAI_API_KEY!))
  }
  if (REGISTER_KOKORO) {
    ttsPluginManager.registerEngine(new KokoroTtsEngine(TTS_KOKORO_URL))
  }
}
