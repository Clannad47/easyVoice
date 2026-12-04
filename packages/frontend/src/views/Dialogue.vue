<template>
  <div class="dialogue-page">
    <header class="page-heading">
      <h1>对话配音</h1>
      <p>给角色选音色，逐句编排台词和停顿，生成一段完整的对话。</p>
    </header>

    <form @submit.prevent="generate">
      <div class="editor">
        <section class="panel" aria-labelledby="dialogue-roles">
          <div class="section-heading">
            <h2 id="dialogue-roles">角色</h2>
            <el-button class="ev-ghost" native-type="button" :disabled="busy" @click="store.addRole()">
              <Plus :size="16" aria-hidden="true" />添加角色
            </el-button>
          </div>
          <p class="hint">修改角色音色或韵律，会应用到该角色的所有台词。</p>
          <div v-if="voiceError" class="voice-error">
            <p role="alert">音色列表加载失败。</p>
            <el-button native-type="button" @click="loadVoices">重试</el-button>
          </div>
          <fieldset v-for="(role, index) in store.roles" :key="role.id" class="editor-row" :disabled="busy">
            <legend>{{ role.name.trim() || `角色 ${index + 1}` }}</legend>
            <label>
              角色名称
              <input v-model="role.name" type="text" maxlength="40" />
            </label>
            <div class="field">
              <label :for="`dialogue-voice-${role.id}`">音色</label>
              <el-select-v2
                :id="`dialogue-voice-${role.id}`"
                v-model="role.voice"
                :options="voiceOptions"
                :loading="loadingVoices"
                :disabled="busy || !voiceOptions.length"
                filterable
                placeholder="选择音色"
              />
            </div>
            <p v-if="isMingVoice(role.voice)" class="hint">Ming 本地音色不支持韵律调节。</p>
            <details v-else>
              <summary>语速、音调、音量</summary>
              <div class="prosody">
                <label v-for="field in prosodyFields" :key="field.key">
                  {{ field.label }}
                  <input v-model.number="role[field.key]" type="number" min="-99" max="99" step="1" />
                </label>
              </div>
            </details>
            <div class="role-actions">
              <span class="hint" v-if="usedRoles.has(role.id)">使用中，改派或删除关联台词后可删除</span>
              <el-button
                text
                class="ev-danger-text"
                native-type="button"
                :aria-label="`删除角色 ${role.name.trim() || index + 1}`"
                :disabled="busy || store.roles.length === 1 || usedRoles.has(role.id)"
                @click="store.removeRole(role.id)"
              >删除角色</el-button>
            </div>
          </fieldset>
        </section>

        <section class="panel" aria-labelledby="dialogue-lines">
          <div class="section-heading">
            <h2 id="dialogue-lines">台词</h2>
            <span class="hint">{{ store.lines.length }} 句</span>
          </div>
          <p class="hint">台词从上到下播放。句内停顿可写 <code>(((停顿2秒)))</code>。</p>
          <fieldset v-for="(line, index) in store.lines" :key="line.id" class="editor-row" :disabled="busy">
            <legend>第 {{ index + 1 }} 句</legend>
            <div class="line-controls">
              <label>
                说话角色
                <select v-model="line.roleId">
                  <option v-for="(role, roleIndex) in store.roles" :key="role.id" :value="role.id">
                    {{ role.name.trim() || `角色 ${roleIndex + 1}` }}
                  </option>
                </select>
              </label>
              <label>
                句后停顿（秒）
                <input v-model.number="line.pauseSeconds" type="number" min="0" max="30" step="0.001" inputmode="decimal" />
              </label>
            </div>
            <label>
              台词内容
              <textarea v-model="line.text" rows="2" required />
            </label>
            <div class="line-actions">
              <el-button
                class="ev-ghost" native-type="button"
                :aria-label="`上移第 ${index + 1} 句`" :disabled="busy || index === 0"
                @click="store.moveLine(index, -1)"
              ><ArrowUp :size="16" aria-hidden="true" />上移</el-button>
              <el-button
                class="ev-ghost" native-type="button"
                :aria-label="`下移第 ${index + 1} 句`" :disabled="busy || index === store.lines.length - 1"
                @click="store.moveLine(index, 1)"
              ><ArrowDown :size="16" aria-hidden="true" />下移</el-button>
              <el-button
                text class="ev-danger-text" native-type="button"
                :aria-label="`删除第 ${index + 1} 句`" :disabled="busy || store.lines.length === 1"
                @click="store.removeLine(index)"
              >删除</el-button>
            </div>
          </fieldset>
          <el-button class="ev-ghost" native-type="button" :disabled="busy" @click="store.addLine()">
            <Plus :size="16" aria-hidden="true" />添加台词
          </el-button>
        </section>
      </div>

      <section class="panel output" aria-labelledby="dialogue-output">
        <div class="section-heading">
          <h2 id="dialogue-output">音频输出</h2>
          <div class="output-actions">
            <el-button type="primary" native-type="submit" :loading="busy">生成对话</el-button>
            <el-button v-if="busy" class="ev-ghost" native-type="button" @click="cancel">取消生成</el-button>
          </div>
        </div>
        <p v-if="status" class="hint" role="status">{{ status }}</p>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <div v-if="result" class="result">
          <p class="hint">最近一次生成的对话</p>
          <audio :key="result.url" :src="result.url" controls preload="metadata" aria-label="试听对话" />
          <div class="output-actions">
            <a class="download" :href="result.url" :download="result.file">下载 MP3</a>
            <a class="download" :href="downloadFile(result.file.replace(/\.mp3$/i, '.srt'))">下载 SRT</a>
          </div>
        </div>
        <p class="hint">草稿自动保存在当前浏览器。</p>
      </section>
    </form>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { ArrowDown, ArrowUp, Plus } from 'lucide-vue-next'
