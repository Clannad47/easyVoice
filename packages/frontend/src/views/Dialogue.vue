<template>
  <div class="dialogue-page">
    <header class="page-heading">
      <div><h1>对话配音</h1><p>管理多人台本、编排角色与台词，生成配音和字幕。</p></div>
      <div class="output-actions">
        <el-button type="primary" native-type="button" :disabled="scriptBusy || tasksUnavailable" @click="openNameDialog('new')"><Plus :size="16" aria-hidden="true" />新建任务</el-button>
        <el-button class="ev-ghost" native-type="button" :disabled="scriptBusy" @click="openImport"><FileUp :size="16" aria-hidden="true" />导入 JSON</el-button>
      </div>
    </header>

    <div class="workspace">
      <DialogueTaskList
        :tasks="tasks" :active-id="task?.id" :disabled="scriptBusy" :loading="taskPending"
        :unavailable="tasksUnavailable" @open="openTask" @refresh="loadTasks()"
      />
      <section class="workbench" aria-label="台本编辑器">
        <section class="panel task-tools" aria-labelledby="dialogue-current-task">
          <div class="section-heading">
            <div class="task-heading">
              <p class="eyebrow">当前台本</p>
              <h2 id="dialogue-current-task" ref="taskHeading" tabindex="-1">{{ task?.title ?? '本地草稿' }}</h2>
            </div>
            <div class="output-actions">
              <el-button v-if="task" class="ev-ghost" native-type="button" :disabled="scriptBusy || taskConflict" @click="openNameDialog('rename')">重命名</el-button>
              <el-button v-if="task" class="ev-ghost" native-type="button" :disabled="!taskDirty || taskConflict || scriptBusy" @click="saveTask()">保存台本</el-button>
              <el-button v-else class="ev-ghost" native-type="button" :disabled="scriptBusy || tasksUnavailable" @click="openNameDialog('draft')">将草稿存为任务</el-button>
              <el-button class="ev-ghost" native-type="button" :loading="scriptAction === 'export'" :disabled="scriptBusy" @click="exportScript">导出 JSON</el-button>
            </div>
          </div>
          <p v-if="task" class="hint">{{ taskStatusLabel[task.status] }} · 版本 {{ task.revision }} · {{ taskDirty ? '有未保存的修改' : '已保存' }}</p>
          <p v-else class="hint">草稿仅存于当前浏览器；存为任务后，可从列表重新打开，也可由本地 Agent 编辑。</p>
          <p v-if="taskPending" class="hint" role="status">正在读取或保存任务…</p>
          <p v-else-if="taskNotice" class="hint" role="status">{{ taskNotice }}</p>
          <div v-if="taskConflict" class="conflict">
            <p class="error" role="alert">任务已被其他客户端修改。可导出当前编辑，或放弃本地修改并读取最新版本。</p>
            <el-button class="ev-ghost" native-type="button" :disabled="scriptBusy" @click="reloadTask">读取服务器版本</el-button>
          </div>
          <p v-else-if="taskProblem" class="error" role="alert">{{ taskProblem }}</p>
          <p v-if="!importVisible && scriptStatus" class="hint" role="status">{{ scriptStatus }}</p>
          <p v-if="exportError" class="error" role="alert">{{ exportError }}</p>
        </section>

        <details class="panel script-tools">
          <summary>AI 编排台本</summary>
          <div class="script-fields">
            <p v-if="aiConfigState === 'loading'" class="hint" role="status">正在检查服务器 AI 配置…</p>
            <div v-else-if="aiConfigState === 'error'" class="voice-error">
              <p role="alert">无法读取服务器 AI 配置。</p>
              <el-button native-type="button" @click="loadAiConfig">重试</el-button>
            </div>
            <template v-else-if="aiConfig?.available">
              <label>待编排的原文
                <textarea v-model="sourceText" rows="4" maxlength="12000" :disabled="scriptBusy" aria-describedby="dialogue-ai-privacy" />
              </label>
              <p id="dialogue-ai-privacy" class="hint">原文将发送给服务器配置的 AI（{{ aiConfig.model }} · {{ aiConfig.host }}）。生成预览不会修改当前台本。</p>
              <div class="output-actions">
                <el-button class="ev-ghost" native-type="button" :loading="scriptAction === 'plan'" :disabled="scriptBusy || !sourceText.trim()" @click="prepareWithAI">生成台本预览</el-button>
              </div>
            </template>
            <p v-else class="hint">服务器尚未配置 AI 编排。可以手动编辑或导入 JSON。</p>
            <p v-if="aiScriptError" class="error" role="alert">{{ aiScriptError }}</p>
          </div>
        </details>

    <form novalidate @submit.prevent="generate">
      <div class="editor">
        <section class="panel" aria-labelledby="dialogue-roles">
          <div class="section-heading">
            <h2 id="dialogue-roles" ref="rolesHeading" tabindex="-1">角色</h2>
            <el-button class="ev-ghost" native-type="button" :disabled="editorLocked" @click="addRole">
              <Plus :size="16" aria-hidden="true" />添加角色
            </el-button>
          </div>
          <p class="hint">修改角色音色或韵律，会应用到该角色的所有台词。</p>
          <div v-if="voiceError" class="voice-error">
            <p role="alert">Microsoft Edge 音色列表加载失败。</p>
            <el-button native-type="button" @click="loadVoices">重试</el-button>
          </div>
          <div v-if="mingVoiceError" class="voice-error">
            <p role="alert">Ming 音色或情绪列表加载失败。</p>
            <el-button native-type="button" @click="loadVoices">重试</el-button>
          </div>
          <div v-if="azureVoiceError" class="voice-error">
            <p role="alert">Microsoft Azure 音色目录暂不可用或尚未配置。</p>
            <el-button native-type="button" @click="loadAzureVoices">重试</el-button>
          </div>
          <fieldset v-for="(role, index) in store.roles" :key="role.id" class="editor-row" :disabled="editorLocked">
            <legend>{{ role.name.trim() || `角色 ${index + 1}` }}</legend>
            <label>
              角色名称
              <input :id="`dialogue-role-${role.id}`" v-model="role.name" type="text" maxlength="40" />
            </label>
            <div class="field">
              <label :for="`dialogue-voice-${role.id}`">音色</label>
              <el-select-v2
                :id="`dialogue-voice-${role.id}`"
                :model-value="voiceKey(role)"
                :options="voiceOptions"
                :loading="loadingVoices"
                :aria-describedby="voiceProblems.has(role.id) ? `dialogue-voice-problem-${role.id}` : undefined"
                :disabled="editorLocked || !voiceOptions.length"
                filterable
                placeholder="选择音色"
                @update:model-value="selectVoice(role, $event)"
              />
            </div>
            <div v-if="voiceProblems.has(role.id)" class="setting-problem">
              <p :id="`dialogue-voice-problem-${role.id}`" class="error" role="alert">{{ voiceProblems.get(role.id) }}</p>
              <el-button class="ev-ghost" native-type="button" :disabled="editorLocked" @click="role.voice = ''">清除音色</el-button>
            </div>
            <details>
              <summary>语速、音调、音量</summary>
              <div class="prosody">
                <label v-for="field in prosodyFields" :key="field.key">
                  {{ field.label }}
                  <input v-model.number="role[field.key]" type="number" :min="field.key === 'rate' ? dialogueRoleRateMin(role) : -99" max="99" step="1" />
                </label>
              </div>
              <p v-if="dialogueRoleEngine(role) === 'ming'" class="hint">Ming 在合成后调整语速、音调和音量，可与台词情绪同时使用。音调以 200 Hz 为参考。</p>
            </details>
            <div v-if="mingRateTooLow(role)" class="setting-problem">
              <p class="error" role="alert">已保留语速 {{ role.rate }}%；Ming 最低为 {{ MING_MIN_RATE }}%。请调整后再生成。</p>
              <el-button class="ev-ghost" native-type="button" :disabled="editorLocked" @click="role.rate = undefined">重置语速</el-button>
            </div>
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
              <label v-if="lineEmotion.get(line.id)?.options?.length">
                情绪
                <select v-model="line.emotion" :aria-describedby="lineEmotion.get(line.id)?.problem ? `dialogue-emotion-${line.id}` : undefined">
                  <option :value="lineEmotion.get(line.id)?.neutral">默认（不指定）</option>
                  <option v-if="lineEmotion.get(line.id)?.problem" :value="line.emotion" disabled>{{ line.emotion }}（不可用）</option>
                  <option v-for="emotion in lineEmotion.get(line.id)?.options" :key="emotion" :value="emotion">{{ emotion }}</option>
                </select>
              </label>
            </div>
            <div v-if="lineEmotion.get(line.id)?.problem" class="setting-problem">
              <p :id="`dialogue-emotion-${line.id}`" class="error" role="alert">{{ lineEmotion.get(line.id)?.problem }}</p>
              <el-button class="ev-ghost" native-type="button" :disabled="editorLocked" @click="line.emotion = undefined">重置情绪</el-button>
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
              <textarea :id="`dialogue-line-${line.id}`" v-model="line.text" rows="3" required />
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
          <el-button class="ev-ghost" native-type="button" :disabled="editorLocked" @click="addLine">
            <Plus :size="16" aria-hidden="true" />添加台词
          </el-button>
        </section>
      </div>

      <section class="panel output" aria-labelledby="dialogue-output">
        <div class="section-heading">
          <h2 id="dialogue-output">音频输出</h2>
          <div class="output-actions">
            <el-button
              type="primary" native-type="submit" :loading="generationAction === 'submit' || fallbackBusy"
              :disabled="scriptBusy || task?.status === 'generating' || taskConflict"
            >{{ !task && tasksUnavailable ? '直接生成对话' : '生成对话' }}</el-button>
            <el-button
              v-if="task?.status === 'generating'" class="ev-ghost" native-type="button"
              :loading="generationAction === 'cancel'" :disabled="scriptBusy || cancellationRequested" @click="cancelBackground"
            >取消生成</el-button>
            <el-button v-else-if="fallbackBusy" class="ev-ghost" native-type="button" @click="cancelFallback">取消生成</el-button>
          </div>
        </div>
        <p v-if="outputStatus" class="hint" role="status">{{ outputStatus }}</p>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-else-if="!result && !outputStatus && !task?.message" class="hint">生成后的音频和字幕会显示在这里。</p>
        <p v-if="task?.message" class="hint" role="status">{{ task.message }}</p>
        <div v-if="result" class="result">
          <p class="hint">最近一次生成的对话<span v-if="task && (task.generatedRevision !== task.revision || taskDirty)"> · 台本已更新，此音频对应旧版本</span></p>
          <audio :key="result.url" :src="result.url" controls preload="metadata" aria-label="试听对话" />
          <div class="output-actions">
            <a class="download" :href="downloadFile(result.file)" :download="result.file">下载 MP3</a>
            <a class="download" :href="downloadFile(result.file.replace(/\.mp3$/i, '.srt'))">下载 SRT</a>
          </div>
        </div>
        <p class="hint">{{ task ? '系统会先保存台本，再提交后台生成。' : tasksUnavailable ? '当前部署不支持后台任务；请保持页面打开，直到直接生成完成。' : '将草稿存为任务后，即可提交后台生成。' }}</p>
      </section>
    </form>
      </section>
    </div>

    <DialogueTaskNameDialog
      :visible="!!naming" :heading="naming === 'rename' ? '重命名任务' : naming === 'import' ? '将脚本导入为新任务' : '新建台本任务'"
      :initial-title="suggestedTitle" :submit-label="naming === 'rename' ? '保存名称' : '创建任务'"
      :description="naming === 'import' ? '将创建独立任务，不会覆盖原任务的已保存内容。' : undefined"
      :pending="taskPending" :error="taskProblem" @close="closeNameDialog" @submit="submitName"
    />
    <el-dialog v-model="importVisible" title="导入 JSON 台本" width="min(94vw, 680px)" :close-on-click-modal="false" @close="closeImport">
      <div class="script-fields">
        <p class="hint">上传 v1 JSON 文件或粘贴内容。先校验和预览，再决定创建任务或替换当前台本。</p>
        <label>选择 JSON 文件
          <input type="file" accept=".json,application/json" :disabled="scriptBusy" @change="previewScriptFile" />
        </label>
        <label>JSON 内容
          <textarea v-model="scriptPreview" class="script-json" rows="6" spellcheck="false" :disabled="scriptBusy" @input="clearScriptFeedback" />
        </label>
        <div class="output-actions">
          <el-button class="ev-ghost" native-type="button" :loading="scriptAction === 'validate'" :disabled="scriptBusy || !scriptPreview.trim()" @click="validatePreview">校验并预览</el-button>
        </div>
        <p v-if="scriptError" class="error" role="alert">{{ scriptError }}</p>
        <section v-if="validatedScript" class="import-preview" aria-label="台本预览">
          <h3>台本预览 · {{ validatedScript.roles.length }} 个角色 · {{ validatedScript.lines.length }} 句</h3>
          <ul class="preview-roles">
            <li v-for="role in validatedScript.roles" :key="role.id">{{ role.name || '未命名角色' }} · {{ role.voice || '未选音色' }} · {{ engineLabel[role.engine ?? 'edge'] }}</li>
          </ul>
          <ol class="preview-lines">
            <li v-for="(line, index) in validatedScript.lines.slice(0, 5)" :key="index">
              <strong>{{ previewNames.get(line.roleId) || '未命名角色' }}</strong>：{{ line.text || '（空白台词）' }}
              <span v-if="line.emotion || line.pauseBeforeMs || line.pauseAfterMs" class="hint">
                {{ [line.emotion, line.pauseBeforeMs ? `句前 ${line.pauseBeforeMs / 1000} 秒` : '', line.pauseAfterMs ? `句后 ${line.pauseAfterMs / 1000} 秒` : ''].filter(Boolean).join(' · ') }}
              </span>
            </li>
          </ol>
          <p v-if="validatedScript.lines.length > 5" class="hint">仅展示前 5 句，导入时会保留全部台词。</p>
          <div class="output-actions">
            <el-button type="primary" native-type="button" :disabled="scriptBusy || tasksUnavailable" @click="beginImportTask">导入为新任务</el-button>
            <el-button class="ev-ghost" native-type="button" :disabled="scriptBusy" @click="replaceFromPreview">替换当前台本</el-button>
          </div>
        </section>
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ElMessageBox } from 'element-plus'
import { ArrowDown, ArrowUp, FileUp, Plus } from 'lucide-vue-next'
import DialogueTaskList from '@/components/DialogueTaskList.vue'
import DialogueTaskNameDialog from '@/components/DialogueTaskNameDialog.vue'
import {
  downloadFile, generateDialogue, getAzureVoices, getLlmConfig, getMingVoices, getVoiceList, planDialogue, validateDialogueScript,
  MING_MIN_RATE, type AzureVoice, type DialogueEngine, type DialogueScript, type LlmServerConfig, type MingVoiceCatalog, type Voice,
} from '@/api/tts'
import { useDialogueStore } from '@/stores/dialogue'
import { taskStatusLabel, useDialogueTasks } from '@/stores/dialogueTasks'
import { buildDialogueScript, dialogueLineEmotion, dialogueRoleEngine, dialogueRoleRateMin, dialogueRoleVoice, type DialogueRole } from '@/utils/dialogue'
import { friendlyVoiceName } from '@/utils/format'
import { mapZHVoiceName } from '@/utils'

