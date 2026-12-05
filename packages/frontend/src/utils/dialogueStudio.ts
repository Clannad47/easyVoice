export interface RoleColorTheme {
  accent: string
  soft: string
  border: string
  text: string
}

export const ROLE_COLORS: RoleColorTheme[] = [
  { accent: '#5e6ad2', soft: 'rgba(94, 106, 210, 0.10)', border: 'rgba(94, 106, 210, 0.30)', text: '#434eb8' },
  { accent: '#e05d44', soft: 'rgba(224, 93, 68, 0.10)', border: 'rgba(224, 93, 68, 0.30)', text: '#c2412b' },
  { accent: '#0d9488', soft: 'rgba(13, 148, 136, 0.10)', border: 'rgba(13, 148, 136, 0.30)', text: '#0f766e' },
  { accent: '#d97706', soft: 'rgba(217, 119, 6, 0.10)', border: 'rgba(217, 119, 6, 0.30)', text: '#b45309' },
  { accent: '#7c3aed', soft: 'rgba(124, 58, 237, 0.10)', border: 'rgba(124, 58, 237, 0.30)', text: '#6d28d9' },
  { accent: '#db2777', soft: 'rgba(219, 39, 119, 0.10)', border: 'rgba(219, 39, 119, 0.30)', text: '#be185d' },
]

export function getRoleColor(index: number): RoleColorTheme {
  return ROLE_COLORS[Math.abs(index) % ROLE_COLORS.length]
}

export interface ProsodyPreset {
  id: string
  label: string
  rate: number
  pitch: number
  volume: number
}

export const PROSODY_PRESETS: ProsodyPreset[] = [
  { id: 'default', label: '自然默认', rate: 0, pitch: 0, volume: 0 },
  { id: 'lively', label: '活力明快', rate: 15, pitch: 8, volume: 5 },
  { id: 'calm', label: '沉稳叙事', rate: -12, pitch: -8, volume: 0 },
  { id: 'gentle', label: '温和轻柔', rate: -6, pitch: 4, volume: -10 },
  { id: 'energetic', label: '激昂播报', rate: 10, pitch: 12, volume: 12 },
]

export const PAUSE_PRESETS = [0, 0.3, 0.5, 1, 2] as const

export function formatSigned(value: number | '' | undefined, unit: string): string {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : 0
  if (num > 0) return `+${num}${unit}`
  return `${num}${unit}`
}

export function roleInitial(name: string, index: number): string {
  const trimmed = name.trim()
  if (trimmed) return trimmed.slice(0, 1).toUpperCase()
  return String.fromCharCode(65 + (index % 26))
}
