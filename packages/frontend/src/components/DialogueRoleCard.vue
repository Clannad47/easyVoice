<template>
  <article
    class="role-card"
    :class="{ 'is-disabled': disabled, 'is-playing': auditionState === 'playing' }"
    :style="{ '--role-accent': color.accent, '--role-soft': color.soft, '--role-border': color.border, '--role-text': color.text }"
  >
    <div class="role-header">
      <div class="role-identity">
        <span class="role-avatar" aria-hidden="true">{{ roleInitial(role.name, index) }}</span>
        <div class="role-name-wrap">
          <label :for="`dialogue-role-${role.id}`" class="sr-only">角色名称</label>
          <input
            :id="`dialogue-role-${role.id}`"
            v-model="role.name"
            class="role-name-input"
            type="text"
            maxlength="40"
            :disabled="disabled"
            :placeholder="`角色 ${index + 1}`"
          />
          <div class="role-badges">
            <span class="engine-pill" :data-engine="engine ?? 'edge'">{{ engineShortLabel[engine ?? 'edge'] }}</span>
            <span v-if="inUse" class="usage-pill">{{ lineCount }} 句台词</span>
            <span v-else class="usage-pill is-idle">未使用</span>
          </div>
        </div>
      </div>

      <div class="role-header-actions">
        <button
          type="button"
          class="audition-btn"
          :class="{ 'is-playing': auditionState === 'playing', 'is-loading': auditionState === 'loading' }"
          :disabled="disabled || !role.voice || !!voiceProblem"
          :aria-label="auditionState === 'playing' ? `停止试听 ${displayName}` : `试听角色 ${displayName} 的音色`"
          :title="!role.voice ? '请先选择音色' : voiceProblem ? '当前音色不可用' : '试听当前音色与韵律'"
          @click="emit('audition', role)"
        >
          <Loader2 v-if="auditionState === 'loading'" :size="15" class="spin" aria-hidden="true" />
          <Square v-else-if="auditionState === 'playing'" :size="13" aria-hidden="true" />
          <Volume2 v-else :size="15" aria-hidden="true" />
          <span>{{ auditionState === 'loading' ? '合成中' : auditionState === 'playing' ? '停止' : '试听' }}</span>
        </button>

        <button
          type="button"
          class="icon-danger-btn"
          :aria-label="`删除角色 ${displayName}`"
          :disabled="disabled || !canDelete"
          :title="deleteTitle"
          @click="emit('remove', role.id)"
        >
          <Trash2 :size="15" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div class="voice-field">
      <div class="field-top">
        <label :for="`dialogue-voice-${role.id}`">音色选择</label>
        <span v-if="loadingVoices" class="loading-tag">音色加载中…</span>
      </div>
      <el-select-v2
        :id="`dialogue-voice-${role.id}`"
        :model-value="voiceKey"
        :options="voiceOptions"
        :loading="loadingVoices"
        :aria-describedby="voiceProblem ? `dialogue-voice-problem-${role.id}` : undefined"
        :disabled="disabled || (!voiceOptions.length && loadingVoices)"
        filterable
        :placeholder="loadingVoices ? '正在加载音色列表…' : voiceOptions.length ? '搜索或选择音色' : '暂无可用音色'"
        @update:model-value="emit('selectVoice', role, $event)"
      />
    </div>

    <div v-if="voiceProblem" class="setting-problem">
      <p :id="`dialogue-voice-problem-${role.id}`" class="error" role="alert">{{ voiceProblem }}</p>
      <el-button class="ev-ghost" size="small" native-type="button" :disabled="disabled" @click="role.voice = ''">清除音色</el-button>
    </div>

    <div class="prosody-section">
      <button
        type="button"
        class="prosody-toggle"
        :aria-expanded="prosodyOpen"
        @click="prosodyOpen = !prosodyOpen"
      >
        <span class="prosody-toggle-label">
          <SlidersHorizontal :size="14" aria-hidden="true" />
          <span>语速 / 音调 / 音量</span>
        </span>
        <span class="prosody-summary">
          <span v-if="hasCustomProsody" class="prosody-tags">
            <span v-if="numVal(role.rate) !== 0" class="prosody-chip">速 {{ formatSigned(role.rate, '%') }}</span>
            <span v-if="numVal(role.pitch) !== 0" class="prosody-chip">调 {{ formatSigned(role.pitch, 'Hz') }}</span>
            <span v-if="numVal(role.volume) !== 0" class="prosody-chip">量 {{ formatSigned(role.volume, '%') }}</span>
          </span>
          <span v-else class="prosody-default-hint">默认</span>
          <ChevronDown :size="15" class="chevron" :class="{ 'is-open': prosodyOpen }" aria-hidden="true" />
        </span>
      </button>

      <div v-show="prosodyOpen" class="prosody-body">
        <div class="preset-row" role="group" aria-label="韵律快捷预设">
          <button
            v-for="preset in PROSODY_PRESETS"
            :key="preset.id"
            type="button"
            class="preset-chip"
            :class="{ 'is-active': isPresetActive(preset) }"
            :disabled="disabled"
            @click="applyPreset(preset)"
          >
            {{ preset.label }}
          </button>
        </div>

        <div class="sliders-grid">
          <div class="slider-row">
            <div class="slider-head">
              <label :for="`role-rate-${role.id}`">语速</label>
              <span class="slider-val">{{ formatSigned(role.rate, '%') }}</span>
            </div>
            <div class="slider-control">
              <el-slider
                :model-value="numVal(role.rate)"
                :min="rateMin"
                :max="99"
                :step="1"
                :disabled="disabled"
                :show-tooltip="false"
                @update:model-value="role.rate = Number($event)"
              />
              <input
                :id="`role-rate-${role.id}`"
                v-model.number="role.rate"
                class="mini-num"
                type="number"
                :min="rateMin"
                max="99"
                step="1"
                :disabled="disabled"
                aria-label="语速百分比"
              />
            </div>
          </div>

          <div class="slider-row">
            <div class="slider-head">
              <label :for="`role-pitch-${role.id}`">音调</label>
              <span class="slider-val">{{ formatSigned(role.pitch, ' Hz') }}</span>
            </div>
            <div class="slider-control">
              <el-slider
                :model-value="numVal(role.pitch)"
                :min="-99"
                :max="99"
                :step="1"
                :disabled="disabled"
                :show-tooltip="false"
                @update:model-value="role.pitch = Number($event)"
              />
              <input
                :id="`role-pitch-${role.id}`"
                v-model.number="role.pitch"
                class="mini-num"
                type="number"
                min="-99"
                max="99"
                step="1"
                :disabled="disabled"
                aria-label="音调赫兹"
              />
            </div>
          </div>

          <div class="slider-row">
            <div class="slider-head">
              <label :for="`role-volume-${role.id}`">音量</label>
              <span class="slider-val">{{ formatSigned(role.volume, '%') }}</span>
            </div>
            <div class="slider-control">
              <el-slider
                :model-value="numVal(role.volume)"
                :min="-99"
                :max="99"
                :step="1"
                :disabled="disabled"
                :show-tooltip="false"
                @update:model-value="role.volume = Number($event)"
              />
              <input
                :id="`role-volume-${role.id}`"
                v-model.number="role.volume"
                class="mini-num"
                type="number"
                min="-99"
                max="99"
                step="1"
                :disabled="disabled"
                aria-label="音量百分比"
              />
            </div>
          </div>
        </div>

        <div class="prosody-footer">
          <p v-if="engine === 'ming'" class="hint">Ming 在合成后调整语速、音调和音量，可与情绪共用（音调以 200 Hz 为参考）。</p>
          <span v-else />
          <button
            v-if="hasCustomProsody"
            type="button"
            class="reset-link"
            :disabled="disabled"
            @click="resetProsody"
          >
            <RotateCcw :size="13" aria-hidden="true" />重置韵律
          </button>
        </div>
      </div>
    </div>

    <div v-if="mingRateTooLow" class="setting-problem">
      <p class="error" role="alert">已保留语速 {{ role.rate }}%；Ming 最低为 {{ minMingRate }}%。请调整后再生成。</p>
      <el-button class="ev-ghost" size="small" native-type="button" :disabled="disabled" @click="role.rate = 0">重置语速</el-button>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, Loader2, RotateCcw, SlidersHorizontal, Square, Trash2, Volume2 } from 'lucide-vue-next'