const prosodyFields = [
  { key: 'rate', label: '语速（%）' },
  { key: 'pitch', label: '音调（Hz）' },
  { key: 'volume', label: '音量（%）' },
] as const
const engineLabel: Record<DialogueEngine, string> = { edge: 'Microsoft Edge', ming: 'Ming 本地', azure: 'Microsoft Azure' }

type VoiceOption = { label: string; value: string; engine: DialogueEngine; voice: string; emotions?: string[]; disabled?: boolean }
type LineEmotion = NonNullable<ReturnType<typeof dialogueLineEmotion>>

const store = useDialogueStore()
const {
  task, tasks, draft, pending: taskPending, dirty: taskDirty, conflict: taskConflict,
  problem: taskProblem, notice: taskNotice, load: loadTasks, create: createTask, save: saveTask,
  reload: reloadTask, submit: submitGeneration, cancel: cancelGeneration, generationAction, cancellationRequested,
  unavailable: tasksUnavailable,
} = useDialogueTasks()

async function openTask(id: string) {
  if (id === task.value?.id) return
  await loadTasks(id)
  if (task.value?.id === id) taskHeading.value?.focus()
}
const usedRoles = computed(() => new Set(store.lines.map((line) => line.roleId)))
const edgeVoices = shallowRef<Voice[]>()
const mingCatalog = shallowRef<MingVoiceCatalog>()
const azureVoices = shallowRef<AzureVoice[]>()
const loadingAzureVoices = ref(false)
const voiceKey = (role: DialogueRole) => role.voice ? `${dialogueRoleEngine(role) ?? 'edge'}:${dialogueRoleVoice(role)}` : ''
const catalogOptions = computed(() => {
  const options = new Map<string, VoiceOption>()
  function add(engine: DialogueEngine, voice: string, name: string, emotions?: string[]) {
    const value = `${engine}:${voice}`
    options.set(value, { value, label: `${engineLabel[engine]} · ${name}`, engine, voice, emotions })
  }
  for (const { Name, Gender } of edgeVoices.value ?? []) {
    add('edge', Name, `${friendlyVoiceName(Name, Gender, mapZHVoiceName(Name))} · ${Name}`)
  }
  const ming = mingCatalog.value
  if (ming) for (const { id, name } of ming.voices) add('ming', id, name, ming.emotions)
  for (const { id, name, language, emotions } of azureVoices.value ?? []) {
    add('azure', id, `${name} · ${id} · ${language}`, emotions.filter((emotion) => emotion !== '中性'))
  }
  return options
})
const voiceOptions = computed(() => {
  const options = Array.from(catalogOptions.value.values())
  const retained = new Set<string>()
  for (const role of store.roles) {
    const value = voiceKey(role)
    if (value && !catalogOptions.value.has(value) && !retained.has(value)) {
      const engine = dialogueRoleEngine(role) ?? 'edge'
      const voice = dialogueRoleVoice(role)
      retained.add(value)
      options.push({ value, engine, voice, label: `${engineLabel[engine]} · ${voice}（已保留）`, disabled: true })
    }
  }
  return options
})
const usesEngine = (engine: DialogueEngine) => store.roles.some((role) => role.voice && dialogueRoleEngine(role) === engine)
const mingVoiceError = computed(() => !loadingVoices.value && !mingCatalog.value && usesEngine('ming'))
const azureVoiceError = computed(() => !loadingAzureVoices.value && !azureVoices.value?.length && usesEngine('azure'))
const voiceProblems = computed(() => {
  const problems = new Map<DialogueRole['id'], string>()
  for (const role of store.roles) {
    if (!role.voice || catalogOptions.value.has(voiceKey(role))) continue
    const engine = dialogueRoleEngine(role) ?? 'edge'
    const voice = dialogueRoleVoice(role)
    if (engine === 'azure' && loadingAzureVoices.value) {
      problems.set(role.id, `正在加载 Microsoft Azure 音色目录，已保留「${voice}」。`)
    } else if (engine === 'azure' || (engine === 'ming' && !loadingVoices.value) || (engine === 'edge' && edgeVoices.value?.length)) {
      problems.set(role.id, `${engineLabel[engine]} 音色「${voice}」当前不可用，设置已保留。请重试或更换音色。`)
    }
  }
  return problems
})
const lineEmotion = computed(() => {
  const roles = new Map(store.roles.map((role) => [role.id, role]))
  const settings = new Map<number, LineEmotion>()
  for (const line of store.lines) {
    const role = roles.get(line.roleId)
    if (!role) continue
    const options = catalogOptions.value.get(voiceKey(role))?.emotions
    const emotion = dialogueLineEmotion(dialogueRoleEngine(role), line.emotion, options)
    if (emotion) settings.set(line.id, emotion)
  }
  return settings
})
const mingRateTooLow = (role: DialogueRole) => dialogueRoleEngine(role) === 'ming' && typeof role.rate === 'number' && role.rate < MING_MIN_RATE
const loadingVoices = ref(false)
const voiceError = computed(() => !loadingVoices.value && !edgeVoices.value?.length)
const fallbackBusy = ref(false)
const fallbackStatus = ref('')
const outputStatus = computed(() => {
  if (generationAction.value === 'submit') return '正在提交后台生成…'
  if (generationAction.value === 'cancel') return '正在请求取消…'
  if (task.value?.status === 'generating') {
    return cancellationRequested.value
      ? '已请求取消，正在等待任务结束。'
      : '任务已提交，正在等待或生成。你可以切换台本或离开页面，任务会在后台继续。'
  }
  if (task.value?.status === 'completed') return '对话已生成，可试听或下载。'
  return task.value ? '' : fallbackStatus.value
})
const error = ref('')
const localResult = shallowRef<{ file: string; url: string }>()
const result = computed(() => task.value
  ? task.value.file ? { file: task.value.file, url: downloadFile(task.value.file) } : undefined
  : localResult.value)
