import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { ElMessageBox } from 'element-plus'
import {
  cancelDialogueTask, createDialogueTask, DialogueTaskError, generateDialogueTask, getDialogueTask, listDialogueTasks, saveDialogueTask,
  type DialogueScript, type DialogueTask, type DialogueTaskSummary,
} from '@/api/tts'
import { buildDialogueDraft } from '@/utils/dialogue'
import { useDialogueStore } from './dialogue'

export const taskStatusLabel: Record<DialogueTaskSummary['status'], string> = {
  draft: '草稿', generating: '生成中', completed: '已生成', failed: '生成失败',
  cancelled: '已取消', interrupted: '生成中断',
}

function sameTaskState(left: DialogueTaskSummary | undefined, right: DialogueTaskSummary) {
  return left?.updatedAt === right.updatedAt && left.revision === right.revision && left.status === right.status &&
    left.file === right.file && left.generatedRevision === right.generatedRevision && left.message === right.message
}

export function useDialogueTasks() {
  const store = useDialogueStore()
  const route = useRoute()
  const router = useRouter()
  const tasks = shallowRef<DialogueTaskSummary[]>([])
  const task = shallowRef<DialogueTask>()
  const pending = ref(false)
  const generationAction = ref<'submit' | 'cancel'>()
  const cancellationRequests = reactive(new Set<string>())
  const cancellationRequested = computed(() => !!task.value && cancellationRequests.has(task.value.id))
  const locked = () => pending.value || !!generationAction.value
  const conflict = ref(false)
  const problem = ref('')
  const unavailable = ref(false)
  const notice = ref('')
  const snapshot = shallowRef('')
  const draft = computed(() => buildDialogueDraft(store.roles, store.lines))
  const dirty = computed(() => !!task.value && JSON.stringify(draft.value) !== snapshot.value)
  let alive = true
  let readVersion = 0
  let reading: number | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  function applyTask(entry: DialogueTask) {
    store.replaceDraft(entry.script)
    task.value = entry
    snapshot.value = JSON.stringify(draft.value)
    conflict.value = false
  }

  function updateList(entry: DialogueTask) {
    tasks.value = [entry, ...tasks.value.filter(({ id }) => id !== entry.id)]
  }

  function syncTask(entry: DialogueTask) {
    if (entry.revision !== task.value?.revision) {
      if (!dirty.value) {
        applyTask(entry)
        notice.value = '已同步最新台本。'
        return
      }
      conflict.value = true
    }
    task.value = entry
  }

  async function readTasks(interactive = false, id?: string) {
    if (!alive || locked() || (!interactive && (reading === readVersion || unavailable.value || document.hidden))) return
    if (interactive) {
      pending.value = true
      problem.value = ''
      notice.value = ''
    }
    const version = ++readVersion
    reading = version
    try {
      const records = await listDialogueTasks()
      if (!alive || version !== readVersion) return
      unavailable.value = false
      tasks.value = records
      for (const entry of records) {
        if (entry.status !== 'generating') cancellationRequests.delete(entry.id)
      }
      if (id) {
        const entry = await getDialogueTask(id)
        if (!alive || version !== readVersion) return
        if (entry.status !== 'generating') cancellationRequests.delete(entry.id)
        if (!sameTaskState(records.find((record) => record.id === entry.id), entry)) updateList(entry)
        applyTask(entry)
        await router.replace({ query: { ...route.query, task: entry.id } })
        return
      }
      const current = task.value
      const summary = current && records.find((entry) => entry.id === current.id)
      if (!current || !summary) return
      if (summary.revision !== current.revision) {
        const entry = await getDialogueTask(current.id)
        if (!alive || version !== readVersion) return
        if (entry.status !== 'generating') cancellationRequests.delete(entry.id)
        if (!sameTaskState(summary, entry)) updateList(entry)
        syncTask(entry)
      } else if (!sameTaskState(current, summary)) {
        task.value = { ...summary, script: current.script }
      }
    } catch (err) {
      if (!alive || version !== readVersion) return
      if (err instanceof DialogueTaskError && err.status === 403) unavailable.value = true
      if (interactive) problem.value = err instanceof Error ? err.message : '无法读取台本任务。'
    } finally {
      if (interactive) pending.value = false
      if (reading === version) reading = undefined
    }
  }

  async function load(id?: string) {
    if (locked() || (id && !(await canDiscard()))) return
    await readTasks(true, id)
  }

  async function updateGeneration(action: 'submit' | 'cancel', request: () => Promise<DialogueTask>) {
    if (!alive || locked()) return
    generationAction.value = action
    ++readVersion
    try {
      const entry = await request()
      if (!alive) return
      if (action === 'cancel' && entry.status === 'generating') cancellationRequests.add(entry.id)
      else cancellationRequests.delete(entry.id)
      updateList(entry)
      syncTask(entry)
    } finally {
      generationAction.value = undefined
    }
  }

  async function submit() {
    const entry = await save()
    if (!entry || entry.status === 'generating') return
    await updateGeneration('submit', () => generateDialogueTask(entry.id, entry.revision))
  }

  function cancel() {
    const current = task.value
    if (current?.status !== 'generating' || cancellationRequested.value) return
    return updateGeneration('cancel', () => cancelDialogueTask(current.id))
  }

  async function create(name: string, source?: DialogueScript, preserveCurrent = false): Promise<DialogueTask | undefined> {
    if (locked() || (!preserveCurrent && !(await canDiscard())) || !alive || locked()) return
    pending.value = true
    ++readVersion
    problem.value = ''
    notice.value = ''
    try {
      const script: DialogueScript = source ?? {
        version: 1,
        roles: [{ id: '1', name: '角色 A', voice: 'zh-CN-XiaoxiaoNeural' }],
        lines: [{ roleId: '1', text: '' }],
      }
      const entry = await createDialogueTask(name, script)
      if (!alive) return
      applyTask(entry)
      updateList(entry)
      await router.replace({ query: { ...route.query, task: entry.id } })
      notice.value = '任务已创建。'
      return entry
    } catch (err) {
      problem.value = err instanceof Error ? err.message : '无法创建台本任务。'
    } finally {
      pending.value = false
    }
  }

  async function save(newTitle?: string): Promise<DialogueTask | undefined> {
    const current = task.value
    if (!current || locked() || conflict.value) return
    if (newTitle === undefined ? !dirty.value : newTitle === current.title) return current
    pending.value = true
    ++readVersion
    problem.value = ''
    notice.value = ''
    try {
      const script = newTitle === undefined ? draft.value : current.script
      const name = newTitle ?? current.title
      const entry = await saveDialogueTask(current.id, current.revision, name, script)
      if (!alive) return
      task.value = entry
      if (newTitle === undefined) snapshot.value = JSON.stringify(script)
      updateList(entry)
      notice.value = newTitle === undefined ? '修改已保存。' : '任务已重命名。'
      return entry
    } catch (err) {
      conflict.value = err instanceof DialogueTaskError && err.status === 409
      problem.value = err instanceof Error ? err.message : '无法保存台本任务。'
    } finally {
      pending.value = false
    }
  }

  async function canDiscard() {
    if (!dirty.value && (task.value || !draft.value.lines.some(({ text }) => text.trim()))) return true
    try {
      await ElMessageBox.confirm('当前修改尚未保存。继续会放弃这些修改。', '未保存的修改', {
        confirmButtonText: '放弃修改', cancelButtonText: '继续编辑', type: 'warning',
      })
      return true
    } catch {
      return false
    }
  }

  function reload() {
    if (!task.value) return
    void load(task.value.id)
  }

  function beforeUnload(event: BeforeUnloadEvent) {
    if (!dirty.value) return
    event.preventDefault()
    event.returnValue = ''
  }

  onMounted(() => {
    const id = typeof route.query.task === 'string' ? route.query.task : undefined
    void readTasks(true, id)
    timer = setInterval(() => void readTasks(), 2500)
    window.addEventListener('beforeunload', beforeUnload)
  })
  onBeforeRouteLeave(() => !dirty.value || canDiscard())
  onBeforeUnmount(() => {
    alive = false
    clearInterval(timer)
    window.removeEventListener('beforeunload', beforeUnload)
  })

  return { tasks, task, pending, conflict, problem, notice, draft, dirty, unavailable, load, create, save, reload, submit, cancel, generationAction, cancellationRequested }
}
