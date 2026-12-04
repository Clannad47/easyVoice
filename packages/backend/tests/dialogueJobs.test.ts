/// <reference lib="es2024.promise" />

import express from 'express'
import { once } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import dialogueTaskRoutes from '../src/routes/dialogueTasks.route'
import * as synthesis from '../src/services/tts.stream.service'
import { dialogueTasks, type DialogueOutcome, type DialogueTask } from '../src/storage/dialogueTasks'
import { azureTtsEngine } from '../src/tts/engines/azureTts'

const route = '/api/v1/tts/dialogue/tasks'
const voice = 'zh-CN-XiaoxiaoNeural'
const script = (text: string, engine: 'edge' | 'azure' = 'edge') => ({
  version: 1,
  roles: [{ id: 'host', name: '主播', engine, voice, rate: 30, pitch: -12 }],
  lines: [{ roleId: 'host', text }],
})

let origin: string
let server: Server
let render: jest.SpyInstance<Promise<DialogueOutcome>, Parameters<typeof synthesis.renderDialogueFile>>
const releaseRenders: (() => void)[] = []

beforeAll(async () => {
  const dbPath = process.env.DIALOGUE_DB_PATH
  process.env.DIALOGUE_DB_PATH = ':memory:'
  try {
    dialogueTasks()
  } finally {
    if (dbPath === undefined) delete process.env.DIALOGUE_DB_PATH
    else process.env.DIALOGUE_DB_PATH = dbPath
  }
  server = express().use(express.json()).use(route, dialogueTaskRoutes).listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

beforeEach(() => {
  render = jest.spyOn(synthesis, 'renderDialogueFile').mockResolvedValue({ status: 'failed', message: 'Unexpected render' })
})

afterEach(async () => {
  for (const release of releaseRenders.splice(0)) release()
  // Let the serialized queue settle once every renderer has been released.
  await setImmediate()
  jest.restoreAllMocks()
})

afterAll(async () => {
  const closed = once(server, 'close')
  server.close()
  await closed
  dialogueTasks().close()
})

interface TaskResponse {
  status: number | undefined
  body: { success: boolean; data: DialogueTask; message?: string }
}

// Use a non-pooled client and wait for its socket to close as well as for the JSON body.
function call(path = '', method = 'GET', body?: object): Promise<TaskResponse> {
  const response = Promise.withResolvers<TaskResponse>()
  const disconnected = Promise.withResolvers<void>()
  const req = request(`${origin}${route}${path}`, {
    method, agent: false, headers: { 'Content-Type': 'application/json', Connection: 'close' },
  }, (res) => {
    let raw = ''
    res.setEncoding('utf8')
    res.on('data', (chunk) => { raw += chunk })
    res.on('error', response.reject)
    res.on('end', () => {
      try {
        response.resolve({ status: res.statusCode, body: JSON.parse(raw) })
      } catch (error) {
        response.reject(error)
      }
    })
  })
  req.on('socket', (socket) => socket.once('close', () => disconnected.resolve()))
  req.on('error', response.reject)
  req.end(body === undefined ? undefined : JSON.stringify(body))
  return Promise.all([response.promise, disconnected.promise]).then(([reply]) => reply)
}

async function create(title: string, content = script(title)) {
  const reply = await call('', 'POST', { title, script: content })
  expect(reply.status).toBe(201)
  return reply.body.data
}

const get = (id: string) => call(`/${id}`)
const generate = ({ id, revision }: DialogueTask) => call(`/${id}/generate`, 'POST', { revision })
const cancel = (id: string) => call(`/${id}/cancel`, 'POST')

function holdRender() {
  const started = Promise.withResolvers<Parameters<typeof synthesis.renderDialogueFile>>()
  const finish = Promise.withResolvers<DialogueOutcome>()
  render.mockImplementationOnce((...args) => {
    started.resolve(args)
    return finish.promise
  })
  releaseRenders.push(() => finish.resolve({ status: 'cancelled', message: '已取消生成。' }))
  return { started: started.promise, finish: finish.resolve }
}

it('accepts before synthesis completes and finishes after the client disconnects, without blocking other tasks', async () => {
  const held = holdRender()
  const a = await create('台本 A', script('  第一段台词。  '))
  expect(await generate(a)).toMatchObject({ status: 202, body: { success: true, data: { id: a.id, revision: 1, status: 'generating' } } })
  const [items, signal] = await held.started
  expect(items).toEqual([{ text: '第一段台词。', voice, engine: 'edge', rate: '+30%', pitch: '-12Hz', volume: '+0%' }])
  expect(signal.aborted).toBe(false)

  const b = await create('台本 B')
  expect(await get(b.id)).toMatchObject({ status: 200, body: { data: { id: b.id, title: '台本 B', status: 'draft' } } })
  expect(await get(a.id)).toMatchObject({ body: { data: { status: 'generating', file: null } } })

  held.finish({ status: 'completed', file: 'finished.mp3' })
  expect(await get(a.id)).toMatchObject({ body: { data: { status: 'completed', file: 'finished.mp3', generatedRevision: 1 } } })
})

it('cancels queued work immediately and running work only after cleanup, retaining previous audio', async () => {
  const a = await create('正在生成')
  render.mockResolvedValueOnce({ status: 'completed', file: 'original.mp3' })
  expect((await generate(a)).status).toBe(202)
  expect((await get(a.id)).body.data.status).toBe('completed')
  const running = holdRender()
  const following = holdRender()
  const b = await create('排队等待')
  const c = await create('队列下一项')
  expect((await generate(a)).status).toBe(202)
  const [, signal] = await running.started
  expect((await generate(b)).status).toBe(202)
  expect((await generate(c)).status).toBe(202)
  expect((await get(b.id)).body.data.status).toBe('generating')
  expect(await cancel(b.id)).toMatchObject({ status: 202, body: { success: true, data: { status: 'cancelled' } } })
  expect((await cancel(b.id)).status).toBe(202)
  expect(await cancel(a.id)).toMatchObject({ status: 202, body: { success: true, data: { status: 'generating', file: 'original.mp3' } } })
  expect(signal.aborted).toBe(true)
  expect((await cancel(a.id)).status).toBe(202)
  expect((await generate(a)).status).toBe(409)
  expect((await get(a.id)).body.data.status).toBe('generating')
  expect(render).toHaveBeenCalledTimes(2)

  running.finish({ status: 'cancelled', message: '已取消生成。' })
  const [items] = await following.started
  expect(items[0].text).toBe('队列下一项')
  expect((await get(a.id)).body.data).toMatchObject({ status: 'cancelled', file: 'original.mp3', generatedRevision: 1 })
  expect((await get(b.id)).body.data.status).toBe('cancelled')
  following.finish({ status: 'failed', message: '音色不可用' })
  expect((await get(c.id)).body.data).toMatchObject({ status: 'failed', message: '音色不可用' })
})

it('rejects an invalid or stale revision, including an edit made during asynchronous preflight', async () => {
  const task = await create('Azure 台本', script('旧版台词。', 'azure'))
  const checking = Promise.withResolvers<void>()
  const voices = [{ id: voice, name: '晓晓', language: 'zh-CN', emotions: [] }]
  const catalog = Promise.withResolvers<typeof voices>()
  const getVoices = jest.spyOn(azureTtsEngine, 'getVoices').mockResolvedValue(voices)
  expect((await call(`/${task.id}/generate`, 'POST', { revision: 0 })).status).toBe(400)
  getVoices.mockImplementationOnce(() => {
    checking.resolve()
    return catalog.promise
  })
  const submission = generate(task)
  try {
    const preflightStarted = await Promise.race([checking.promise.then(() => true), submission.then(() => false)])
    expect(preflightStarted).toBe(true)
    const saved = await call(`/${task.id}`, 'PUT', { title: task.title, script: script('新版台词。', 'azure'), revision: task.revision })
    expect(saved).toMatchObject({ status: 200, body: { data: { revision: 2 } } })
  } finally {
    catalog.resolve(voices)
  }
  expect((await submission).status).toBe(409)
  expect((await generate(task)).status).toBe(409)
  const saved = (await get(task.id)).body.data
  expect(saved).toMatchObject({ revision: 2, status: 'draft' })
  expect(render).not.toHaveBeenCalled()

  const held = holdRender()
  expect((await generate(saved)).status).toBe(202)
  const [items] = await held.started
  expect(items[0]).toMatchObject({ text: '新版台词。', engine: 'azure', voice })
  held.finish({ status: 'completed', file: 'new.mp3' })
  expect((await get(task.id)).body.data).toMatchObject({ status: 'completed', generatedRevision: 2 })
})

it('caps accepted jobs including the active job and releases capacity on queued cancellation', async () => {
  const held = holdRender()
  const tasks = await Promise.all(Array.from({ length: 21 }, (_, i) => create(`台本 ${i}`)))
  expect((await generate(tasks[0])).status).toBe(202)
  await held.started
  for (const task of tasks.slice(1, 20)) expect((await generate(task)).status).toBe(202)
  expect(await generate(tasks[20])).toMatchObject({ status: 429, body: { success: false } })
  expect((await get(tasks[20].id)).body.data.status).toBe('draft')
  expect((await cancel(tasks[1].id)).body.data.status).toBe('cancelled')
  expect((await generate(tasks[20])).status).toBe(202)
  expect(render).toHaveBeenCalledTimes(1)
})
