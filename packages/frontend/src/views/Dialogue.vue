<template>
  <div class="dialogue-page">
    <header class="page-heading">
      <h1>对话配音</h1>
      <p>给角色选音色，逐句编排台词和停顿，生成一段完整的对话。</p>
    </header>

    <details class="panel script-tools">
      <summary>JSON 脚本与 AI 编排</summary>
      <div class="script-fields">
        <p class="hint">下载当前草稿的 v1 JSON，可用作 <code>POST /api/v1/tts/generateJson</code> 的请求体。</p>
        <div class="output-actions">
          <el-button class="ev-ghost" native-type="button" :loading="scriptAction === 'export'" :disabled="scriptBusy" @click="exportScript">
            下载当前草稿 JSON
          </el-button>
        </div>
        <details>
          <summary>从原文生成 AI 脚本</summary>
          <div class="script-fields">
            <p v-if="aiConfigState === 'loading'" class="hint" role="status">正在检查服务器 AI 配置…</p>
            <div v-else-if="aiConfigState === 'error'" class="voice-error">
              <p role="alert">无法读取服务器 AI 配置。</p>
              <el-button native-type="button" @click="loadAiConfig">重试</el-button>
            </div>
            <template v-else-if="aiConfig?.available">
              <label>
                待编排的原文
                <textarea v-model="sourceText" rows="4" maxlength="12000" :disabled="scriptBusy" aria-describedby="dialogue-ai-privacy" />
              </label>
              <p id="dialogue-ai-privacy" class="hint">
                点击编排会将原文发送给服务器配置的 AI（{{ aiConfig.model }} · {{ aiConfig.host }}），并更新下方可编辑的 JSON 预览，不会替换当前草稿或合成音频。
              </p>
              <div class="output-actions">
                <el-button class="ev-ghost" native-type="button" :loading="scriptAction === 'plan'" :disabled="scriptBusy || !sourceText.trim()" @click="prepareWithAI">
                  用 AI 编排预览
                </el-button>
              </div>
            </template>
            <p v-else class="hint">服务器尚未配置 AI 编排。你仍可手动编辑草稿或导入 JSON 脚本。</p>
          </div>
        </details>
        <label>
          选择 JSON 脚本文件（可选）
          <input type="file" accept=".json,application/json" :disabled="scriptBusy" aria-describedby="dialogue-script-help" @change="previewScriptFile" />
        </label>
        <label>
          JSON 脚本预览 / 导入
          <textarea ref="previewInput" v-model="scriptPreview" class="script-json" rows="8" spellcheck="false" :disabled="scriptBusy" aria-describedby="dialogue-script-help" @input="clearScriptFeedback" />
        </label>
        <p id="dialogue-script-help" class="hint">可打开文件、粘贴 v1 JSON 或编辑 AI 预览。只有点击验证且验证通过后，脚本才会替换当前草稿中的所有角色和台词。</p>
        <div class="output-actions">
          <el-button class="ev-ghost" native-type="button" :loading="scriptAction === 'replace'" :disabled="scriptBusy || !scriptPreview.trim()" @click="replaceFromPreview">
            验证并替换当前草稿
          </el-button>
        </div>
        <p v-if="scriptStatus" class="hint" role="status">{{ scriptStatus }}</p>
        <p v-if="scriptError" class="error" role="alert">{{ scriptError }}</p>
      </div>
    </details>

    <form @submit.prevent="generate">
      <div class="editor">
        <section class="panel" aria-labelledby="dialogue-roles">
          <div class="section-heading">
            <h2 id="dialogue-roles" ref="rolesHeading" tabindex="-1">角色</h2>
            <el-button class="ev-ghost" native-type="button" :disabled="editorLocked" @click="store.addRole()">
              <Plus :size="16" aria-hidden="true" />添加角色
            </el-button>
          </div>
          <p class="hint">修改角色音色或韵律，会应用到该角色的所有台词。</p>
          <div v-if="voiceError" class="voice-error">
            <p role="alert">音色列表加载失败。</p>
            <el-button native-type="button" @click="loadVoices">重试</el-button>
          </div>
          <div v-if="mingVoiceError" class="voice-error">
            <p role="alert">Ming 音色或情绪列表加载失败。</p>
            <el-button native-type="button" @click="loadVoices">重试</el-button>
          </div>
          <fieldset v-for="(role, index) in store.roles" :key="role.id" class="editor-row" :disabled="editorLocked">
            <legend>{{ role.name.trim() || `角色 ${index + 1}` }}</legend>
            <label>
              角色名称
              <input v-model="role.name" type="text" maxlength="40" />
            </label>
            <div class="field">
              <label :for="`dialogue-voice-${role.id}`">音色</label>
              <el-select-v2
                :id="`dialogue-voice-${role.id}`"
                :model-value="voiceKey(role)"
                :options="voiceOptions"
                :loading="loadingVoices"
                :disabled="editorLocked || !voiceOptions.length"
                filterable
                placeholder="选择音色"
                @update:model-value="selectVoice(role, $event)"
              />
            </div>
            <p v-if="dialogueRoleEngine(role) === 'ming'" class="hint">Ming 本地音色不支持韵律调节。</p>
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
                :disabled="editorLocked || store.roles.length === 1 || usedRoles.has(role.id)"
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
          <fieldset v-for="(line, index) in store.lines" :key="line.id" class="editor-row" :disabled="editorLocked">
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
              <label v-if="mingLines.has(line.id)">
                情绪（Ming）
                <select v-model="line.emotion" :disabled="!mingCatalog?.emotions.length || emotionProblems.has(line.id)" :aria-describedby="emotionProblems.has(line.id) || !mingCatalog?.emotions.length ? `dialogue-emotion-${line.id}` : undefined">
                  <option :value="undefined">默认（不指定）</option>
                  <option v-if="line.emotion && !mingCatalog?.emotions.includes(line.emotion)" :value="line.emotion">{{ line.emotion }}</option>
                  <option v-for="emotion in mingCatalog?.emotions" :key="emotion" :value="emotion">{{ emotion }}</option>
                </select>
              </label>
            </div>
            <div v-if="emotionProblems.has(line.id)" class="emotion-problem">
              <p :id="`dialogue-emotion-${line.id}`" class="error">{{ emotionProblems.get(line.id) }}</p>
              <el-button class="ev-ghost" native-type="button" @click="line.emotion = undefined">重置情绪</el-button>
            </div>
            <div v-else-if="mingLines.has(line.id) && !mingCatalog?.emotions.length">
              <p :id="`dialogue-emotion-${line.id}`" class="hint">没有可选的 Ming 情绪，可使用默认配音。</p>
            </div>
            <div class="line-controls">
              <label>
                句前停顿（秒）
                <input v-model.number="line.pauseBeforeSeconds" type="number" min="0" max="30" step="0.001" inputmode="decimal" />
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
                :aria-label="`上移第 ${index + 1} 句`" :disabled="editorLocked || index === 0"
                @click="store.moveLine(index, -1)"
              ><ArrowUp :size="16" aria-hidden="true" />上移</el-button>
              <el-button
                class="ev-ghost" native-type="button"
                :aria-label="`下移第 ${index + 1} 句`" :disabled="editorLocked || index === store.lines.length - 1"
                @click="store.moveLine(index, 1)"
              ><ArrowDown :size="16" aria-hidden="true" />下移</el-button>
              <el-button
                text class="ev-danger-text" native-type="button"
                :aria-label="`删除第 ${index + 1} 句`" :disabled="editorLocked || store.lines.length === 1"
                @click="store.removeLine(index)"
              >删除</el-button>
            </div>
          </fieldset>
          <el-button class="ev-ghost" native-type="button" :disabled="editorLocked" @click="store.addLine()">
            <Plus :size="16" aria-hidden="true" />添加台词
          </el-button>
        </section>
      </div>

      <section class="panel output" aria-labelledby="dialogue-output">
        <div class="section-heading">
          <h2 id="dialogue-output">音频输出</h2>
          <div class="output-actions">
            <el-button type="primary" native-type="submit" :loading="busy" :disabled="scriptBusy">生成对话</el-button>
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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { ArrowDown, ArrowUp, Plus } from 'lucide-vue-next'
import {
  downloadFile, generateDialogue, getLlmConfig, getMingVoices, getVoiceList, planDialogue, validateDialogueScript,
  type DialogueScript, type LlmServerConfig, type MingVoiceCatalog,
} from '@/api/tts'
import { useDialogueStore } from '@/stores/dialogue'
import { buildDialogueScript, dialogueRoleEngine, dialogueRoleVoice, type DialogueRole } from '@/utils/dialogue'
import { friendlyVoiceName } from '@/utils/format'
import { mapZHVoiceName } from '@/utils'

