<template>
  <div class="dialogue-page">
    <header class="studio-hero">
      <div class="hero-main">
        <div class="hero-badge">
          <Mic2 :size="15" aria-hidden="true" />
          <span>声演工坊 · 多人台本</span>
        </div>
        <h1>对话配音</h1>
        <p class="hero-desc">为每个角色定制音色、语速与声线韵律，逐句编排情绪、停顿与试听，一键合成自然流畅的多人对话。</p>
        <div class="hero-stats" aria-label="台本统计">
          <span class="stat-pill"><Users :size="13" aria-hidden="true" />{{ store.roles.length }} 个角色</span>
          <span class="stat-pill"><MessageSquareQuote :size="13" aria-hidden="true" />{{ store.lines.length }} 句台词</span>
          <span class="stat-pill"><Type :size="13" aria-hidden="true" />{{ totalChars }} 字</span>
          <span v-if="totalPauseSeconds > 0" class="stat-pill"><Clock :size="13" aria-hidden="true" />停顿 {{ totalPauseSeconds.toFixed(1) }}s</span>
        </div>
      </div>
      <div class="hero-actions">
        <el-button type="primary" native-type="button" :disabled="scriptBusy || tasksUnavailable" @click="openNameDialog('new')">
          <Plus :size="16" aria-hidden="true" />新建任务
        </el-button>
        <el-button class="ev-ghost" native-type="button" :disabled="scriptBusy" @click="openImport">
          <FileUp :size="16" aria-hidden="true" />导入 JSON
        </el-button>
        <el-button
          class="ev-ghost"
          :class="{ 'is-ai-active': aiPanelOpen }"
          native-type="button"
          @click="aiPanelOpen = !aiPanelOpen"
        >
          <Sparkles :size="16" aria-hidden="true" />AI 编排
        </el-button>
      </div>
    </header>

    <div class="workspace">
      <DialogueTaskList
        :tasks="tasks" :active-id="task?.id" :disabled="scriptBusy" :loading="taskPending"
        :unavailable="tasksUnavailable" @open="openTask" @refresh="loadTasks()"
      />

      <section class="workbench" aria-label="台本编辑器">
        <section class="studio-panel task-bar" aria-labelledby="dialogue-current-task">
          <div class="section-heading">
            <div class="task-heading">
              <div class="task-title-row">
                <span class="eyebrow">当前台本</span>
                <span v-if="task" class="task-status-chip" :data-status="task.status">{{ taskStatusLabel[task.status] }}</span>
                <span v-if="task" class="revision-chip">v{{ task.revision }}</span>
                <span v-if="task && taskDirty" class="dirty-chip">未保存</span>
                <span v-else-if="task" class="saved-chip">已保存</span>
              </div>
              <h2 id="dialogue-current-task" ref="taskHeading" tabindex="-1">{{ task?.title ?? '本地草稿' }}</h2>
            </div>
            <div class="output-actions">
              <el-button v-if="task" class="ev-ghost" native-type="button" :disabled="scriptBusy || taskConflict" @click="openNameDialog('rename')">重命名</el-button>
              <el-button v-if="task" type="primary" plain native-type="button" :disabled="!taskDirty || taskConflict || scriptBusy" @click="saveTask()">
                <Save :size="15" aria-hidden="true" />保存台本
              </el-button>
              <el-button v-else class="ev-ghost" native-type="button" :disabled="scriptBusy || tasksUnavailable" @click="openNameDialog('draft')">将草稿存为任务</el-button>
              <el-button class="ev-ghost" native-type="button" :loading="scriptAction === 'export'" :disabled="scriptBusy" @click="exportScript">
                <Download :size="15" aria-hidden="true" />导出 JSON
              </el-button>
            </div>
          </div>

          <p v-if="!task" class="hint">草稿自动保存在当前浏览器；存为任务后，可随时切换恢复、提交后台合成或由本地 Agent 编辑。</p>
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

        <transition name="el-fade-in">
          <section v-if="aiPanelOpen" class="studio-panel ai-panel" aria-label="AI 编排台本">
            <div class="section-heading">
              <div class="ai-title">
                <Sparkles :size="17" class="ai-icon" aria-hidden="true" />
                <h3>AI 智能编排台本</h3>
              </div>
              <button type="button" class="close-panel-btn" aria-label="收起 AI 编排" @click="aiPanelOpen = false">
                <X :size="16" aria-hidden="true" />
              </button>
            </div>
            <div class="script-fields">
              <p v-if="aiConfigState === 'loading'" class="hint" role="status">正在检查服务器 AI 配置…</p>
              <div v-else-if="aiConfigState === 'error'" class="voice-error">
                <p role="alert">无法读取服务器 AI 配置。</p>
                <el-button native-type="button" @click="loadAiConfig">重试</el-button>
              </div>
              <template v-else-if="aiConfig?.available">
                <label class="ai-label">
                  <span>粘贴故事、文章或对话草稿</span>
                  <textarea
                    v-model="sourceText"
                    rows="4"
                    maxlength="12000"
                    :disabled="scriptBusy"
                    placeholder="输入一段原文，AI 会自动拆分角色、分配音色与情绪并生成可预览的台本 JSON…"
                    aria-describedby="dialogue-ai-privacy"
                  />
                </label>
                <div class="ai-footer">
                  <p id="dialogue-ai-privacy" class="hint">将发送给服务器 AI（{{ aiConfig.model }} · {{ aiConfig.host }}），生成预览不会直接覆盖当前台本。</p>
                  <el-button type="primary" native-type="button" :loading="scriptAction === 'plan'" :disabled="scriptBusy || !sourceText.trim()" @click="prepareWithAI">
                    <Sparkles :size="15" aria-hidden="true" />生成台本预览
                  </el-button>
                </div>
              </template>
              <p v-else class="hint">服务器尚未配置 AI 编排。可以手动编辑或导入 JSON。</p>
              <p v-if="aiScriptError" class="error" role="alert">{{ aiScriptError }}</p>
            </div>
          </section>
        </transition>

        <form novalidate @submit.prevent="generate">
          <div class="editor">
            <section class="studio-panel roles-panel" aria-labelledby="dialogue-roles">
              <div class="section-heading">
                <div>
                  <h2 id="dialogue-roles" ref="rolesHeading" tabindex="-1">角色声线</h2>
                  <p class="hint">设定角色音色与韵律，支持随时试听效果。</p>
                </div>
                <el-button class="ev-ghost" native-type="button" :disabled="editorLocked" @click="addRole">
                  <Plus :size="15" aria-hidden="true" />添加角色
                </el-button>
              </div>

              <div v-if="voiceError" class="voice-error">
                <p role="alert">Microsoft Edge 音色列表加载失败。</p>
                <el-button size="small" native-type="button" @click="loadVoices">重试</el-button>
              </div>
              <div v-if="mingVoiceError" class="voice-error">
                <p role="alert">Ming 音色或情绪列表加载失败。</p>
                <el-button size="small" native-type="button" @click="loadVoices">重试</el-button>
              </div>
              <div v-if="azureVoiceError" class="voice-error">
                <p role="alert">Microsoft Azure 音色目录暂不可用或尚未配置。</p>
                <el-button size="small" native-type="button" @click="loadAzureVoices">重试</el-button>
              </div>

              <div class="cards-stack">
                <DialogueRoleCard
                  v-for="(role, index) in store.roles"
                  :key="role.id"
                  :role="role"
                  :index="index"
                  :color="getRoleColor(index)"
                  :voice-key="voiceKey(role)"
                  :voice-options="voiceOptions"
                  :loading-voices="loadingVoices"
                  :voice-problem="voiceProblems.get(role.id)"
                  :line-count="roleLineCounts.get(role.id) ?? 0"
                  :can-delete="store.roles.length > 1 && !usedRoles.has(role.id)"
                  :disabled="editorLocked"
                  :audition-state="roleAuditionState(role.id)"
                  @select-voice="selectVoice"
                  @remove="store.removeRole"
                  @audition="auditionRole"
                />
              </div>
            </section>

            <section class="studio-panel lines-panel" aria-labelledby="dialogue-lines">
              <div class="section-heading">
                <div>
                  <h2 id="dialogue-lines">台词编排</h2>
                  <p class="hint">按顺序合成播放，点击角色标签可一键切换说话人。</p>
                </div>
                <span class="line-total-badge">共 {{ store.lines.length }} 句</span>
              </div>

              <div class="cards-stack">
                <DialogueLineCard
                  v-for="(line, index) in store.lines"
                  :key="line.id"
                  :line="line"
                  :index="index"
                  :total-lines="store.lines.length"
                  :roles="store.roles"
                  :color="lineRoleColor(line.roleId)"
                  :emotion-info="lineEmotion.get(line.id)"
                  :has-voice="lineHasVoice(line.roleId)"
                  :can-audition="!!line.text.trim() && lineHasVoice(line.roleId)"
                  :audition-state="lineAuditionState(line.id)"
                  :disabled="editorLocked"
                  @move="store.moveLine"
                  @remove="store.removeLine"
                  @insert-after="insertLineAfter"
                  @duplicate="duplicateLine"
                  @audition="auditionLine"
                />
              </div>

              <button type="button" class="add-line-banner" :disabled="editorLocked" @click="addLine">
                <Plus :size="17" aria-hidden="true" />
                <span>添加下一句台词</span>
              </button>
            </section>
          </div>

          <section class="studio-panel output-panel" aria-labelledby="dialogue-output">
            <div class="output-top">
              <div class="output-info">
                <div class="output-title-row">
                  <AudioLines :size="18" class="output-icon" aria-hidden="true" />
                  <h2 id="dialogue-output">音频合成与导出</h2>
                </div>
                <p v-if="outputStatus" class="hint" role="status">{{ outputStatus }}</p>
                <p v-if="error" class="error" role="alert">{{ error }}</p>
                <p v-else-if="!result && !outputStatus && !task?.message" class="hint">完成角色与台词编排后，点击右侧按钮生成完整对话 MP3 与 SRT 字幕。</p>
                <p v-if="task?.message" class="hint" role="status">{{ task.message }}</p>
              </div>

              <div class="output-actions">
                <el-button
                  type="primary" size="large" native-type="submit"
                  :loading="generationAction === 'submit' || fallbackBusy"
                  :disabled="scriptBusy || task?.status === 'generating' || taskConflict"
                >
                  <Sparkles :size="16" aria-hidden="true" />{{ !task && tasksUnavailable ? '直接生成对话' : '生成完整对话' }}
                </el-button>
                <el-button
                  v-if="task?.status === 'generating'" class="ev-ghost" size="large" native-type="button"
                  :loading="generationAction === 'cancel'" :disabled="scriptBusy || cancellationRequested" @click="cancelBackground"
                >取消生成</el-button>
                <el-button v-else-if="fallbackBusy" class="ev-ghost" size="large" native-type="button" @click="cancelFallback">取消生成</el-button>
              </div>
            </div>

            <div v-if="result" class="result-card">
              <div class="result-meta">
                <span class="result-badge">已就绪</span>
                <span class="hint">
                  最近一次生成的对话
                  <span v-if="task && (task.generatedRevision !== task.revision || taskDirty)" class="stale-warn"> · 台本已更新，此音频对应旧版本</span>
                </span>
              </div>
              <div class="result-player-row">
                <audio :key="result.url" :src="result.url" controls preload="metadata" aria-label="试听对话" />
                <div class="download-group">
                  <a class="download-btn is-primary" :href="downloadFile(result.file)" :download="result.file">
                    <Download :size="15" aria-hidden="true" />下载 MP3
                  </a>
                  <a class="download-btn" :href="downloadFile(result.file.replace(/\.mp3$/i, '.srt'))">
                    <FileText :size="15" aria-hidden="true" />下载 SRT
                  </a>
                </div>
              </div>
            </div>

            <p class="output-footnote">
              {{ task ? '系统会自动保存当前修改，并提交后台合成任务。' : tasksUnavailable ? '当前部署不支持后台任务；请保持页面打开，直到直接生成完成。' : '点击「生成完整对话」时，如尚未保存为任务将提示命名保存。' }}
            </p>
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
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  AudioLines, Clock, Download, FileText, FileUp, MessageSquareQuote, Mic2, Plus, Save, Sparkles, Type, Users, X,
} from 'lucide-vue-next'
import DialogueLineCard from '@/components/DialogueLineCard.vue'
import DialogueRoleCard, { type VoiceSelectOption } from '@/components/DialogueRoleCard.vue'
import DialogueTaskList from '@/components/DialogueTaskList.vue'
import DialogueTaskNameDialog from '@/components/DialogueTaskNameDialog.vue'
import {
  downloadFile, generateDialogue, getAzureVoices, getLlmConfig, getMingVoices, getVoiceList, planDialogue, validateDialogueScript,
  type AzureVoice, type DialogueEngine, type DialogueScript, type LlmServerConfig, type MingVoiceCatalog, type Voice,
} from '@/api/tts'
import { useDialogueStore } from '@/stores/dialogue'
import { taskStatusLabel, useDialogueTasks } from '@/stores/dialogueTasks'
import {
  buildDialogueScript, dialogueLineEmotion, dialogueRoleEngine, dialogueRoleVoice, type DialogueLine, type DialogueRole,
} from '@/utils/dialogue'
import { getRoleColor } from '@/utils/dialogueStudio'
import { friendlyVoiceName } from '@/utils/format'
import { mapZHVoiceName } from '@/utils'

