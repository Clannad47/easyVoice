import fs from 'node:fs/promises'
import { mingTtsEngine } from '../tts/engines/mingTts'
import { toSegmentDoc } from '../utils/subtitle'

export async function synthesizeMingSegment(
  { text, voice }: { text: string; voice: string },
  subtitlePath: string,
  signal?: AbortSignal
): Promise<Buffer> {
  const { audio, durationMs } = await mingTtsEngine.synthesizeSegment(text, voice, signal)
  signal?.throwIfAborted()
  const cue = { part: text, start: 0, end: durationMs, kind: 'segment' as const }
  await fs.writeFile(subtitlePath, JSON.stringify(toSegmentDoc([cue], durationMs)), { signal })
  return audio
}
