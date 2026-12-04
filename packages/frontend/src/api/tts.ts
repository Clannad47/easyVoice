import axios from 'axios'

const DEV_URL = 'http://localhost:3000/api/v1/tts'
const PROD_URL = import.meta.env.VITE_API_URL || '/api/v1/tts'
const baseURL = import.meta.env.MODE === 'development' ? DEV_URL : PROD_URL

const api = axios.create({
  baseURL: baseURL,
  timeout: 60000,
})

export type DialogueEngine = 'edge' | 'ming' | 'azure'
export const MING_MIN_RATE = -75

export interface DialogueScript {
  version: 1
  roles: {
    id: string
    name: string
    voice: string
    engine?: DialogueEngine
    rate?: number
    pitch?: number
    volume?: number
  }[]
  lines: {
    roleId: string
    text: string
    emotion?: string
    pauseBeforeMs?: number
    pauseAfterMs?: number
  }[]
}

export interface GenerateRequest {
  text: string
  voice?: string
  engine?: 'ming'
  rate?: string
  pitch?: string
  volume?: string
  useLLM?: boolean
  openaiBaseUrl?: string
  openaiKey?: string
  openaiModel?: string
}
export interface TaskRequest {
  id: string
}
export interface TaskResponse {
  success: string
  url: string
  progress: number
  message?: string
}

export interface ResponseWrapper<T> {
  success: boolean
  data?: T
  code: number
  message?: string
}
export interface GenerateResponse {
  audio: string
  file: string
  srt?: string
  size?: number
  id: string
}
export type Voice = {
  Name: string
  cnName?: string
  Gender: string
  ContentCategories: string[]
  VoicePersonalities: string[]
}
export interface Task {
  id: string
  fields: any
  status: string
  progress: number
  message: string
  code?: string | number
  result: any
  createdAt: Date
  updatedAt?: Date
  updateProgress?: (taskId: string, progress: number) => Task | undefined
}
export const getVoiceList = async () => {
  const response = await api.get<ResponseWrapper<Voice[]>>('/voiceList')
  if (response.data?.code !== 200 || !response.data?.success) {
    throw new Error(response.data?.message || '生成语音失败')
  }
  return response.data
}

export interface MingVoiceCatalog {
  voices: { id: string; name: string; language: string }[]
  defaultVoice: string
  emotions: string[]
}

export const getMingVoices = async () => {
  const { data } = await api.get<ResponseWrapper<MingVoiceCatalog>>('/mingVoices', {
    validateStatus: () => true,
  })
  if (!data.success || !data.data) throw new Error(data.message || 'Ming 音色加载失败，请重试。')
  return data.data
}

export interface AzureVoice {
  id: string
  name: string
  language: string
  emotions: string[]
}

export const getAzureVoices = async () => {
  const { data } = await api.get<ResponseWrapper<{ voices: AzureVoice[] }>>('/azureVoices')
  if (!data.data) throw new Error(data.message || 'Microsoft Azure 音色加载失败，请重试。')
  return data.data.voices
}

export interface LlmServerConfig {
  available: boolean
  model: string
  host: string
}
/** Server-side AI config (model + host only; the key never leaves the server). */
export const getLlmConfig = async () => {
  const response = await api.get<ResponseWrapper<LlmServerConfig>>('/llmConfig')
  return response.data?.data ?? { available: false, model: '', host: '' }
}

export const generateTTS = async (data: GenerateRequest, signal?: AbortSignal) => {
  const response = await api.post<ResponseWrapper<GenerateResponse>>('/generate', data, {
    signal,
    timeout: data.engine === 'ming' ? 0 : api.defaults.timeout,
  })
  if (response.data?.code !== 200 || !response.data?.success) {
    throw new Error(response.data?.message || '生成语音失败')
  }
  return response.data
}
export const getTask = async (data: TaskRequest) => {
  const response = await api.get<ResponseWrapper<Task>>(`/task/${data.id}`)
  if (response.data?.code !== 200 || !response.data?.success) {
    throw new Error(response.data?.message || '获取任务')
  }
  return response.data
}
export const createTask = async (data: TaskRequest) => {
  const response = await api.post<ResponseWrapper<Task>>(`/create`, data)
  if (response.data?.code !== 200 || !response.data?.success) {
    throw new Error(response.data?.message || '获取任务')
  }
  return response.data
}

export const createTaskStream = async (data: GenerateRequest, signal?: AbortSignal) => {
  const response = await api.post<ReadableStream | ResponseWrapper<GenerateResponse>>(
    `/createStream`,
    data,
    {
      responseType: 'stream',
      adapter: 'fetch',
      timeout: 0,
      signal,
    }
  )
  const ttsType = response.headers['x-generate-tts-type']
  const contentType = response.headers['content-type']
  const rawFileId = response.headers['x-generate-tts-id'] as string | undefined
  let fileId = rawFileId
  if (rawFileId) {
    try {
      fileId = decodeURIComponent(rawFileId)
    } catch {
      fileId = rawFileId
    }
  }
  if (
    response.status !== 200 ||
    ttsType === 'application/json' ||
    contentType?.includes?.('application/json')
  ) {
    const text = await new Response(response.data as any).text()
    const responseData = JSON.parse(text)
    return responseData
  }
  const warning = response.headers['x-generate-tts-warning'] as string | undefined
  return { stream: response.data as ReadableStream, fileId, warning }
}

