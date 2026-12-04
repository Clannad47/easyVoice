import express from 'express'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { AUDIO_DIR } from '../src/config'
import ttsRoutes from '../src/routes/tts.route'
import { azureTtsEngine } from '../src/tts/engines/azureTts'
import { mp3DurationMs, silentMp3 } from '../src/utils/mp3'

test('POST generateJson streams Azure audio with aligned subtitles and explicit pauses', async () => {
  const voice = 'zh-CN-XiaoxiaoNeural'
  const catalog = jest.spyOn(azureTtsEngine, 'getVoices').mockResolvedValue([
    { id: voice, name: '晓晓', language: 'zh-CN', emotions: ['高兴'] },
  ])
  const source = silentMp3(480)
  const synthesize = jest.spyOn(azureTtsEngine, 'synthesizeSegment').mockResolvedValue({
    audio: source.buffer, durationMs: source.durationMs,
  })
  const app = express().use(express.json()).use('/api/v1/tts', ttsRoutes)
  const server = app.listen(0, '127.0.0.1')
  let file: string | undefined
  try {
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/tts/generateJson`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 1,
        roles: [{ id: 'host', name: '主人', engine: 'azure', voice, rate: 30, pitch: -12, volume: -15 }],
        lines: [{ roleId: 'host', text: '你真的来了！', emotion: '高兴', pauseBeforeMs: 240, pauseAfterMs: 480 }],
      }),
    })
    const id = res.headers.get('x-generate-tts-id')
    if (id) file = decodeURIComponent(id)
    expect(res.status).toBe(200)
    expect(mp3DurationMs(Buffer.from(await res.arrayBuffer()))).toBe(1200)
    expect(file).toMatch(/\.mp3$/)
    const srt = await readFile(join(AUDIO_DIR, file!.replace(/\.mp3$/, '.srt')), 'utf8')
    expect(srt).toContain('00:00:00,240 --> 00:00:00,720\n你真的来了！')
    expect(synthesize).toHaveBeenCalledWith('你真的来了！', expect.objectContaining({
      voice, emotion: '高兴', rate: '+30%', pitch: '-12Hz', volume: '-15%',
    }))
  } finally {
    const closed = once(server, 'close')
    server.close()
    await closed
    synthesize.mockRestore()
    catalog.mockRestore()
    if (file) {
      await Promise.all([file, file.replace(/\.mp3$/, '.srt')].map((name) => rm(join(AUDIO_DIR, name), { force: true })))
    }
  }
})