import { MING_MIN_RATE, type DialogueEngine } from '@/api/tts'
import { dialogueRoleEngine, dialogueRoleRateMin, type DialogueRole } from '@/utils/dialogue'
import { formatSigned, PROSODY_PRESETS, roleInitial, type ProsodyPreset, type RoleColorTheme } from '@/utils/dialogueStudio'

export interface VoiceSelectOption {
  label: string
  value: string
  engine: DialogueEngine
  voice: string
  emotions?: string[]
  disabled?: boolean
}

const props = defineProps<{
  role: DialogueRole
  index: number
  color: RoleColorTheme
  voiceKey: string
  voiceOptions: VoiceSelectOption[]
  loadingVoices: boolean
  voiceProblem?: string
  lineCount: number
  canDelete: boolean
  disabled: boolean
  auditionState: 'idle' | 'loading' | 'playing'
}>()

const emit = defineEmits<{
  selectVoice: [role: DialogueRole, value: string]
  remove: [id: DialogueRole['id']]
  audition: [role: DialogueRole]
}>()

const prosodyOpen = ref(false)
const minMingRate = MING_MIN_RATE
const engineShortLabel: Record<DialogueEngine, string> = {
  edge: 'Edge',
  ming: 'Ming 本地',
  azure: 'Azure',
}

