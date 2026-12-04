<template>
  <aside class="task-list" aria-labelledby="dialogue-task-list">
    <header>
      <div>
        <h2 id="dialogue-task-list">任务列表</h2>
        <span class="count">{{ tasks.length }} 个任务</span>
      </div>
      <el-button class="ev-ghost" native-type="button" :disabled="disabled" @click="emit('refresh')">刷新</el-button>
    </header>
    <label v-if="tasks.length" class="search">
      搜索任务
      <input v-model="query" type="search" placeholder="输入任务名称" />
    </label>
    <p v-if="loading && !tasks.length" class="hint" role="status">正在读取任务…</p>
    <p v-else-if="unavailable" class="hint">当前部署未启用持久化任务。</p>
    <p v-else-if="!tasks.length" class="hint">还没有任务。新建台本，或从 JSON 导入一个任务。</p>
    <p v-else-if="!filtered.length" class="hint">没有匹配的任务。</p>
    <ul v-else>
      <li v-for="entry in filtered" :key="entry.id">
        <button
          type="button" class="task-item" :disabled="disabled"
          :aria-current="entry.id === activeId ? 'true' : undefined" @click="emit('open', entry.id)"
        >
          <span class="task-name">{{ entry.title }}</span>
          <span class="task-meta">
            <span class="badge" :data-status="entry.status">{{ taskStatusLabel[entry.status] }}</span>
            <time :datetime="entry.updatedAt">{{ date.format(new Date(entry.updatedAt)) }}</time>
          </span>
        </button>
      </li>
    </ul>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DialogueTaskSummary } from '@/api/tts'
import { taskStatusLabel } from '@/stores/dialogueTasks'

const props = defineProps<{
  tasks: DialogueTaskSummary[]
  activeId?: string
  disabled: boolean
  loading: boolean
  unavailable: boolean
}>()
const emit = defineEmits<{ open: [id: string]; refresh: [] }>()
const query = ref('')
const filtered = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase()
  return needle ? props.tasks.filter(({ title }) => title.toLocaleLowerCase().includes(needle)) : props.tasks
})
const date = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
</script>

<style scoped lang="less">
.task-list { background: var(--ev-panel); border: 1px solid var(--ev-border); border-radius: var(--ev-radius); min-width: 0; padding: 16px; }
header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
h2 { margin: 0; font-size: 17px; }
.count, .hint, .task-meta { color: var(--ev-muted); font-size: 13px; }
.hint { margin: 12px 0 0; }
.search { display: grid; gap: 4px; margin-top: 12px; color: var(--ev-text-2); font-size: 14px; }
input { min-width: 0; min-height: var(--ev-touch); padding: 8px 10px; font: inherit; font-size: 16px; color: var(--ev-text); background: var(--ev-panel); border: 1px solid var(--el-border-color); border-radius: var(--el-border-radius-base); }
ul { list-style: none; padding: 0 2px 2px; margin: 12px -2px -2px; display: grid; gap: 6px; max-height: min(55vh, 480px); overflow: auto; }
.task-item { display: grid; gap: 4px; text-align: left; width: 100%; min-height: var(--ev-touch); padding: 9px 10px; border: 1px solid var(--ev-border); border-radius: 8px; background: var(--ev-panel); color: var(--ev-text); font: inherit; cursor: pointer; }
.task-item:hover:not(:disabled) { border-color: var(--ev-accent); }
.task-item[aria-current='true'] { border-color: var(--ev-accent); background: var(--el-color-primary-light-9); }
.task-item:focus-visible, input:focus-visible { outline: 2px solid var(--ev-accent-active); outline-offset: 1px; }
.task-item:disabled { cursor: default; }
.task-name { font-weight: 600; overflow-wrap: anywhere; }
.task-meta { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; }
.badge { color: var(--ev-text-2); font-weight: 500; }
.badge[data-status='failed'], .badge[data-status='interrupted'] { color: var(--ev-danger); }
.el-button { min-height: var(--ev-touch); }
@media @bp-tablet { ul { max-height: 240px; } }
</style>