const engineLabel: Record<DialogueEngine, string> = { edge: 'Microsoft Edge', ming: 'Ming 本地', azure: 'Microsoft Azure' }

type LineEmotion = NonNullable<ReturnType<typeof dialogueLineEmotion>>

const store = useDialogueStore()
const {
  task, tasks, draft, pending: taskPending, dirty: taskDirty, conflict: taskConflict,
  problem: taskProblem, notice: taskNotice, load: loadTasks, create: createTask, save: saveTask,
  reload: reloadTask, submit: submitGeneration, cancel: cancelGeneration, generationAction, cancellationRequested,
  unavailable: tasksUnavailable,
} = useDialogueTasks()

const aiPanelOpen = ref(false)

async function openTask(id: string) {
  if (id === task.value?.id) return
  stopAudition()
  await loadTasks(id)
  if (task.value?.id === id) taskHeading.value?.focus()
}

const usedRoles = computed(() => new Set(store.lines.map((line) => line.roleId)))
const roleLineCounts = computed(() => {
  const counts = new Map<DialogueRole['id'], number>()
  for (const line of store.lines) counts.set(line.roleId, (counts.get(line.roleId) ?? 0) + 1)
  return counts
})
const roleIndexMap = computed(() => new Map(store.roles.map((r, i) => [r.id, i])))
const lineRoleColor = (roleId: DialogueRole['id']) => getRoleColor(roleIndexMap.value.get(roleId) ?? 0)
const lineHasVoice = (roleId: DialogueRole['id']) => {
  const role = store.roles.find((r) => r.id === roleId)
  return !!role?.voice && !voiceProblems.value.has(role.id)
}