interface DialogueProblem {
  message?: string
  errors?: { message: string; path?: (string | number)[] | string }[]
}

function dialogueProblem(problem: DialogueProblem | undefined, fallback: string) {
  const issue = problem?.errors?.[0]
  const path = Array.isArray(issue?.path) ? issue.path.join('.') : issue?.path
  return new Error(issue ? (path ? `${path}：${issue.message}` : issue.message) : problem?.message || fallback)
}

async function prepareDialogue(path: string, payload: unknown, signal: AbortSignal, fallback: string) {
  const response = await api.post<{ data?: DialogueScript } & DialogueProblem>(path, payload, {
    signal,
    validateStatus: () => true,
  })
  if (response.status !== 200 || !response.data?.data) throw dialogueProblem(response.data, fallback)
  return response.data.data
}

export function validateDialogueScript(script: unknown, signal: AbortSignal, mode: 'draft' | 'synthesis' = 'synthesis') {
  return prepareDialogue(mode === 'draft' ? '/dialogue/validate?mode=draft' : '/dialogue/validate', script, signal, '脚本验证失败，请检查 JSON 后重试。')
}

export function planDialogue(text: string, signal: AbortSignal) {
  return prepareDialogue('/dialogue/plan', { text }, signal, 'AI 编排失败，请稍后重试。')
}

async function submitDialogue(path: string, body: DialogueScript | { revision: number }, signal: AbortSignal) {
  const response = await api.post<Blob>(path, body, {
    responseType: 'blob',
    timeout: 0,
    signal,
    validateStatus: () => true,
  })
  if (response.data.type.includes('application/json')) {
    const problem = await new Response(response.data).json() as DialogueProblem
    throw dialogueProblem(problem, '对话生成失败，请稍后重试。')
  }
  if (response.status !== 200) throw new Error('对话生成失败，请稍后重试。')

  const fileId = response.headers['x-generate-tts-id']
  if (typeof fileId !== 'string' || !response.data.size || !/\.mp3$/i.test(fileId)) {
    throw new Error('服务未返回完整的对话音频，请重试。')
  }
  return {
    audio: response.data.type === 'audio/mpeg' ? response.data : response.data.slice(0, response.data.size, 'audio/mpeg'),
    file: decodeURIComponent(fileId),
  }
}

export function generateDialogue(script: DialogueScript, signal: AbortSignal) {
  return submitDialogue('/generateJson', script, signal)
}

export interface DialogueTaskSummary {
  id: string
  title: string
  revision: number
  status: 'draft' | 'generating' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
  message: string | null
  file: string | null
  generatedRevision: number | null
  createdAt: string
  updatedAt: string
}

export interface DialogueTask extends DialogueTaskSummary { script: DialogueScript }

export class DialogueTaskError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

async function requestDialogueTask<T>(method: 'get' | 'post' | 'put', path: string, data?: object) {
  const response = await api.request<{ data?: T } & DialogueProblem>({
    method, url: `/dialogue/tasks${path}`, data, validateStatus: () => true,
  })
  if (response.status < 200 || response.status >= 300 || !response.data.data) {
    throw new DialogueTaskError(response.status, dialogueProblem(response.data, '无法读取或保存台本任务。').message)
  }
  return response.data.data
}

export const listDialogueTasks = () => requestDialogueTask<DialogueTaskSummary[]>('get', '')
export const getDialogueTask = (id: string) => requestDialogueTask<DialogueTask>('get', `/${encodeURIComponent(id)}`)
export const createDialogueTask = (title: string, script: DialogueScript) =>
  requestDialogueTask<DialogueTask>('post', '', { title, script })
export const saveDialogueTask = (id: string, revision: number, title: string, script: DialogueScript) =>
  requestDialogueTask<DialogueTask>('put', `/${encodeURIComponent(id)}`, { revision, title, script })
export async function generateDialogueTask(id: string, revision: number, signal: AbortSignal) {
  const response = await api.post<ReadableStream<Uint8Array>>(
    `/dialogue/tasks/${encodeURIComponent(id)}/generate`, { revision },
    { adapter: 'fetch', responseType: 'stream', timeout: 0, signal, validateStatus: () => true }
  )
  if (response.status !== 200 || response.headers['content-type']?.includes('application/json')) {
    const problem = await new Response(response.data).json() as DialogueProblem
    throw dialogueProblem(problem, '对话生成失败，请稍后重试。')
  }
  await response.data.pipeTo(new WritableStream<Uint8Array>(), { signal })
}

export const downloadFile = (file: string) => `${api.defaults.baseURL}/download/${encodeURIComponent(file)}`