import { downloadFile, generateDialogue, getMingVoices, getVoiceList } from '@/api/tts'
import { useDialogueStore } from '@/stores/dialogue'
import { buildDialogueSegments, isMingVoice, MING_VOICE_PREFIX } from '@/utils/dialogue'
import { friendlyVoiceName } from '@/utils/format'
import { mapZHVoiceName } from '@/utils'

const prosodyFields = [
  { key: 'rate', label: '语速（%）' },
  { key: 'pitch', label: '音调（Hz）' },
  { key: 'volume', label: '音量（%）' },
] as const

const store = useDialogueStore()
const usedRoles = computed(() => new Set(store.lines.map((line) => line.roleId)))
const voiceOptions = shallowRef<{ label: string; value: string }[]>([])
const loadingVoices = ref(false)
const voiceError = ref(false)
const busy = ref(false)
const status = ref('')
const error = ref('')
const result = ref<{ file: string; url: string }>()
let active: AbortController | undefined

async function loadVoices() {
  loadingVoices.value = true
  voiceError.value = false
  try {
    const [{ data }, mingCatalog] = await Promise.all([
      getVoiceList(),
      getMingVoices().catch(() => undefined),
    ])
    const edgeOptions = (data ?? []).map(({ Name, Gender }) => ({
      value: Name,
      label: `${friendlyVoiceName(Name, Gender, mapZHVoiceName(Name))} · ${Name}`,
    }))
    const mingOptions = (mingCatalog?.voices ?? []).map(({ id, name }) => ({
      value: MING_VOICE_PREFIX + id,
      label: `${name} · Ming 本地`,
    }))
    voiceOptions.value = [...edgeOptions, ...mingOptions]
    voiceError.value = !voiceOptions.value.length
  } catch {
    voiceError.value = true
  } finally {
    loadingVoices.value = false
  }
}

function cancel() {
  active?.abort()
  active = undefined
  busy.value = false
  status.value = '已取消生成。'
}

async function generate() {
  if (busy.value) return
  error.value = ''
  status.value = ''
  let segments: ReturnType<typeof buildDialogueSegments>
  try {
    segments = buildDialogueSegments(store.roles, store.lines)
  } catch (err) {
    error.value = (err as Error).message
    return
  }

  const run = new AbortController()
  active = run
  busy.value = true
  status.value = '正在合成对话，完成后即可试听。'
  try {
    const { audio, file } = await generateDialogue(segments, run.signal)
    if (active !== run) return
    if (result.value) URL.revokeObjectURL(result.value.url)
    result.value = { file, url: URL.createObjectURL(audio) }
    status.value = '对话已生成。'
  } catch (err) {
    if (active !== run) return
    status.value = ''
    error.value = err instanceof Error ? err.message : '生成失败，请重试。'
  } finally {
    if (active === run) {
      active = undefined
      busy.value = false
    }
  }
}

onMounted(loadVoices)
onBeforeUnmount(() => {
  active?.abort()
  active = undefined
  if (result.value) URL.revokeObjectURL(result.value.url)
})
</script>

<style scoped lang="less">
.dialogue-page {
  max-width: var(--ev-page-max);
  margin: 0 auto;
  padding: clamp(24px, 5vw, 52px) 0 40px;
}
.page-heading { margin-bottom: 24px; }
h1 { margin: 0 0 8px; font-size: clamp(28px, 4vw, 36px); }
h2 { margin: 0; font-size: 18px; }
p { margin: 0; }
.page-heading p, .hint { color: var(--ev-muted); }
.hint { font-size: 14px; }
.editor { display: grid; gap: 16px; align-items: start; }
@media @bp-desktop {
  .editor { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); }
}
.panel {
  min-width: 0;
  padding: clamp(14px, 2vw, 24px);
  background: var(--ev-panel);
  border: 1px solid var(--ev-border);
  border-radius: var(--ev-radius);
}
.section-heading, .role-actions, .line-actions, .output-actions, .voice-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.section-heading, .role-actions { justify-content: space-between; }
.section-heading { margin-bottom: 8px; }
.el-button { min-height: var(--ev-touch); margin-left: 0; }
.el-button svg { margin-right: 4px; }
.editor-row {
  display: grid;
  gap: 12px;
  min-width: 0;
  margin: 12px 0 16px;
  padding: 12px;
  border: 1px solid var(--ev-border);
  border-radius: var(--ev-radius);
}
legend { padding: 0 6px; font-weight: 600; overflow-wrap: anywhere; }
label, .field { display: grid; gap: 4px; min-width: 0; }
label { color: var(--ev-text-2); font-size: 14px; }
input, select, textarea {
  width: 100%;
  min-width: 0;
  min-height: var(--ev-touch);
  padding: 8px 10px;
  font: inherit;
  font-size: 16px;
  color: var(--ev-text);
  background: var(--ev-panel);
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
}
textarea { resize: vertical; }
input:disabled, select:disabled, textarea:disabled { background: var(--ev-bg); }
summary { min-height: var(--ev-touch); line-height: var(--ev-touch); cursor: pointer; }
.line-controls, .prosody { display: grid; gap: 8px; }
.line-controls { grid-template-columns: minmax(0, 3fr) minmax(7em, 2fr); }
.prosody { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.line-actions { justify-content: flex-end; }
.output { margin-top: 16px; }
.output > p + p { margin-top: 8px; }
.result { display: grid; gap: 8px; margin: 12px 0; }
audio { width: 100%; max-width: 560px; }
.download { display: inline-flex; min-height: var(--ev-touch); align-items: center; padding: 0 8px; }
.error, .voice-error { color: var(--ev-danger); }
</style>