const displayName = computed(() => props.role.name.trim() || `角色 ${props.index + 1}`)
const engine = computed(() => dialogueRoleEngine(props.role))
const rateMin = computed(() => dialogueRoleRateMin(props.role))
const inUse = computed(() => props.lineCount > 0)
const deleteTitle = computed(() => {
  if (props.lineCount > 0) return '该角色仍有台词，请改派或删除关联台词后再删除角色'
  if (!props.canDelete) return '至少需要保留一个角色'
  return `删除角色 ${displayName.value}`
})
const mingRateTooLow = computed(
  () => engine.value === 'ming' && typeof props.role.rate === 'number' && props.role.rate < MING_MIN_RATE
)

const numVal = (v: number | '' | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const hasCustomProsody = computed(
  () => numVal(props.role.rate) !== 0 || numVal(props.role.pitch) !== 0 || numVal(props.role.volume) !== 0
)

function isPresetActive(preset: ProsodyPreset) {
  return (
    numVal(props.role.rate) === preset.rate &&
    numVal(props.role.pitch) === preset.pitch &&
    numVal(props.role.volume) === preset.volume
  )
}

function applyPreset(preset: ProsodyPreset) {
  props.role.rate = Math.max(rateMin.value, preset.rate)
  props.role.pitch = preset.pitch
  props.role.volume = preset.volume
}

function resetProsody() {
  props.role.rate = 0
  props.role.pitch = 0
  props.role.volume = 0
}
</script>

<style scoped lang="less">
.role-card {
  position: relative;
  display: grid;
  gap: 12px;
  padding: 14px;
  background: #ffffff;
  border: 1px solid #e6e8ef;
  border-left: 4px solid var(--role-accent);
  border-radius: 12px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}
.role-card:hover:not(.is-disabled) {
  border-color: var(--role-border);
  border-left-color: var(--role-accent);
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.06);
}
.role-card.is-playing {
  box-shadow: 0 0 0 2px var(--role-border), 0 6px 16px rgba(15, 23, 42, 0.08);
}

