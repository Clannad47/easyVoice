<template>
  <aside class="task-list" aria-labelledby="dialogue-task-list">
    <header class="task-list-header">
      <div class="header-title">
        <h2 id="dialogue-task-list">台本任务</h2>
        <span class="count-pill">{{ tasks.length }}</span>
      </div>
      <button
        type="button"
        class="refresh-btn"
        :disabled="disabled"
        title="刷新任务列表"
        aria-label="刷新任务列表"
        @click="emit('refresh')"
      >
        <RefreshCw :size="15" :class="{ spin: loading }" aria-hidden="true" />
      </button>
    </header>

    <div v-if="tasks.length" class="search-box">
      <Search :size="14" class="search-icon" aria-hidden="true" />
      <label for="dialogue-task-search" class="sr-only">搜索任务</label>
      <input
        id="dialogue-task-search"
        v-model="query"
        type="search"
        placeholder="搜索任务名称…"
      />
    </div>

    <p v-if="loading && !tasks.length" class="hint" role="status">正在读取任务…</p>
    <p v-else-if="unavailable" class="hint">当前部署未启用持久化任务。</p>
    <p v-else-if="!tasks.length" class="hint">还没有任务。点击「新建任务」或导入 JSON 开始。</p>
    <p v-else-if="!filtered.length" class="hint">没有匹配的任务。</p>

    <ul v-else class="task-ul">
      <li v-for="entry in filtered" :key="entry.id">
        <button
          type="button"
          class="task-item"
          :disabled="disabled"
          :aria-current="entry.id === activeId ? 'true' : undefined"
          @click="emit('open', entry.id)"
        >
          <div class="task-item-top">
            <span class="status-dot" :data-status="entry.status" aria-hidden="true" />
            <span class="task-name">{{ entry.title }}</span>
          </div>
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
import { RefreshCw, Search } from 'lucide-vue-next'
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
const date = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
</script>

<style scoped lang="less">
.task-list {
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(226, 232, 240, 0.9);
  border-radius: 16px;
  min-width: 0;
  padding: 16px;
  box-shadow: 0 4px 20px rgba(15, 23, 42, 0.05);
}
.task-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.header-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ev-text);
}
.count-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: #eef2ff;
  color: var(--ev-accent);
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.refresh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #64748b;
  cursor: pointer;
  transition: all 0.15s ease;
}
.refresh-btn:hover:not(:disabled) {
  border-color: var(--ev-accent);
  color: var(--ev-accent);
  background: #f8fafc;
}
.refresh-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.search-box {
  position: relative;
  margin-top: 12px;
}
.search-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: #94a3b8;
  pointer-events: none;
}
.search-box input {
  width: 100%;
  min-width: 0;
  height: 36px;
  padding: 6px 10px 6px 32px;
  font: inherit;
  font-size: 13px;
  color: var(--ev-text);
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  transition: all 0.15s ease;
}
.search-box input:focus {
  outline: none;
  background: #fff;
  border-color: var(--ev-accent);
  box-shadow: 0 0 0 3px rgba(94, 106, 210, 0.12);
}

.hint {
  margin: 12px 0 0;
  color: #64748b;
  font-size: 13px;
  line-height: 1.5;
}

.task-ul {
  list-style: none;
  padding: 2px;
  margin: 12px -2px -2px;
  display: grid;
  gap: 6px;
  max-height: min(56vh, 500px);
  overflow: auto;
}
.task-item {
  display: grid;
  gap: 5px;
  text-align: left;
  width: 100%;
  min-height: var(--ev-touch);
  padding: 10px 12px;
  border: 1px solid #eef2f6;
  border-radius: 10px;
  background: #ffffff;
  color: var(--ev-text);
  font: inherit;
  cursor: pointer;
  transition: all 0.15s ease;
}
.task-item:hover:not(:disabled) {
  border-color: #cbd5e1;
  background: #f8fafc;
}
.task-item[aria-current='true'] {
  border-color: var(--ev-accent);
  background: linear-gradient(135deg, rgba(94, 106, 210, 0.08) 0%, rgba(124, 58, 237, 0.05) 100%);
  box-shadow: 0 2px 8px rgba(94, 106, 210, 0.12);
}
.task-item:disabled {
  cursor: default;
  opacity: 0.7;
}
.task-item-top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.status-dot {
  flex: 0 0 8px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #94a3b8;
}
.status-dot[data-status='completed'] {
  background: #10b981;
}
.status-dot[data-status='generating'] {
  background: var(--ev-accent);
  box-shadow: 0 0 0 3px rgba(94, 106, 210, 0.25);
  animation: pulse 1.4s ease-in-out infinite;
}
.status-dot[data-status='failed'],
.status-dot[data-status='interrupted'] {
  background: var(--ev-danger);
}
.task-name {
  font-size: 14px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.task-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
  padding-left: 16px;
  color: #64748b;
  font-size: 12px;
}
.badge {
  font-weight: 500;
}
.badge[data-status='completed'] {
  color: #059669;
}
.badge[data-status='generating'] {
  color: var(--ev-accent);
}
.badge[data-status='failed'],
.badge[data-status='interrupted'] {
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
@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}
@media @bp-tablet {
  .task-ul {
    max-height: 240px;
  }
}
</style>
