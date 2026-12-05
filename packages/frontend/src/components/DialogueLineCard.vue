<template>
  <article
    class="line-card"
    :class="{ 'is-disabled': disabled, 'is-playing': auditionState === 'playing' }"
    :style="{ '--role-accent': color.accent, '--role-soft': color.soft, '--role-border': color.border, '--role-text': color.text }"
  >
    <header class="line-header">
      <div class="line-meta-left">
        <span class="line-num">#{{ String(index + 1).padStart(2, '0') }}</span>

        <div v-if="roles.length <= 5" class="speaker-pills" role="radiogroup" :aria-label="`第 ${index + 1} 句说话角色`">
          <button
            v-for="(role, rIndex) in roles"
            :key="role.id"
            type="button"
            role="radio"
            class="speaker-pill"
            :aria-checked="line.roleId === role.id"
            :class="{ 'is-active': line.roleId === role.id }"
            :style="{ '--pill-accent': getRoleColor(rIndex).accent, '--pill-soft': getRoleColor(rIndex).soft }"
            :disabled="disabled"
            @click="line.roleId = role.id"
          >
            <span class="pill-dot" aria-hidden="true" />
            <span class="pill-name">{{ role.name.trim() || `角色 ${rIndex + 1}` }}</span>
          </button>
        </div>

        <label v-else class="speaker-select-wrap">
          <span class="sr-only">说话角色</span>
          <select v-model="line.roleId" class="speaker-select" :disabled="disabled">
            <option v-for="(role, rIndex) in roles" :key="role.id" :value="role.id">
              {{ role.name.trim() || `角色 ${rIndex + 1}` }}
            </option>
          </select>
        </label>
      </div>

      <div class="line-header-actions">
        <button
          type="button"
          class="audition-btn"
          :class="{ 'is-playing': auditionState === 'playing', 'is-loading': auditionState === 'loading' }"
          :disabled="disabled || !canAudition"
          :title="!line.text.trim() ? '请先输入台词内容' : !hasVoice ? '请先为该角色选择音色' : '试听这一句'"
          :aria-label="auditionState === 'playing' ? `停止试听第 ${index + 1} 句` : `试听第 ${index + 1} 句`"
          @click="emit('audition', line)"
        >
          <Loader2 v-if="auditionState === 'loading'" :size="14" class="spin" aria-hidden="true" />
          <Square v-else-if="auditionState === 'playing'" :size="12" aria-hidden="true" />
          <Play v-else :size="14" aria-hidden="true" />
          <span>{{ auditionState === 'loading' ? '合成中' : auditionState === 'playing' ? '停止' : '试听此句' }}</span>
        </button>
      </div>
    </header>

    <div v-if="emotionInfo?.options?.length || emotionInfo?.problem" class="emotion-bar">
      <span class="bar-label">情绪表达</span>
      <div v-if="emotionInfo?.options?.length" class="emotion-chips" role="group" aria-label="情绪选择">
        <button
          type="button"
          class="emotion-chip"
          :class="{ 'is-active': !line.emotion || line.emotion === emotionInfo.neutral }"
          :disabled="disabled"
          @click="line.emotion = emotionInfo.neutral"
        >
          默认
        </button>
        <button
          v-for="emo in emotionInfo.options"
          :key="emo"
          type="button"
          class="emotion-chip"
          :class="{ 'is-active': line.emotion === emo }"
          :disabled="disabled"
          @click="line.emotion = emo"
        >
          {{ emo }}
        </button>
      </div>
      <div v-if="emotionInfo?.problem" class="setting-problem">
        <p :id="`dialogue-emotion-${line.id}`" class="error" role="alert">{{ emotionInfo.problem }}</p>
        <el-button class="ev-ghost" size="small" native-type="button" :disabled="disabled" @click="line.emotion = undefined">重置情绪</el-button>
      </div>
    </div>

    <div class="text-editor-wrap">
      <label :for="`dialogue-line-${line.id}`" class="sr-only">第 {{ index + 1 }} 句台词内容</label>
      <textarea
        :id="`dialogue-line-${line.id}`"
        ref="textareaRef"
        v-model="line.text"
        class="line-textarea"
        rows="3"
        required
        :disabled="disabled"
        placeholder="输入台词内容… 可点击下方按钮在光标处插入句内停顿"
      />
      <div class="text-toolbar">
        <div class="inline-pause-tools">
          <span class="tool-label"><Timer :size="13" aria-hidden="true" />插入句内停顿：</span>
          <button
            v-for="sec in [0.5, 1, 2]"
            :key="sec"
            type="button"
            class="mini-tool-btn"
            :disabled="disabled"
            @click="insertInlinePause(sec)"
          >
            +{{ sec }}s
          </button>
        </div>
        <span class="char-count">{{ line.text.length }} 字</span>
      </div>
    </div>

    <div class="timing-panel">
      <div class="timing-group">
        <div class="timing-head">
          <label :for="`line-pause-before-${line.id}`">句前停顿</label>
          <span class="timing-val">{{ formatPause(line.pauseBeforeSeconds) }}</span>
        </div>
        <div class="timing-controls">
          <div class="pause-chips">
            <button
              v-for="sec in PAUSE_PRESETS"
              :key="`before-${sec}`"
              type="button"
              class="pause-chip"
              :class="{ 'is-active': pauseNum(line.pauseBeforeSeconds) === sec }"
              :disabled="disabled"
              @click="line.pauseBeforeSeconds = sec"
            >
              {{ sec === 0 ? '无' : `${sec}s` }}
            </button>
          </div>
          <div class="pause-slider-row">
            <el-slider
              :model-value="Math.min(5, pauseNum(line.pauseBeforeSeconds))"
              :min="0"
              :max="5"
              :step="0.1"
              :disabled="disabled"
              :show-tooltip="false"
              @update:model-value="line.pauseBeforeSeconds = Number($event)"
            />
            <input
              :id="`line-pause-before-${line.id}`"
              v-model.number="line.pauseBeforeSeconds"
              class="pause-input"
              type="number"
              min="0"
              max="30"
              step="0.1"
              inputmode="decimal"
              :disabled="disabled"
              aria-label="句前停顿秒数"
            />
          </div>
        </div>
      </div>

      <div class="timing-group">
        <div class="timing-head">
          <label :for="`line-pause-after-${line.id}`">句后停顿</label>
          <span class="timing-val">{{ formatPause(line.pauseSeconds) }}</span>
        </div>
        <div class="timing-controls">
          <div class="pause-chips">
            <button
              v-for="sec in PAUSE_PRESETS"
              :key="`after-${sec}`"
              type="button"
              class="pause-chip"
              :class="{ 'is-active': pauseNum(line.pauseSeconds) === sec }"
              :disabled="disabled"
              @click="line.pauseSeconds = sec"
            >
              {{ sec === 0 ? '无' : `${sec}s` }}
            </button>
          </div>
          <div class="pause-slider-row">
            <el-slider
              :model-value="Math.min(5, pauseNum(line.pauseSeconds))"
              :min="0"
              :max="5"
              :step="0.1"
              :disabled="disabled"
              :show-tooltip="false"
              @update:model-value="line.pauseSeconds = Number($event)"
            />
            <input
              :id="`line-pause-after-${line.id}`"
              v-model.number="line.pauseSeconds"
              class="pause-input"
              type="number"
              min="0"
              max="30"
              step="0.1"
              inputmode="decimal"
              :disabled="disabled"
              aria-label="句后停顿秒数"
            />
          </div>
        </div>
      </div>
    </div>

    <footer class="line-footer">
      <div class="footer-left">
        <button
          type="button"
          class="action-btn"
          :disabled="disabled"
          title="在此句下方插入新台词"
          @click="emit('insertAfter', index)"
        >
          <CornerDownRight :size="14" aria-hidden="true" /><span>下方插入</span>
        </button>
        <button
          type="button"
          class="action-btn"
          :disabled="disabled"
          title="复制此句到下方"
          @click="emit('duplicate', index)"
        >
          <Copy :size="14" aria-hidden="true" /><span>复制</span>
        </button>
      </div>

      <div class="footer-right">
        <button
          type="button"
          class="action-btn"
          :aria-label="`上移第 ${index + 1} 句`"
          :disabled="disabled || index === 0"
          @click="emit('move', index, -1)"
        >
          <ArrowUp :size="14" aria-hidden="true" /><span>上移</span>
        </button>
        <button
          type="button"
          class="action-btn"
          :aria-label="`下移第 ${index + 1} 句`"
          :disabled="disabled || index === totalLines - 1"
          @click="emit('move', index, 1)"
        >
          <ArrowDown :size="14" aria-hidden="true" /><span>下移</span>
        </button>
        <button
          type="button"
          class="action-btn is-danger"
          :aria-label="`删除第 ${index + 1} 句`"
          :disabled="disabled || totalLines === 1"
          @click="emit('remove', index)"
        >
          <Trash2 :size="14" aria-hidden="true" /><span>删除</span>
        </button>
      </div>
    </footer>
  </article>
