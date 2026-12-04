import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { ElMessageBox } from 'element-plus'
import {
  createDialogueTask, DialogueTaskError, getDialogueTask, listDialogueTasks, saveDialogueTask,
  type DialogueScript, type DialogueTask, type DialogueTaskSummary,
} from '@/api/tts'
import { buildDialogueDraft } from '@/utils/dialogue'
import { useDialogueStore } from './dialogue'

export const taskStatusLabel: Record<DialogueTaskSummary['status'], string> = {
  draft: '草稿', generating: '生成中', completed: '已生成', failed: '生成失败',
  cancelled: '已取消', interrupted: '生成中断',
}

export function useDialogueTasks() {
  const store = useDialogueStore()
  const route = useRoute()
  const router = useRouter()
  const tasks = shallowRef<DialogueTaskSummary[]>([])
  const task = shallowRef<DialogueTask>()
  const pending = ref(false)
  const conflict = ref(false)
  const problem = ref('')
  const unavailable = ref(false)
  const notice = ref('')
  const snapshot = shallowRef('')
  const draft = computed(() => buildDialogueDraft(store.roles, store.lines))
  const dirty = computed(() => !!task.value && JSON.stringify(draft.value) !== snapshot.value)
  let alive = true
  let refreshing = false
  let timer: ReturnType<typeof setInterval> | undefined

  function applyTask(entry: DialogueTask) {
    store.replaceDraft(entry.script)
    task.value = entry
    snapshot.value = JSON.stringify(draft.value)
    conflict.value = false
  }

  async function load(id?: string, open = false, checkEdits = true) {
    if (pending.value) return
    if (open && checkEdits && !(await canDiscard())) return
    pending.value = true
    problem.value = ''
    notice.value = ''
    try {
      const [records, entry] = await Promise.all([listDialogueTasks(), id ? getDialogueTask(id) : undefined])
      if (!alive) return
      unavailable.value = false
      tasks.value = records
      if (entry && open) {
        applyTask(entry)
        await router.replace({ query: { ...route.query, task: entry.id } })
      }
    } catch (err) {
      unavailable.value = err instanceof DialogueTaskError && err.status === 403
      problem.value = err instanceof Error ? err.message : '无法读取台本任务。'
    } finally {
      pending.value = false
    }
  }

  async function create(name: string, source?: DialogueScript, preserveCurrent = false): Promise<DialogueTask | undefined> {
    if (pending.value || (!preserveCurrent && !(await canDiscard()))) return
    pending.value = true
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
      tasks.value = [entry, ...tasks.value]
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
    if (!current || pending.value || conflict.value) return
    if (newTitle === undefined ? !dirty.value : newTitle === current.title) return current
    pending.value = true
    problem.value = ''
    notice.value = ''
    try {
      const script = newTitle === undefined ? draft.value : current.script
      const name = newTitle ?? current.title
      const entry = await saveDialogueTask(current.id, current.revision, name, script)
      if (!alive) return
      task.value = entry
      if (newTitle === undefined) snapshot.value = JSON.stringify(script)
      tasks.value = [entry, ...tasks.value.filter(({ id }) => id !== entry.id)]
      notice.value = newTitle === undefined ? '修改已保存。' : '任务已重命名。'
      return entry
    } catch (err) {
      conflict.value = err instanceof DialogueTaskError && err.status === 409
      problem.value = err instanceof Error ? err.message : '无法保存台本任务。'
    } finally {
      pending.value = false
    }
  }

  async function refreshCurrent(force = false) {
    const current = task.value
    if (!current || pending.value || (!force && refreshing) || (!force && document.hidden)) return
    refreshing = true
    try {
      const entry = await getDialogueTask(current.id)
      if (!alive || pending.value || task.value !== current) return
      if (entry.revision !== current.revision) {
        if (dirty.value) {
          conflict.value = true
          return
        }
        applyTask(entry)
        notice.value = '已同步最新台本。'
      } else if (entry.status !== current.status || entry.updatedAt !== current.updatedAt) {
        task.value = entry
      }
      if (entry.updatedAt !== current.updatedAt) {
        tasks.value = [entry, ...tasks.value.filter(({ id }) => id !== entry.id)]
      }
    } catch {
      if (force) throw new Error('无法读取最新任务状态，请点击刷新任务。')
    } finally {
      refreshing = false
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
    void load(task.value.id, true)
  }

  function beforeUnload(event: BeforeUnloadEvent) {
    if (!dirty.value) return
    event.preventDefault()
    event.returnValue = ''
  }

  onMounted(() => {
    const id = typeof route.query.task === 'string' ? route.query.task : undefined
    void load(id, !!id, false)
    timer = setInterval(() => void refreshCurrent(), 2500)
    window.addEventListener('beforeunload', beforeUnload)
  })
  onBeforeRouteLeave(() => !dirty.value || canDiscard())
  onBeforeUnmount(() => {
    alive = false
    clearInterval(timer)
    window.removeEventListener('beforeunload', beforeUnload)
  })

  return { tasks, task, pending, conflict, problem, notice, draft, dirty, unavailable, load, create, save, reload, refreshCurrent }
}
