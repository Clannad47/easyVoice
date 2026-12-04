import { planDialogue } from '../src/services/dialogue.service'
import { azureTtsEngine } from '../src/tts/engines/azureTts'
import { mingTtsEngine } from '../src/tts/engines/mingTts'
import { openai } from '../src/utils/openai'

const text = '来客：你真的来了！'
const script = {
  version: 1,
  roles: [{ id: 'guest', name: '来客', voice: '灵小柔', engine: 'ming' }],
  lines: [{ roleId: 'guest', text: '你真的来了！', emotion: '高兴', pauseAfterMs: 500 }],
}

function answer(data: object): ChatCompletionResponse {
  return {
    id: 'test', object: 'chat.completion', created: 0, model: 'test',
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(data) } }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  }
}

beforeEach(() => {
  jest.spyOn(mingTtsEngine, 'getVoices').mockResolvedValue([{ id: '灵小柔', name: '灵小柔', language: 'zh' }])
  jest.spyOn(mingTtsEngine, 'getEmotions').mockResolvedValue(['高兴'])
})
afterEach(() => jest.restoreAllMocks())

test('returns an importable script and sends the original text separately from casting instructions', async () => {
  const chat = jest.spyOn(openai, 'createChatCompletion').mockResolvedValue(answer(script))
  await expect(planDialogue(text)).resolves.toEqual(script)
  expect(chat.mock.calls[0][0].messages[1]).toEqual({ role: 'user', content: text })
})

test('rejects invented voices and unavailable emotions instead of changing the performance', async () => {
  const chat = jest.spyOn(openai, 'createChatCompletion')
  chat.mockResolvedValueOnce(answer({ ...script, roles: [{ ...script.roles[0], voice: '不存在' }] }))
  await expect(planDialogue(text)).rejects.toThrow('未提供的音色')
  chat.mockResolvedValueOnce(answer({ ...script, lines: [{ ...script.lines[0], emotion: '悲伤' }] }))
  await expect(planDialogue(text)).rejects.toThrow('不支持的情绪')
})

test('AI may use Azure emotion only when selected voice advertises it', async () => {
  const voice = 'zh-CN-XiaoxiaoNeural'
  jest.spyOn(azureTtsEngine, 'configured', 'get').mockReturnValue(true)
  jest.spyOn(azureTtsEngine, 'getVoices').mockResolvedValue([{ id: voice, name: '晓晓', language: 'zh-CN', emotions: ['惊讶'] }])
  const azure = { ...script, roles: [{ ...script.roles[0], engine: 'azure', voice }], lines: [{ ...script.lines[0], emotion: '惊讶' }] }
  const chat = jest.spyOn(openai, 'createChatCompletion').mockResolvedValueOnce(answer(azure))
  await expect(planDialogue(text)).resolves.toEqual(azure)
  chat.mockResolvedValueOnce(answer({ ...azure, lines: script.lines }))
  await expect(planDialogue(text)).rejects.toThrow('不支持的情绪')
})
