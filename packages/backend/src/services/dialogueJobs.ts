import type { DataItem } from '../schema/generate'
import { DialogueTaskProblem, type DialogueOutcome, type DialogueTaskStore } from '../storage/dialogueTasks'
import { logger } from '../utils/logger'
import { renderDialogueFile } from './tts.stream.service'

interface DialogueJob {
  store: DialogueTaskStore
  id: string
  runId: string
  revision: number
  data: DataItem[]
}

const MAX_ACCEPTED = 20
const cancelled = { status: 'cancelled', message: '已取消生成。' } as const
const pending: DialogueJob[] = []
let active: { job: DialogueJob; controller: AbortController } | undefined
let draining = false

export function enqueueDialogueJob(store: DialogueTaskStore, id: string, revision: number, data: DataItem[]) {
  if (pending.length + Number(!!active) >= MAX_ACCEPTED) {
    throw new DialogueTaskProblem(429, '生成队列已满，请稍后再试。')
  }
  const runId = store.begin(id, revision)
  // The route hands off freshly normalized items for the accepted revision.
  for (const item of data) Object.freeze(item)
  Object.freeze(data)
  pending.push({ store, id, runId, revision, data })
  if (!draining) {
    draining = true
    setImmediate(drain)
  }
  return store.get(id)
}

export function cancelDialogueJob(store: DialogueTaskStore, id: string) {
  if (active?.job.id === id) {
    active.controller.abort()
  } else {
    const index = pending.findIndex((job) => job.id === id)
    if (index !== -1) {
      const { runId, revision } = pending[index]
      store.finish(id, runId, revision, cancelled)
      pending.splice(index, 1)
    } else {
      const task = store.get(id)
      if (task.status === 'cancelled') return task
      throw new DialogueTaskProblem(409, '没有可取消的生成任务。')
    }
  }
  return store.get(id)
}

async function render(job: DialogueJob, signal: AbortSignal): Promise<DialogueOutcome> {
  try {
    return await renderDialogueFile(job.data, signal)
  } catch (error) {
    if (signal.aborted) return cancelled
    const message = error instanceof Error ? error.message : String(error)
    logger.error(`Dialogue job ${job.runId} failed: ${message}`)
    return { status: 'failed', message }
  }
}

async function drain() {
  let job: DialogueJob | undefined
  while ((job = pending.shift())) {
    const controller = new AbortController()
    active = { job, controller }
    const outcome = await render(job, controller.signal)
    try {
      job.store.finish(job.id, job.runId, job.revision, outcome)
    } catch (error) {
      logger.error(`Could not persist dialogue job ${job.runId}: ${String(error)}`)
    }
    active = undefined
  }
  draining = false
}