let fallbackRun: AbortController | undefined
const aiConfig = shallowRef<LlmServerConfig>()
const aiConfigState = ref<'loading' | 'ready' | 'error'>('loading')
const sourceText = ref('')
const scriptPreview = ref('')
const scriptStatus = ref('')
const scriptError = ref('')
const aiScriptError = ref('')
const exportError = ref('')
type ScriptAction = 'export' | 'file' | 'plan' | 'validate' | 'replace'
const scriptAction = ref<ScriptAction>()
const scriptBusy = computed(() => fallbackBusy.value || !!generationAction.value || !!scriptAction.value || taskPending.value)
const editorLocked = computed(() => taskPending.value || fallbackBusy.value || generationAction.value === 'submit' || scriptAction.value === 'replace')
const importVisible = ref(false)
const validatedScript = shallowRef<DialogueScript>()
const previewNames = computed(() => new Map(validatedScript.value?.roles.map(({ id, name }) => [id, name])))
const importedTitle = ref('')
const importCandidate = shallowRef<DialogueScript>()
const naming = ref<'new' | 'draft' | 'rename' | 'import'>()
const suggestedTitle = ref('')
const taskHeading = ref<HTMLHeadingElement>()
const rolesHeading = ref<HTMLHeadingElement>()
let activeScript: AbortController | undefined
watch(() => task.value?.id, () => {
  fallbackStatus.value = ''
  error.value = ''
})