const totalChars = computed(() => store.lines.reduce((sum, l) => sum + l.text.trim().length, 0))
const totalPauseSeconds = computed(() =>
  store.lines.reduce((sum, l) => {
    const before = typeof l.pauseBeforeSeconds === 'number' && Number.isFinite(l.pauseBeforeSeconds) ? l.pauseBeforeSeconds : 0
    const after = typeof l.pauseSeconds === 'number' && Number.isFinite(l.pauseSeconds) ? l.pauseSeconds : 0
    return sum + before + after
  }, 0)
)

const edgeVoices = shallowRef<Voice[]>()
const mingCatalog = shallowRef<MingVoiceCatalog>()
const azureVoices = shallowRef<AzureVoice[]>()
const loadingAzureVoices = ref(false)
const voiceKey = (role: DialogueRole) => role.voice ? `${dialogueRoleEngine(role) ?? 'edge'}:${dialogueRoleVoice(role)}` : ''
const catalogOptions = computed(() => {
  const options = new Map<string, VoiceSelectOption>()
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

// Single-item audition state (for both role voice preview and per-line preview)
const auditionTarget = ref<{ kind: 'role' | 'line'; key: string; state: 'loading' | 'playing' }>()
let auditionAbort: AbortController | undefined
let auditionAudio: HTMLAudioElement | undefined
let auditionUrl: string | undefined

function stopAudition() {
  auditionAbort?.abort()
  auditionAbort = undefined
  if (auditionAudio) {
    auditionAudio.pause()
    auditionAudio.src = ''
    auditionAudio = undefined
  }
  if (auditionUrl) {
    URL.revokeObjectURL(auditionUrl)
    auditionUrl = undefined
  }
  auditionTarget.value = undefined
}

function roleAuditionState(roleId: DialogueRole['id']): 'idle' | 'loading' | 'playing' {
  const t = auditionTarget.value
  return t?.kind === 'role' && t.key === String(roleId) ? t.state : 'idle'
}

function lineAuditionState(lineId: number): 'idle' | 'loading' | 'playing' {
  const t = auditionTarget.value
  return t?.kind === 'line' && t.key === String(lineId) ? t.state : 'idle'
}

async function runAudition(kind: 'role' | 'line', key: string, script: DialogueScript) {
  const current = auditionTarget.value
  const isSame = current?.kind === kind && current.key === key
  stopAudition()
  if (isSame) return

  const controller = new AbortController()
  auditionAbort = controller
  auditionTarget.value = { kind, key, state: 'loading' }

  try {
    const { audio } = await generateDialogue(script, controller.signal)
    if (controller.signal.aborted) return
    const url = URL.createObjectURL(audio)
    auditionUrl = url
    const player = new Audio(url)
    auditionAudio = player
    player.onended = () => stopAudition()
    player.onerror = () => {
      stopAudition()
      ElMessage.error('试听音频播放失败')
    }
    auditionTarget.value = { kind, key, state: 'playing' }
    await player.play()
  } catch (err) {
    if (controller.signal.aborted) return
    stopAudition()
    ElMessage.error(err instanceof Error ? err.message : '试听合成失败，请稍后重试')
  }
}

function auditionRole(role: DialogueRole) {
  if (!role.voice) return
  try {
    const sampleName = role.name.trim() || '角色'
    const script = buildDialogueScript(
      [role],
      [{ id: 0, roleId: role.id, text: `你好，我是${sampleName}，这是当前的音色与韵律试听。`, pauseSeconds: 0 }]
    )
    void runAudition('role', String(role.id), script)
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : '当前角色设置无法试听')
  }
}

function auditionLine(line: DialogueLine) {
  const role = store.roles.find((r) => r.id === line.roleId)
  if (!role) return
  try {
    const script = buildDialogueScript([role], [{ ...line, pauseBeforeSeconds: 0, pauseSeconds: 0 }])
    void runAudition('line', String(line.id), script)
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : '当前台词无法试听')
  }
}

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

