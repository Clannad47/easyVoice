<template>
  <el-dialog :model-value="visible" :title="heading" width="min(92vw, 440px)"
    :close-on-click-modal="false" :close-on-press-escape="!pending" :show-close="!pending"
    @update:model-value="(open: boolean) => { if (!open) emit('close') }" @opened="nameInput?.focus()">
    <form class="name-form" @submit.prevent="submit">
      <label for="dialogue-task-name">任务名称</label>
      <input id="dialogue-task-name" ref="nameInput" v-model="name" maxlength="120" required :disabled="pending" />
      <p v-if="description" class="hint">{{ description }}</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="actions">
        <el-button class="ev-ghost" native-type="button" :disabled="pending" @click="emit('close')">取消</el-button>
        <el-button type="primary" native-type="submit" :loading="pending" :disabled="!name.trim()">{{ submitLabel }}</el-button>
      </div>
    </form>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
const props = defineProps<{ visible: boolean; heading: string; initialTitle: string; submitLabel: string; pending: boolean; description?: string; error?: string }>()
const emit = defineEmits<{ close: []; submit: [name: string] }>()
const name = ref('')
const nameInput = ref<HTMLInputElement>()
watch(() => props.visible, (visible) => { if (visible) name.value = props.initialTitle })
function submit() {
  const trimmed = name.value.trim()
  if (trimmed && !props.pending) emit('submit', trimmed)
}
</script>

<style scoped lang="less">
.name-form { display: grid; gap: 8px; }
label { font-weight: 500; }
input { min-height: var(--ev-touch); min-width: 0; padding: 8px 10px; border: 1px solid var(--el-border-color); border-radius: var(--el-border-radius-base); color: var(--ev-text); background: var(--ev-panel); font: inherit; font-size: 16px; }
.hint, .error { margin: 0; font-size: 14px; }
.hint { color: var(--ev-muted); }
.error { color: var(--ev-danger); }
.actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.el-button { margin-left: 0; min-height: var(--ev-touch); }
</style>