const prosodyFields = [
  { key: 'rate', label: '语速（%）' },
  { key: 'pitch', label: '音调（Hz）' },
  { key: 'volume', label: '音量（%）' },
] as const

const store = useDialogueStore()
const usedRoles = computed(() => new Set(store.lines.map((line) => line.roleId)))
const catalogOptions = shallowRef<{ label: string; value: string }[]>([])
const mingCatalog = shallowRef<MingVoiceCatalog>()
const voiceKey = (role: DialogueRole) => role.voice ? `${dialogueRoleEngine(role) ?? 'edge'}:${dialogueRoleVoice(role)}` : ''
const voiceOptions = computed(() => {
  const options = new Map(catalogOptions.value.map((option) => [option.value, option]))
  for (const role of store.roles) {
    const value = voiceKey(role)
    if (value && !options.has(value)) {
      options.set(value, { value, label: `${dialogueRoleVoice(role)} · 当前音色` })
    }
  }
  return Array.from(options.values())
})
const mingVoiceError = computed(() => !loadingVoices.value && !mingCatalog.value && store.roles.some((role) => dialogueRoleEngine(role) === 'ming'))
const mingLines = computed(() => {
  const mingRoles = new Set(store.roles.filter((role) => dialogueRoleEngine(role) === 'ming').map((role) => role.id))
  return new Set(store.lines.filter((line) => mingRoles.has(line.roleId)).map((line) => line.id))
})
const emotionProblems = computed(() => {
  const problems = new Map<number, string>()
  for (const line of store.lines) {
    if (!line.emotion) continue
    if (!mingLines.value.has(line.id)) {
      problems.set(line.id, '当前音色不支持已选情绪。请重置情绪或改用 Ming 音色。')
    } else if (mingCatalog.value && !mingCatalog.value.emotions.includes(line.emotion)) {
      problems.set(line.id, `当前 Ming 情绪列表不支持「${line.emotion}」。请重置后再选择。`)
    }
  }
  return problems
})
const loadingVoices = ref(false)
const voiceError = ref(false)
const busy = ref(false)
const status = ref('')
const error = ref('')
const result = ref<{ file: string; url: string }>()
let active: AbortController | undefined
const aiConfig = shallowRef<LlmServerConfig>()
const aiConfigState = ref<'loading' | 'ready' | 'error'>('loading')
const sourceText = ref('')
const scriptPreview = ref('')
const scriptStatus = ref('')
const scriptError = ref('')
type ScriptAction = 'export' | 'file' | 'plan' | 'replace'
const scriptAction = ref<ScriptAction>()
const scriptBusy = computed(() => busy.value || !!scriptAction.value)
const editorLocked = computed(() => busy.value || scriptAction.value === 'replace')
const previewInput = ref<HTMLTextAreaElement>()
const rolesHeading = ref<HTMLHeadingElement>()
let activeScript: AbortController | undefined

