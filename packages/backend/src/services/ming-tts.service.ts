import fs from 'node:fs/promises'
import { mingTtsEngine } from '../tts/engines/mingTts'
import { toSegmentDoc } from '../utils/subtitle'

export async function synthesizeMingSegment(
  { text, voice, emotion }: { text: string; voice: string; emotion?: string },
  subtitlePath: string,
  signal?: AbortSignal,
  referenceByVoice?: Map<string, string>
): Promise<Buffer> {
  const { audio, durationMs } = await mingTtsEngine.synthesizeSegment(text, { voice, emotion, signal, referenceByVoice })
  signal?.throwIfAborted()
  const cue = { part: text, start: 0, end: durationMs, kind: 'segment' as const }
  await fs.writeFile(subtitlePath, JSON.stringify(toSegmentDoc([cue], durationMs)), { signal })
  return audio
}