async function loadVoices() {
  loadingVoices.value = true
  const [edge, ming] = await Promise.allSettled([getVoiceList(), getMingVoices()])
  edgeVoices.value = edge.status === 'fulfilled' ? edge.value.data : undefined
  mingCatalog.value = ming.status === 'fulfilled' ? ming.value : undefined
  loadingVoices.value = false
}

async function loadAzureVoices() {
  loadingAzureVoices.value = true
  try {
    azureVoices.value = await getAzureVoices()
  } catch {
    azureVoices.value = undefined
  } finally {
    loadingAzureVoices.value = false
  }
}

function selectVoice(role: DialogueRole, choice: string) {
  const option = catalogOptions.value.get(choice)
  if (!option) return
  role.engine = option.engine
  role.voice = option.voice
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
  for (const [index, role] of store.roles.entries()) {
    const problem = voiceProblems.value.get(role.id)
    if (problem) throw new Error(`角色「${role.name.trim() || `角色 ${index + 1}`}」：${problem}`)
  }
  const invalidLine = store.lines.findIndex((line) => lineEmotion.value.get(line.id)?.problem)
  if (invalidLine !== -1) throw new Error(`第 ${invalidLine + 1} 句：${lineEmotion.value.get(store.lines[invalidLine].id)?.problem}`)
  return buildDialogueScript(store.roles, store.lines)
}

