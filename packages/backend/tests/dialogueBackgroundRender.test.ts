import { mkdtempSync, rmSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { azureTtsEngine } from '../src/tts/engines/azureTts'
import { renderDialogueFile } from '../src/services/tts.stream.service'
import { mp3DurationMs, silentMp3 } from '../src/utils/mp3'

jest.mock('../src/config', () => ({
  ...jest.requireActual('../src/config'),
  AUDIO_DIR: mkdtempSync(join(tmpdir(), 'dialogue-background-')),
}))

const { AUDIO_DIR } = jest.requireMock<{ AUDIO_DIR: string }>('../src/config')
const lines = [{ engine: 'azure' as const, voice: 'zh-CN-XiaoxiaoNeural', text: '后台生成正常。',
  rate: '', volume: '', pitch: '', pauseBeforeMs: 240 }]

afterEach(() => jest.restoreAllMocks())
afterAll(() => rmSync(AUDIO_DIR, { recursive: true, force: true }))

test('publishes the MP3 and its matching SRT before reporting completion', async () => {
  const { buffer: audio, durationMs } = silentMp3(480)
  jest.spyOn(azureTtsEngine, 'synthesizeSegment').mockResolvedValue({ audio, durationMs })
  const result = await renderDialogueFile(lines, new AbortController().signal)
  expect(result.status).toBe('completed')
  if (result.status !== 'completed') return
  const srt = result.file.replace(/\.mp3$/, '.srt')
  expect(mp3DurationMs(await readFile(join(AUDIO_DIR, result.file)))).toBe(720)
  expect(await readFile(join(AUDIO_DIR, srt), 'utf8')).toContain('00:00:00,240 --> 00:00:00,720\n后台生成正常。')
  expect((await readdir(AUDIO_DIR)).filter((name) => name.startsWith('.render-'))).toEqual([])
})

test('cancelling after initial silence discards the staged output', async () => {
  const before = await readdir(AUDIO_DIR)
  const controller = new AbortController()
  jest.spyOn(azureTtsEngine, 'synthesizeSegment').mockImplementation(async (_text, { signal }) => {
    controller.abort()
    signal?.throwIfAborted()
    throw new Error('Synthesis was not cancelled')
  })
  await expect(renderDialogueFile(lines, controller.signal)).resolves.toMatchObject({ status: 'cancelled' })
  expect(await readdir(AUDIO_DIR)).toEqual(before)
})