async function loadVoices() {
  loadingVoices.value = true
  voiceError.value = false
  const [edge, ming] = await Promise.allSettled([getVoiceList(), getMingVoices()])
  const edgeOptions = (edge.status === 'fulfilled' ? edge.value.data ?? [] : []).map(({ Name, Gender }) => ({
    value: `edge:${Name}`,
    label: `${friendlyVoiceName(Name, Gender, mapZHVoiceName(Name))} · ${Name}`,
  }))
  mingCatalog.value = ming.status === 'fulfilled' ? ming.value : undefined
  const mingOptions = (mingCatalog.value?.voices ?? []).map(({ id, name }) => ({
    value: `ming:${id}`,
    label: `${name} · Ming 本地`,
  }))
  catalogOptions.value = [...edgeOptions, ...mingOptions]
  voiceError.value = !edgeOptions.length
  loadingVoices.value = false
}

function selectVoice(role: DialogueRole, choice: string) {
  const separator = choice.indexOf(':')
  role.engine = choice.startsWith('ming:') ? 'ming' : 'edge'
  role.voice = choice.slice(separator + 1)
}

async function loadAiConfig() {
  aiConfigState.value = 'loading'
  try {
    aiConfig.value = await getLlmConfig()
    aiConfigState.value = 'ready'
  } catch {
    aiConfigState.value = 'error'
  }
}