async function addRole() {
  store.addRole()
  const role = store.roles.at(-1)!
  await nextTick()
  document.getElementById(`dialogue-role-${role.id}`)?.focus()
}

async function addLine() {
  store.addLine()
  const line = store.lines.at(-1)!
  await nextTick()
  document.getElementById(`dialogue-line-${line.id}`)?.focus()
}

function openNameDialog(action: 'new' | 'draft' | 'rename' | 'import') {
  taskProblem.value = ''
  suggestedTitle.value = action === 'rename' ? task.value?.title ?? '' : action === 'import' ? importedTitle.value : ''
  naming.value = action
}

async function submitName(name: string) {
  const action = naming.value
  if (!action) return
  const entry = action === 'rename' ? await saveTask(name) : await createTask(
    name, action === 'draft' ? draft.value : action === 'import' ? importCandidate.value : undefined,
    action === 'draft'
  )
  if (!entry) return
  naming.value = undefined
  importCandidate.value = undefined
  await nextTick()
  taskHeading.value?.focus()
}

function closeNameDialog() {
  if (naming.value === 'import') importVisible.value = true
  naming.value = undefined
  taskProblem.value = ''
}

function openImport() {
  resetImport()
  importVisible.value = true
}

function resetImport() {
  if (scriptAction.value === 'file' || scriptAction.value === 'validate') activeScript?.abort()
  scriptPreview.value = ''
  importedTitle.value = ''
  clearScriptFeedback()
}

