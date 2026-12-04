import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DialogueTaskStore } from '../src/storage/dialogueTasks'
import { dialogueDraftSchema } from '../src/schema/dialogue'

const script = dialogueDraftSchema.parse({
  version: 1,
  roles: [{ id: 'speaker', name: '', voice: '' }],
  lines: [{ roleId: 'speaker', text: '' }],
})

it('persists draft content, rejects stale writes, and keeps the generated version separate', () => {
  const store = new DialogueTaskStore(':memory:')
  try {
    const task = store.create('未完成台本', script)
    expect(task.status).toBe('draft')
    expect(store.get(task.id).script.lines[0].text).toBe('')
    const runId = store.begin(task.id, task.revision)
    expect(() => store.begin(task.id, task.revision)).toThrow('正在生成')
    const edited = { ...script, lines: [{ roleId: 'speaker', text: '新版台词。' }] }
    store.save(task.id, task.revision, task.title, edited)
    expect(() => store.save(task.id, task.revision, task.title, script)).toThrow('版本已更新')
    store.finish(task.id, runId, task.revision, { status: 'completed', file: 'first.mp3' })
    expect(store.get(task.id)).toMatchObject({ status: 'completed', revision: 2, generatedRevision: 1, script: edited })
    const nextRun = store.begin(task.id, 2)
    store.finish(task.id, nextRun, 2, { status: 'failed', message: '音色不可用' })
    expect(store.get(task.id)).toMatchObject({ status: 'failed', message: '音色不可用', file: 'first.mp3', generatedRevision: 1 })
    store.finish(task.id, runId, 1, { status: 'completed', file: 'stale.mp3' })
    expect(store.get(task.id).file).toBe('first.mp3')
  } finally {
    store.close()
  }
})

it('retains a saved task after reopening SQLite but marks an unfinished request interrupted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'easyvoice-dialogue-'))
  const path = join(dir, 'tasks.sqlite')
  let store = new DialogueTaskStore(path)
  try {
    const task = store.create('重启恢复', script)
    const runId = store.begin(task.id, 1)
    store.finish(task.id, runId, 1, { status: 'completed', file: 'original.mp3' })
    expect(store.save(task.id, 1, '改名后再重启', script)).toMatchObject({ revision: 2, generatedRevision: 2, file: 'original.mp3' })
    store.begin(task.id, 2)
    store.close()
    store = new DialogueTaskStore(path)
    expect(store.get(task.id)).toMatchObject({ title: '改名后再重启', status: 'interrupted', file: 'original.mp3', script })
    const retry = store.begin(task.id, 2)
    store.finish(task.id, retry, 2, { status: 'cancelled', message: '取消' })
    expect(store.list()[0]).toMatchObject({ status: 'cancelled', file: 'original.mp3' })
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