async function insertLineAfter(index: number) {
  const line = store.insertLineAfter(index)
  await nextTick()
  document.getElementById(`dialogue-line-${line.id}`)?.focus()
}

async function duplicateLine(index: number) {
  const line = store.duplicateLine(index)
  if (!line) return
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
    stopAudition()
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
  stopAudition()
  fallbackRun?.abort()
  fallbackRun = undefined
  activeScript?.abort()
  window.removeEventListener('keydown', handleSaveShortcut)
  if (localResult.value) URL.revokeObjectURL(localResult.value.url)
})
</script>

<style scoped lang="less">
.dialogue-page {
  max-width: 1240px;
  margin: 0 auto;
  padding: clamp(20px, 4vw, 36px) 0 48px;
}

.studio-hero {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 18px;
  padding: clamp(18px, 3vw, 28px);
  margin-bottom: 20px;
  border-radius: 18px;
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.94) 0%, rgba(238, 242, 255, 0.88) 100%);
  border: 1px solid rgba(255, 255, 255, 0.9);
  box-shadow: 0 8px 30px rgba(30, 41, 59, 0.06);
  backdrop-filter: blur(14px);
}
.hero-main {
  display: grid;
  gap: 8px;
  max-width: 680px;
}
.hero-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(94, 106, 210, 0.12);
  color: var(--ev-accent-active);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
