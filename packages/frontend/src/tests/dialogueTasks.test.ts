import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cancelDialogueTask, generateDialogueTask, getDialogueTask, listDialogueTasks, type DialogueTask } from '@/api/tts'
import { useDialogueStore } from '@/stores/dialogue'
import { useDialogueTasks } from '@/stores/dialogueTasks'

vi.mock(import('@/api/tts'), async (importOriginal) => ({
  ...await importOriginal(),
  listDialogueTasks: vi.fn(),
  getDialogueTask: vi.fn(),
  generateDialogueTask: vi.fn(),
  cancelDialogueTask: vi.fn(),
}))

const task = (id: string): DialogueTask => ({
  id, title: id, revision: 1, status: 'draft', message: null, file: null, generatedRevision: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  script: { version: 1, roles: [{ id: 'narrator', name: '旁白', voice: 'zh-CN-XiaoxiaoNeural' }],
    lines: [{ roleId: 'narrator', text: `${id} 的第一句` }] },
})

let unmount: (() => void) | undefined
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
})
afterEach(() => {
  unmount?.()
  unmount = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

async function mountTasks(id: string) {
  const pinia = createPinia()
  const router = createRouter({
    history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }],
  })
  await router.push({ path: '/', query: { task: id } })
  const wrapper = mount(defineComponent({ setup: useDialogueTasks, render: () => null }), {
    global: { plugins: [pinia, router] },
  })
  unmount = () => wrapper.unmount()
  await flushPromises()
  return { ui: wrapper.vm, editor: useDialogueStore(pinia) }
}

it('does not revert an accepted generation when an earlier poll arrives and tracks its output from another task', async () => {
  const first = task('A')
  const second = task('B')
  const generating = { ...first, status: 'generating' as const }
  const completed = { ...first, status: 'completed' as const, file: 'a.mp3', generatedRevision: 1 }
  vi.mocked(listDialogueTasks).mockResolvedValue([first, second])
  vi.mocked(getDialogueTask).mockImplementation(async (id) => id === 'A' ? first : second)
  vi.mocked(generateDialogueTask).mockResolvedValue(generating)
  const { ui, editor } = await mountTasks('A')

  let resolveOldPoll!: (entries: DialogueTask[]) => void
  vi.mocked(listDialogueTasks).mockReturnValueOnce(new Promise((resolve) => { resolveOldPoll = resolve }))
  vi.advanceTimersByTime(2500)
  await ui.submit()
  resolveOldPoll([first, second])
  await flushPromises()
  expect(ui.task?.status).toBe('generating')
  expect(ui.tasks.find(({ id }) => id === 'A')?.status).toBe('generating')

  vi.mocked(listDialogueTasks).mockResolvedValue([generating, second])
  await ui.load('B')
  editor.lines[0].text = '尚未保存的 B 台词'
  vi.mocked(listDialogueTasks).mockResolvedValue([completed, second])
  vi.advanceTimersByTime(2500)
  await flushPromises()
  expect(ui.tasks.find(({ id }) => id === 'A')).toMatchObject({ status: 'completed', file: 'a.mp3' })
  expect(ui.task?.id).toBe('B')
  expect(ui.dirty).toBe(true)
  expect(editor.lines[0].text).toBe('尚未保存的 B 台词')
})

it('updates output after cancellation without replacing edits when the server revision changed', async () => {
  const running: DialogueTask = { ...task('A'), status: 'generating', file: 'previous.mp3', generatedRevision: 1 }
  vi.mocked(listDialogueTasks).mockResolvedValue([running])
  vi.mocked(getDialogueTask).mockResolvedValue(running)
  vi.mocked(cancelDialogueTask).mockResolvedValue(running)
  const { ui, editor } = await mountTasks('A')
  editor.lines[0].text = '尚未保存的 A 台词'

  await ui.cancel()
  expect(ui.cancellationRequested).toBe(true)
  expect(ui.task?.status).toBe('generating')

  const cancelled: DialogueTask = {
    ...running, status: 'cancelled', message: '已取消生成。', revision: 2,
    script: { ...running.script, lines: [{ roleId: 'narrator', text: '其他客户端保存的台词' }] },
  }
  vi.mocked(listDialogueTasks).mockResolvedValue([cancelled])
  vi.mocked(getDialogueTask).mockResolvedValue(cancelled)
  vi.advanceTimersByTime(2500)
  await flushPromises()
  expect(ui.cancellationRequested).toBe(false)
  expect(ui.task).toMatchObject({ status: 'cancelled', file: 'previous.mp3', generatedRevision: 1 })
  expect(ui.conflict).toBe(true)
  expect(editor.lines[0].text).toBe('尚未保存的 A 台词')
})