</template>

<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { ArrowDown, ArrowUp, Copy, CornerDownRight, Loader2, Play, Square, Timer, Trash2 } from 'lucide-vue-next'
import type { DialogueLine, DialogueRole } from '@/utils/dialogue'
import { getRoleColor, PAUSE_PRESETS, type RoleColorTheme } from '@/utils/dialogueStudio'

export interface LineEmotionInfo {
  options?: string[]
  neutral?: string
  problem?: string
}

const props = defineProps<{
  line: DialogueLine
  index: number
  totalLines: number
  roles: DialogueRole[]
  color: RoleColorTheme
  emotionInfo?: LineEmotionInfo
  hasVoice: boolean
  canAudition: boolean
  auditionState: 'idle' | 'loading' | 'playing'
  disabled: boolean
}>()

const emit = defineEmits<{
  move: [index: number, direction: -1 | 1]
  remove: [index: number]
  insertAfter: [index: number]
  duplicate: [index: number]
  audition: [line: DialogueLine]
}>()

const textareaRef = ref<HTMLTextAreaElement>()

const pauseNum = (v: number | '' | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const formatPause = (v: number | '' | undefined) => {
  const num = pauseNum(v)
  return num === 0 ? '无停顿' : `${Number(num.toFixed(3))} 秒`
}

async function insertInlinePause(seconds: number) {
  const token = `(((停顿${seconds}秒)))`
  const el = textareaRef.value
  const text = props.line.text || ''
  if (!el || typeof el.selectionStart !== 'number') {
    props.line.text = text + token
    return
  }
  const start = el.selectionStart
  const end = el.selectionEnd ?? start
  props.line.text = text.slice(0, start) + token + text.slice(end)
  await nextTick()
  const nextPos = start + token.length
  el.focus()
  el.setSelectionRange(nextPos, nextPos)
}
</script>

<style scoped lang="less">
.line-card {
  display: grid;
  gap: 12px;
  padding: 14px 16px;
  background: #ffffff;
  border: 1px solid #e6e8ef;
  border-left: 4px solid var(--role-accent);
  border-radius: 12px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}
.line-card:hover:not(.is-disabled) {
  border-color: var(--role-border);
  border-left-color: var(--role-accent);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.06);
}
.line-card.is-playing {
  box-shadow: 0 0 0 2px var(--role-border), 0 6px 18px rgba(15, 23, 42, 0.08);
}