function currentScript() {
  const invalidLine = store.lines.findIndex((line) => emotionProblems.value.has(line.id))
  if (invalidLine !== -1) throw new Error(`请检查第 ${invalidLine + 1} 句的情绪。`)
  return buildDialogueScript(store.roles, store.lines)
}

function clearScriptFeedback() {
  scriptError.value = ''
  scriptStatus.value = ''
}

async function runScriptAction(action: ScriptAction, request: (signal: AbortSignal) => Promise<void>) {
  if (scriptBusy.value) return
  const run = new AbortController()
  activeScript = run
  scriptAction.value = action
  clearScriptFeedback()
  try {
    await request(run.signal)
    return !run.signal.aborted
  } catch (err) {
    if (run.signal.aborted) return
    scriptError.value = err instanceof Error ? err.message : '脚本操作失败，请重试。'
  } finally {
    if (activeScript === run) {
      activeScript = undefined
      scriptAction.value = undefined
    }
  }
}

function prepareWithAI() {
  void runScriptAction('plan', async (signal) => {
    const script = await planDialogue(sourceText.value.trim(), signal)
    if (signal.aborted) return
    scriptPreview.value = JSON.stringify(script, null, 2)
    scriptStatus.value = 'AI 预览已就绪。请检查或编辑 JSON，确认后再替换当前草稿。'
  }).then(async (ready) => {
    if (ready) {
      await nextTick()
      previewInput.value?.focus()
    }
  })
}

function previewScriptFile(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  input.value = ''
  void runScriptAction('file', async (signal) => {
    let text: string
    try {
      text = await file.text()
    } catch {
      throw new Error('无法读取所选文件，请重试或粘贴 JSON 内容。')
    }
    if (signal.aborted) return
    scriptPreview.value = text
    scriptStatus.value = '文件已载入预览，当前草稿未更改。'
  })
}

function replaceFromPreview() {
  void runScriptAction('replace', async (signal) => {
    let value: unknown
    try {
      value = JSON.parse(scriptPreview.value)
    } catch {
      throw new Error('JSON 格式不正确，请修正后再验证。')
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('请粘贴包含 version、roles 和 lines 的 v1 JSON 对象。')
    }
    const script = await validateDialogueScript(value, signal)
    if (signal.aborted) return
    store.replaceDraft(script)
    status.value = ''
    error.value = ''
    scriptStatus.value = '当前草稿已替换，可继续编辑角色和台词。'
    await nextTick()
    rolesHeading.value?.focus()
  })
}

function exportScript() {
  void runScriptAction('export', async (signal) => {
    const script = await validateDialogueScript(currentScript(), signal)
    if (signal.aborted) return
    const url = URL.createObjectURL(new Blob([JSON.stringify(script, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'easyvoice-dialogue.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    scriptStatus.value = '已发起 JSON 下载。'
  })
}

function cancel() {
  active?.abort()
  active = undefined
  busy.value = false
  status.value = '已取消生成。'
}

async function generate() {
  if (scriptBusy.value) return
  error.value = ''
  status.value = ''
  let script: DialogueScript
  try {
    script = currentScript()
  } catch (err) {
    error.value = (err as Error).message
    return
  }

  const run = new AbortController()
  active = run
  busy.value = true
  status.value = '正在合成对话，完成后即可试听。'
  try {
    const { audio, file } = await generateDialogue(script, run.signal)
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

onMounted(() => {
  void loadVoices()
  void loadAiConfig()
})
onBeforeUnmount(() => {
  active?.abort()
  active = undefined
  activeScript?.abort()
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
.script-tools { margin-bottom: 16px; }
.script-tools > summary { font-weight: 600; }
.script-fields { display: grid; gap: 12px; }
.script-json { font-family: monospace; }
.emotion-problem { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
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
.line-controls { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media @bp-phone {
  .line-controls { grid-template-columns: minmax(0, 1fr); }
}
.prosody { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.line-actions { justify-content: flex-end; }
.output { margin-top: 16px; }
.output > p + p { margin-top: 8px; }
.result { display: grid; gap: 8px; margin: 12px 0; }
audio { width: 100%; max-width: 560px; }
.download { display: inline-flex; min-height: var(--ev-touch); align-items: center; padding: 0 8px; }
.error, .voice-error { color: var(--ev-danger); }
</style>
