import { Router } from 'express'
import {
  generateAudio,
  downloadAudio,
  getVoiceList,
  createTask,
  getTask,
  getTaskStats,
} from '../controllers/tts.controller'
import { pickSchema } from '../controllers/pick.controller'
import { ttsPluginManager } from '../tts/pluginManager'
import { createTaskStream, generateJson } from '../controllers/stream.controller'
import { planScript, validateScript } from '../controllers/dialogue.controller'
import { dialogueEmotions } from '../schema/dialogue'
import { validateJson } from '../schema/generate'
import { azureTtsEngine } from '../tts/engines/azureTts'
import { mingTtsEngine } from '../tts/engines/mingTts'
import { dialogueAIAvailable } from '../services/dialogue.service'
import dialogueTaskRoutes from './dialogueTasks.route'

const router = Router()

router.get('/engines', async (_req, res, next) => {
  try {
    const engines = await Promise.all(ttsPluginManager.getAllEngines().map(async (engine) => ({
      name: engine.name,
      languages: await engine.getSupportedLanguages(),
      voices: await engine.getVoiceOptions?.().catch((err) => {
        if (engine !== mingTtsEngine) throw err
        // A stopped local engine must not block discovery of the other engines.
        return []
      }) ?? [],
    })))
    res.json(engines)
  } catch (err) {
    next(err)
  }
})

router.get('/mingVoices', async (_req, res) => {
  try {
    const [voices, supportedEmotions] = await Promise.all([
      mingTtsEngine.getVoices(),
      mingTtsEngine.getEmotions().catch((): string[] => []),
    ])
    const emotions = dialogueEmotions.filter((emotion) => supportedEmotions.includes(emotion))
    res.json({ code: 200, success: true, data: { voices, defaultVoice: mingTtsEngine.defaultVoice, emotions } })
  } catch (err) {
    res.status(503).json({ code: 503, success: false, message: (err as Error).message })
  }
})

router.get('/azureVoices', async (_req, res) => {
  try {
    const voices = await azureTtsEngine.getVoices()
    res.json({ code: 200, success: true, data: { voices } })
  } catch (error) {
    res.status(503).json({ code: 503, success: false, message: (error as Error).message })
  }
})

/**
 * Whether the server has its own LLM endpoint configured (OPENAI_BASE_URL + OPENAI_API_KEY
 * + MODEL_NAME). Only the model name and host are exposed — never the key. The key is lent
 * only to that same base URL (see validateLLM), so the page can use AI mode without one.
 */
router.get('/llmConfig', (_req, res) => {
  const { OPENAI_BASE_URL, MODEL_NAME } = process.env
  let host = ''
  try {
    host = OPENAI_BASE_URL ? new URL(OPENAI_BASE_URL).host : ''
  } catch {
    host = ''
  }
  const available = dialogueAIAvailable()
  res.json({
    success: true,
    code: 200,
    data: { available, model: available ? MODEL_NAME : '', host: available ? host : '' },
  })
})

router.get('/voiceList', getVoiceList)
router.get('/task/stats', getTaskStats)
router.get('/task/:id', getTask)
router.get('/download/:file', downloadAudio)

router.post('/create', pickSchema, createTask)
router.post('/createStream', pickSchema, createTaskStream)
router.post('/generate', pickSchema, generateAudio)
router.post('/generateJson', validateJson, (req, res, next) => {
  // Express treats a four-argument function as error middleware.
  void generateJson(req, res, next)
})
router.post('/dialogue/validate', validateScript)
router.post('/dialogue/plan', planScript)
router.use('/dialogue/tasks', dialogueTaskRoutes)

export default router