.line-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}
.line-meta-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
.line-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 8px;
  border-radius: 7px;
  background: #f1f5f9;
  color: #475569;
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.speaker-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.speaker-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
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
.speaker-pill:hover:not(:disabled) {
  border-color: var(--pill-accent);
  color: var(--ev-text);
}
.speaker-pill.is-active {
  background: var(--pill-soft);
  border-color: var(--pill-accent);
  color: var(--ev-text);
  font-weight: 600;
}
.pill-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--pill-accent);
}
.speaker-select {
  height: 32px;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid #dbe0ea;
  background: #f8fafc;
  font: inherit;
  font-size: 13px;
  color: var(--ev-text);
}

.audition-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px;
  border: 1px solid var(--role-border);
  border-radius: 8px;
  background: var(--role-soft);
  color: var(--role-text);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}
.audition-btn:hover:not(:disabled),
.audition-btn.is-playing {
  background: var(--role-accent);
  border-color: var(--role-accent);
  color: #fff;
}
.audition-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.emotion-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 9px;
  background: #f8fafc;
  border: 1px solid #eef2f6;
}
.bar-label {
  font-size: 12px;
  font-weight: 600;
  color: #64748b;
}
.emotion-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.emotion-chip {
  padding: 3px 9px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: #fff;
  color: #475569;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s ease;
}
.emotion-chip:hover:not(:disabled) {
  border-color: var(--role-accent);
  color: var(--role-text);
}
.emotion-chip.is-active {
  background: var(--role-accent);
  border-color: var(--role-accent);
  color: #fff;
  font-weight: 600;
}