.role-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.role-identity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}
.role-avatar {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 15px;
  color: #fff;
  background: var(--role-accent);
  box-shadow: 0 2px 6px var(--role-border);
}
.role-name-wrap {
  display: grid;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.role-name-input {
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 2px 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--ev-text);
  background: #f8f9fc;
  border: 1px solid transparent;
  border-radius: 7px;
  transition: background-color 0.15s, border-color 0.15s;
}
.role-name-input:hover:not(:disabled) {
  background: #f1f3f9;
}
.role-name-input:focus {
  outline: none;
  background: #fff;
  border-color: var(--role-accent);
}
.role-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.engine-pill,
.usage-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
}
.engine-pill {
  background: var(--role-soft);
  color: var(--role-text);
}
.usage-pill {
  background: #f1f5f9;
  color: #475569;
}
.usage-pill.is-idle {
  color: #94a3b8;
}

.role-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.audition-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--role-border);
  border-radius: 8px;
  background: var(--role-soft);
  color: var(--role-text);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s, transform 0.12s;
}
.audition-btn:hover:not(:disabled) {
  background: var(--role-accent);
  border-color: var(--role-accent);
  color: #fff;
}
.audition-btn.is-playing {
  background: var(--role-accent);
  border-color: var(--role-accent);
  color: #fff;
}
.audition-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.icon-danger-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  transition: color 0.15s, background-color 0.15s;
}
.icon-danger-btn:hover:not(:disabled) {
  color: var(--ev-danger);
  background: #fef2f2;
}
.icon-danger-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.voice-field {
  display: grid;
  gap: 5px;
}
.field-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 500;
  color: #64748b;
}
.loading-tag {
  color: var(--ev-accent);
  font-weight: 500;
}

.prosody-section {
  border-top: 1px dashed #e2e8f0;
  padding-top: 8px;
}
.prosody-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 34px;
  padding: 4px 6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #475569;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s;
}
.prosody-toggle:hover {
  background: #f8fafc;
}
.prosody-toggle-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.prosody-summary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.prosody-tags {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
}
.prosody-chip {
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--role-soft);
  color: var(--role-text);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.prosody-default-hint {
  font-size: 12px;
  color: #94a3b8;
}
.chevron {
  color: #94a3b8;
  transition: transform 0.2s ease;
}
.chevron.is-open {
  transform: rotate(180deg);
}

.prosody-body {
  display: grid;
  gap: 12px;
  padding: 10px 6px 2px;
}
.preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.preset-chip {
  padding: 4px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: #f8fafc;
  color: #475569;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}
.preset-chip:hover:not(:disabled) {
  border-color: var(--role-accent);
  color: var(--role-text);
}
.preset-chip.is-active {
  background: var(--role-accent);
  border-color: var(--role-accent);
  color: #fff;
}
.preset-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.sliders-grid {
  display: grid;
  gap: 10px;
}
.slider-row {
  display: grid;
  gap: 2px;
}
.slider-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #475569;
}
.slider-val {
  font-weight: 600;
  color: var(--ev-text);
  font-variant-numeric: tabular-nums;
}
.slider-control {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 62px;
  align-items: center;
  gap: 12px;
}
.mini-num {
  width: 62px;
  height: 30px;
  padding: 2px 6px;
  text-align: center;
  font: inherit;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ev-text);
  background: #f8fafc;
  border: 1px solid #dbe0ea;
  border-radius: 6px;
}
.mini-num:focus {
  outline: none;
  border-color: var(--role-accent);
  background: #fff;
}
.prosody-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.hint {
  margin: 0;
  font-size: 12px;
  color: #64748b;
}
.reset-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.reset-link:hover:not(:disabled) {
  background: #f1f5f9;
  color: var(--ev-text);
}

.setting-problem {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.error {
  margin: 0;
  font-size: 13px;
  color: var(--ev-danger);
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}
.spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 767px) {
  .audition-btn,
  .icon-danger-btn,
  .prosody-toggle {
    min-height: 40px;
  }
}
</style>
