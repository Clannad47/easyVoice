export const MING_PROSODY_BOUNDS = {
  rate: { min: -75, max: 99 },
  pitch: { min: -99, max: 99 },
  volume: { min: -99, max: 99 },
} as const

type MingProsodyControl = keyof typeof MING_PROSODY_BOUNDS

/** Relative adjustments: rate/volume in percentage points, pitch in Hz from 200 Hz. */
export type MingProsodyInput = Partial<Record<MingProsodyControl, string | number>>

export type MingProsody = Record<MingProsodyControl, number>

function parseControl(control: MingProsodyControl, input: string | number | undefined): number {
  if (input === undefined) return 0
  const isPitch = control === 'pitch'
  const { min, max } = MING_PROSODY_BOUNDS[control]
  let value = input
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return 0
    const match = (isPitch ? /^([+-]?\d+)(?:Hz)?$/i : /^([+-]?\d+)%?$/).exec(text)
    value = match ? Number(match[1]) : NaN
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Ming TTS ${control} 必须是 ${min} 到 ${max} 之间的整数（单位 ${isPitch ? 'Hz' : '%'}）。`)
  }
  return value
}

export function parseMingProsody({ rate, pitch, volume }: MingProsodyInput): MingProsody {
  return {
    rate: parseControl('rate', rate),
    pitch: parseControl('pitch', pitch),
    volume: parseControl('volume', volume),
  }
}