h1 {
  margin: 0;
  font-size: clamp(26px, 3.6vw, 34px);
  font-weight: 800;
  letter-spacing: -0.02em;
  color: #0f172a;
}
.hero-desc {
  margin: 0;
  color: #475569;
  font-size: 14px;
  line-height: 1.6;
}
.hero-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
}
.stat-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid #e2e8f0;
  color: #334155;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.is-ai-active {
  border-color: var(--ev-accent) !important;
  color: var(--ev-accent-active) !important;
  background: #eef2ff !important;
}

.workspace,
.workbench {
  display: grid;
  gap: 16px;
  align-items: start;
  min-width: 0;
}
@media @bp-desktop {
  .workspace {
    grid-template-columns: minmax(230px, 270px) minmax(0, 1fr);
  }
  .workspace > aside {
    position: sticky;
    top: calc(var(--ev-header-h) + 14px);
  }
}

.studio-panel {
  min-width: 0;
  padding: clamp(14px, 2vw, 20px);
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(226, 232, 240, 0.9);
  border-radius: 16px;
  box-shadow: 0 4px 20px rgba(15, 23, 42, 0.05);
}

.task-bar {
  display: grid;
  gap: 8px;
}
.task-heading {
  min-width: 0;
  display: grid;
  gap: 4px;
}
.task-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.eyebrow {
  font-size: 12px;
  font-weight: 600;
  color: #64748b;
}
.task-status-chip,
.revision-chip,
.dirty-chip,
.saved-chip {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}
.task-status-chip {
  background: #f1f5f9;
  color: #475569;
}
.task-status-chip[data-status='completed'] {
  background: #ecfdf5;
  color: #059669;
}
.task-status-chip[data-status='generating'] {
  background: #eef2ff;
  color: var(--ev-accent);
}
.task-status-chip[data-status='failed'],
.task-status-chip[data-status='interrupted'] {
  background: #fef2f2;
  color: var(--ev-danger);
}
.revision-chip {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  color: #64748b;
}
.dirty-chip {
  background: #fffbeb;
  color: #b45309;
}
.saved-chip {
  background: #f0fdf4;
  color: #15803d;
}
.task-heading h2 {
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  color: #0f172a;
  overflow-wrap: anywhere;
}