function closeImport() {
  if (naming.value !== 'import') resetImport()
}

function beginImportTask() {
  if (!validatedScript.value) return
  importCandidate.value = validatedScript.value
  importVisible.value = false
  openNameDialog('import')
}

function clearScriptFeedback() {
  scriptError.value = ''
  scriptStatus.value = ''
  validatedScript.value = undefined
}

async function runScriptAction(action: ScriptAction, request: (signal: AbortSignal) => Promise<void>) {
  if (scriptBusy.value) return
  const run = new AbortController()
  activeScript = run
  scriptAction.value = action
  try {
    await request(run.signal)
    return !run.signal.aborted
  } catch (err) {
    if (run.signal.aborted) return
    const feedback = action === 'plan' ? aiScriptError : action === 'export' ? exportError : scriptError
    feedback.value = err instanceof Error ? err.message : '脚本操作失败，请重试。'
  } finally {
    if (activeScript === run) {
      activeScript = undefined
      scriptAction.value = undefined
    }
  }
}

function prepareWithAI() {
  aiScriptError.value = ''
  resetImport()
  void runScriptAction('plan', async (signal) => {
    const script = await planDialogue(sourceText.value.trim(), signal)
    if (signal.aborted) return
    scriptPreview.value = JSON.stringify(script, null, 2)
    validatedScript.value = script
    importVisible.value = true
  })
}

