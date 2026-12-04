import { Router, type ErrorRequestHandler } from 'express'
import { z, ZodError } from 'zod'
import { validateJson, type JsonSchema } from '../schema/generate'
import { dialogueDraftSchema } from '../schema/dialogue'
import { cancelDialogueJob, enqueueDialogueJob } from '../services/dialogueJobs'
import { dialogueTasks, DialogueTaskProblem } from '../storage/dialogueTasks'

const router = Router()
const revision = z.number().int().positive().safe()
const draft = z.object({ title: z.string().trim().min(1).max(120), script: dialogueDraftSchema })
const edit = draft.extend({ revision })
const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1']
const localHostnames = ['localhost', '127.0.0.1', '::1', '[::1]']

router.use((req, res, next) => {
  const localHost = localHostnames.includes(req.hostname)
  const allowRemote = process.env.DIALOGUE_ALLOW_REMOTE === 'true'
  const local = localHost && loopback.includes(req.socket.remoteAddress ?? '')
  const origin = req.get('Origin')
  const sameOrigin = origin === `${req.protocol}://${req.get('Host')}`
  const devOrigin = process.env.NODE_ENV === 'development' && local && [
    'http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173',
  ].includes(origin ?? '')
  res.set('Cache-Control', 'no-store')
  if ((!local && !allowRemote) || (origin && !sameOrigin && !devOrigin)) {
    res.status(403).json({ success: false, message: '台本任务仅供本机或经授权的同源部署访问。' })
    return
  }
  next()
})

router.get('/', (_req, res) => {
  res.json({ success: true, data: dialogueTasks().list() })
})
router.post('/', (req, res) => {
  const { title, script } = draft.parse(req.body)
  res.status(201).json({ success: true, data: dialogueTasks().create(title, script) })
})
router.get('/:id', (req, res) => {
  res.json({ success: true, data: dialogueTasks().get(req.params.id) })
})
router.put('/:id', (req, res) => {
  const { title, script, revision: expected } = edit.parse(req.body)
  res.json({ success: true, data: dialogueTasks().save(req.params.id, expected, title, script) })
})
router.post('/:id/generate', (req, res, next) => {
  const { revision: expected } = z.object({ revision }).parse(req.body)
  const id = req.params.id
  const store = dialogueTasks()
  const task = store.get(id)
  if (task.revision !== expected) throw new DialogueTaskProblem(409, '台本版本已更新，请刷新任务后再试。')
  if (task.status === 'generating') throw new DialogueTaskProblem(409, '任务正在生成，请等待生成结束。')
  req.body = task.script
  validateJson(req, res, () => {
    try {
      const { data }: JsonSchema = req.body
      res.status(202).json({ success: true, data: enqueueDialogueJob(store, id, expected, data) })
    } catch (err) {
      next(err)
    }
  })
})
router.post('/:id/cancel', (req, res) => {
  const task = cancelDialogueJob(dialogueTasks(), req.params.id)
  res.status(202).json({ success: true, data: task })
})

const taskErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ success: false, errors: err.issues })
  } else if (err instanceof DialogueTaskProblem) {
    res.status(err.status).json({ success: false, message: err.message })
  } else {
    next(err)
  }
}
router.use(taskErrors)
export default router