.ai-panel {
  border-color: rgba(94, 106, 210, 0.25);
  background: linear-gradient(180deg, rgba(238, 242, 255, 0.55) 0%, rgba(255, 255, 255, 0.96) 100%);
}
.ai-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ai-title h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}
.ai-icon {
  color: var(--ev-accent);
}
.close-panel-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #64748b;
  cursor: pointer;
}
.close-panel-btn:hover {
  background: rgba(0, 0, 0, 0.05);
  color: #0f172a;
}
.ai-label {
  display: grid;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: #334155;
}
.ai-label textarea {
  width: 100%;
  padding: 10px 12px;
  font: inherit;
  font-size: 14px;
  color: var(--ev-text);
  background: #fff;
  border: 1px solid #dbe0ea;
  border-radius: 10px;
  resize: vertical;
}
.ai-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.editor {
  display: grid;
  gap: 16px;
  align-items: start;
}
@media @bp-desktop {
  .editor {
    grid-template-columns: minmax(310px, 1.05fr) minmax(0, 1.55fr);
  }
  .roles-panel {
    position: sticky;
    top: calc(var(--ev-header-h) + 14px);
    max-height: calc(100vh - var(--ev-header-h) - 28px);
    max-height: calc(100dvh - var(--ev-header-h) - 28px);
    display: flex;
    flex-direction: column;
  }
  .roles-panel .cards-stack {
    overflow-y: auto;
    padding: 2px 4px 4px 2px;
    margin: -2px -4px -4px -2px;
  }
}