.text-editor-wrap {
  display: grid;
  gap: 6px;
}
.line-textarea {
  width: 100%;
  min-width: 0;
  padding: 10px 12px;
  font: inherit;
  font-size: 15px;
  line-height: 1.55;
  color: var(--ev-text);
  background: #fbfcfe;
  border: 1px solid #dbe0ea;
  border-radius: 9px;
  resize: vertical;
  transition: border-color 0.15s, background-color 0.15s, box-shadow 0.15s;
}
.line-textarea:focus {
  outline: none;
  background: #fff;
  border-color: var(--role-accent);
  box-shadow: 0 0 0 3px var(--role-soft);
}
.line-textarea:disabled {
  background: #f1f5f9;
}
.text-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.inline-pause-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}
.tool-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: #64748b;
}
.mini-tool-btn {
  padding: 2px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #f8fafc;
  color: #475569;
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}
.mini-tool-btn:hover:not(:disabled) {
  border-color: var(--role-accent);
  background: var(--role-soft);
  color: var(--role-text);
}
.char-count {
  font-size: 12px;
  color: #94a3b8;
  font-variant-numeric: tabular-nums;
}

.timing-panel {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  padding: 10px 12px;
  background: #f8fafc;
  border: 1px solid #eef2f6;
  border-radius: 9px;
}
@media (max-width: 640px) {
  .timing-panel {
    grid-template-columns: minmax(0, 1fr);
  }
}
.timing-group {
  display: grid;
  gap: 6px;
}
.timing-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #475569;
  font-weight: 500;
}
.timing-val {
  font-weight: 600;
  color: var(--ev-text);
  font-variant-numeric: tabular-nums;
}
.timing-controls {
  display: grid;
  gap: 6px;
}
.pause-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.pause-chip {
  padding: 2px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  color: #64748b;
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}
.pause-chip:hover:not(:disabled) {
  border-color: var(--role-accent);
  color: var(--role-text);
}
.pause-chip.is-active {
  background: var(--role-accent);
  border-color: var(--role-accent);
  color: #fff;
  font-weight: 600;
}
.pause-slider-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 58px;
  align-items: center;
  gap: 10px;
}
.pause-input {
  width: 58px;
  height: 28px;
  padding: 2px 6px;
  text-align: center;
  font: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--ev-text);
  background: #fff;
  border: 1px solid #dbe0ea;
  border-radius: 6px;
}
.pause-input:focus {
  outline: none;
  border-color: var(--role-accent);
}

.line-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px dashed #e2e8f0;
}
.footer-left,
.footer-right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
.action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: #64748b;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}
.action-btn:hover:not(:disabled) {
  background: #f1f5f9;
  color: var(--ev-text);
}
.action-btn.is-danger:hover:not(:disabled) {
  background: #fef2f2;
  color: var(--ev-danger);
}
.action-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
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
  .speaker-pill,
  .audition-btn,
  .action-btn,
  .pause-chip,
  .mini-tool-btn {
    min-height: 36px;
  }
}
</style>