function previewScriptFile(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  input.value = ''
  clearScriptFeedback()
  scriptPreview.value = ''
  importedTitle.value = file.name.replace(/\.json$/i, '').slice(0, 120)
  void runScriptAction('file', async (signal) => {
    let text: string
    try {
      text = await file.text()
    } catch {
      throw new Error('无法读取所选文件，请重试或粘贴 JSON 内容。')
    }
    if (signal.aborted) return
    scriptPreview.value = text.replace(/^\uFEFF/, '')
    await parsePreview(signal)
  })
}

async function parsePreview(signal: AbortSignal) {
  let value: unknown
  try {
    value = JSON.parse(scriptPreview.value.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('JSON 格式不正确，请修正后再校验。')
  }
  const script = await validateDialogueScript(value, signal, 'draft')
  if (!signal.aborted) validatedScript.value = script
}

function validatePreview() {
  clearScriptFeedback()
  void runScriptAction('validate', parsePreview)
}

function replaceFromPreview() {
  const script = validatedScript.value
  if (!script) return
  void runScriptAction('replace', async (signal) => {
    try {
      await ElMessageBox.confirm('当前角色和台词会被替换。确认后可继续编辑，保存时才会更新任务。', '替换当前台本？', {
        type: 'warning', confirmButtonText: '替换台本', cancelButtonText: '取消',
      })
    } catch {
      return
    }
    if (signal.aborted) return
    store.replaceDraft(script)
    fallbackStatus.value = ''
    error.value = ''
    importVisible.value = false
    await nextTick()
    rolesHeading.value?.focus()
  })
}

function exportScript() {
  void runScriptAction('export', async (signal) => {
    exportError.value = ''
    const script = await validateDialogueScript(draft.value, signal, 'draft')
    if (signal.aborted) return
    const url = URL.createObjectURL(new Blob([JSON.stringify(script, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    const name = (task.value?.title ?? 'easyvoice-dialogue').replace(/[\\/:*?"<>|]/g, '-').trim()
    link.download = `${name || 'easyvoice-dialogue'}.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    scriptStatus.value = '已发起 JSON 下载。'
  })
}

async function cancelBackground() {
  if (scriptBusy.value) return
  error.value = ''
  try {
    await cancelGeneration()
  } catch (err) {
    error.value = err instanceof Error ? err.message : '无法取消对话生成，请重试。'
  }
}

function cancelFallback() {
  fallbackRun?.abort()
  fallbackRun = undefined
  fallbackBusy.value = false
  fallbackStatus.value = '已取消生成。'
}

async function generate() {
  if (scriptBusy.value || task.value?.status === 'generating' || taskConflict.value) return
  error.value = ''
  fallbackStatus.value = ''
  let script: DialogueScript
  try {
    script = currentScript()
  } catch (err) {
    error.value = (err as Error).message
    return
  }
  if (task.value) {
    try {
      await submitGeneration()
    } catch (err) {
      error.value = err instanceof Error ? err.message : '无法提交对话生成，请重试。'
    }
    return
  }
  if (!tasksUnavailable.value) {
    openNameDialog('draft')
    return
  }

  const run = new AbortController()
  fallbackRun = run
  fallbackBusy.value = true
  fallbackStatus.value = '正在直接合成对话，请勿关闭页面。'
  try {
    const { audio, file } = await generateDialogue(script, run.signal)
    if (fallbackRun !== run) return
    if (localResult.value) URL.revokeObjectURL(localResult.value.url)
    localResult.value = { file, url: URL.createObjectURL(audio) }
    fallbackStatus.value = '对话已生成。'
  } catch (err) {
    if (fallbackRun !== run) return
    fallbackStatus.value = ''
    error.value = err instanceof Error ? err.message : '生成失败，请重试。'
  } finally {
    if (fallbackRun === run) {
      fallbackRun = undefined
      fallbackBusy.value = false
    }
  }
}

function handleSaveShortcut(event: KeyboardEvent) {
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's' || importVisible.value || naming.value) return
  if (scriptBusy.value || tasksUnavailable.value) return
  event.preventDefault()
  if (task.value) void saveTask()
  else openNameDialog('draft')
}

onMounted(() => {
  void loadVoices()
  void loadAzureVoices()
  void loadAiConfig()
  window.addEventListener('keydown', handleSaveShortcut)
})
onBeforeUnmount(() => {
  fallbackRun?.abort()
  fallbackRun = undefined
  activeScript?.abort()
  window.removeEventListener('keydown', handleSaveShortcut)
  if (localResult.value) URL.revokeObjectURL(localResult.value.url)
})
</script>

<style scoped lang="less">
.dialogue-page {
  max-width: var(--ev-page-max);
  margin: 0 auto;
  padding: clamp(24px, 5vw, 52px) 0 40px;
}
.page-heading { display: flex; justify-content: space-between; align-items: end; flex-wrap: wrap; gap: 16px; margin-bottom: 24px; }
.workspace, .workbench { display: grid; gap: 16px; align-items: start; min-width: 0; }
@media @bp-desktop {
  .workspace { grid-template-columns: minmax(220px, 1fr) minmax(0, 3.4fr); }
  .workspace > aside { position: sticky; top: calc(var(--ev-header-h) + 12px); }
}
.task-heading { min-width: 0; }
.task-heading h2 { overflow-wrap: anywhere; }
.eyebrow { font-size: 13px; color: var(--ev-muted); margin-bottom: 2px; }
.conflict { display: grid; gap: 8px; justify-items: start; }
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
.task-tools { display: grid; gap: 8px; }
.task-tools .section-heading { margin-bottom: 0; }
.script-tools > summary { font-weight: 600; }
.script-fields { display: grid; gap: 12px; }
.script-json { font-family: monospace; }
.import-preview { padding: 12px; border: 1px solid var(--ev-border); border-radius: var(--ev-radius); overflow-wrap: anywhere; }
.import-preview h3 { margin: 0 0 8px; font-size: 15px; }
.preview-roles { display: flex; flex-wrap: wrap; gap: 6px; padding: 0; margin: 0 0 10px; list-style: none; }
.preview-roles li { border: 1px solid var(--ev-border); border-radius: 6px; padding: 3px 8px; }
.preview-lines { display: grid; gap: 8px; margin: 0 0 12px; padding-inline-start: 24px; }
.preview-lines .hint { display: block; }
.import-preview .output-actions { margin-top: 12px; }
.setting-problem { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; overflow-wrap: anywhere; }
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
.editor select { text-overflow: ellipsis; }
.line-controls { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media @bp-phone {
  .line-controls { grid-template-columns: minmax(0, 1fr); }
}
.prosody { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.line-actions { justify-content: flex-end; }
.output { margin-top: 16px; }
#dialogue-current-task, #dialogue-roles, textarea { scroll-margin-top: calc(var(--ev-header-h) + 12px); }
.output > p + p { margin-top: 8px; }
.result { display: grid; gap: 8px; margin: 12px 0; }
.download { color: var(--ev-accent-active); }
audio { width: 100%; max-width: 560px; }
.download { display: inline-flex; min-height: var(--ev-touch); align-items: center; padding: 0 8px; }
.error, .voice-error { color: var(--ev-danger); }
</style>