.section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}
.section-heading h2 {
  margin: 0 0 2px;
  font-size: 17px;
  font-weight: 700;
  color: #0f172a;
}
.line-total-badge {
  padding: 3px 10px;
  border-radius: 999px;
  background: #f1f5f9;
  color: #475569;
  font-size: 12px;
  font-weight: 600;
}

.cards-stack {
  display: grid;
  gap: 12px;
}

.add-line-banner {
  margin-top: 14px;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 46px;
  border: 1.5px dashed #cbd5e1;
  border-radius: 12px;
  background: #f8fafc;
  color: #475569;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}
.add-line-banner:hover:not(:disabled) {
  border-color: var(--ev-accent);
  background: #eef2ff;
  color: var(--ev-accent-active);
}
.add-line-banner:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.output-panel {
  margin-top: 16px;
  display: grid;
  gap: 14px;
}
.output-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
}
.output-info {
  display: grid;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.output-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.output-title-row h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}
.output-icon {
  color: var(--ev-accent);
}
.output-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.result-card {
  display: grid;
  gap: 10px;
  padding: 14px;
  border-radius: 12px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
}
.result-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.result-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: #ecfdf5;
  color: #059669;
  font-size: 11px;
  font-weight: 700;
}
.stale-warn {
  color: #b45309;
  font-weight: 600;
}
.result-player-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
.result-player-row audio {
  flex: 1;
  min-width: 220px;
  max-width: 560px;
}
.download-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.download-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  border-radius: 9px;
  border: 1px solid #dbe0ea;
  background: #fff;
  color: #334155;
  font-size: 13px;
  font-weight: 600;
  transition: all 0.15s ease;
}
.download-btn:hover {
  border-color: var(--ev-accent);
  color: var(--ev-accent-active);
}
.download-btn.is-primary {
  background: var(--ev-accent);
  border-color: var(--ev-accent);
  color: #fff;
}
.download-btn.is-primary:hover {
  background: var(--ev-accent-hover);
  color: #fff;
}
.output-footnote {
  margin: 0;
  font-size: 12px;
  color: #64748b;
}

.script-fields {
  display: grid;
  gap: 12px;
}
.script-fields label {
  display: grid;
  gap: 4px;
  color: var(--ev-text-2);
  font-size: 14px;
}
.script-fields input,
.script-fields textarea {
  width: 100%;
  min-width: 0;
  padding: 8px 10px;
  font: inherit;
  font-size: 14px;
  color: var(--ev-text);
  background: var(--ev-panel);
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
}
.script-json {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
.import-preview {
  padding: 12px;
  border: 1px solid var(--ev-border);
  border-radius: var(--ev-radius);
  overflow-wrap: anywhere;
}
.import-preview h3 {
  margin: 0 0 8px;
  font-size: 15px;
}
.preview-roles {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0;
  margin: 0 0 10px;
  list-style: none;
}
.preview-roles li {
  border: 1px solid var(--ev-border);
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 13px;
}
.preview-lines {
  display: grid;
  gap: 8px;
  margin: 0 0 12px;
  padding-inline-start: 24px;
}
.preview-lines .hint {
  display: block;
}
.import-preview .output-actions {
  margin-top: 12px;
}

.conflict {
  display: grid;
  gap: 8px;
  justify-items: start;
}
.voice-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px;
  margin-bottom: 10px;
  border-radius: 10px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: var(--ev-danger);
  font-size: 13px;
}
.hint {
  margin: 0;
  color: #64748b;
  font-size: 13px;
}
.error {
  margin: 0;
  color: var(--ev-danger);
  font-size: 13px;
}
.el-button {
  min-height: 38px;
  margin-left: 0;
}
.el-button svg {
  margin-right: 4px;
}
#dialogue-current-task,
#dialogue-roles {
  scroll-margin-top: calc(var(--ev-header-h) + 12px);
}
</style>
