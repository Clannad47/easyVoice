import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { AUDIO_DIR } from '../config'
import type { DialogueDraft } from '../schema/dialogue'

export type DialogueTaskStatus = 'draft' | 'generating' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
export type DialogueOutcome = { status: 'completed'; file: string } | { status: 'failed' | 'cancelled'; message: string }

export class DialogueTaskProblem extends Error {
  constructor(readonly status: 404 | 409 | 429, message: string) { super(message) }
}

interface TaskSummary {
  id: string
  title: string
  revision: number
  status: DialogueTaskStatus
  message: string | null
  file: string | null
  generatedRevision: number | null
  createdAt: string
  updatedAt: string
}

export interface DialogueTask extends TaskSummary { script: DialogueDraft }

const summary = `id, title, revision, status, message, file, generated_revision AS generatedRevision,
  created_at AS createdAt, updated_at AS updatedAt`
const record = `${summary}, script`
const now = () => new Date().toISOString()

export class DialogueTaskStore {
  private readonly db: DatabaseSync

  constructor(filename: string) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(filename)
    this.db.exec(`
      PRAGMA busy_timeout = 2000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS dialogue_tasks (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, script TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'draft'
          CHECK (status IN ('draft', 'generating', 'completed', 'failed', 'cancelled', 'interrupted')),
        message TEXT, file TEXT, generated_revision INTEGER, run_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS dialogue_tasks_updated ON dialogue_tasks(updated_at DESC, id);
    `)
    // The in-memory queue and active renderer do not survive an owning server restart.
    this.db.prepare(`UPDATE dialogue_tasks SET status = 'interrupted', run_id = NULL,
      message = '服务已重启，请重新生成。', updated_at = ? WHERE status = 'generating'`).run(now())
  }

  close() { this.db.close() }

  list(): TaskSummary[] {
    return this.db.prepare(`SELECT ${summary} FROM dialogue_tasks ORDER BY updated_at DESC, id`).all() as unknown as TaskSummary[]
  }

  private unpack(row: object): DialogueTask {
    const entry = row as TaskSummary & { script: string }
    return { ...entry, script: JSON.parse(entry.script) as DialogueDraft }
  }

  get(id: string): DialogueTask {
    const row = this.db.prepare(`SELECT ${record} FROM dialogue_tasks WHERE id = ?`).get(id)
    if (!row) throw new DialogueTaskProblem(404, '台本任务不存在。')
    return this.unpack(row)
  }

  create(title: string, script: DialogueDraft): DialogueTask {
    const time = now()
    const row = this.db.prepare(`INSERT INTO dialogue_tasks (id, title, script, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?) RETURNING ${record}`).get(randomUUID(), title, JSON.stringify(script), time, time)!
    return this.unpack(row)
  }

  save(id: string, revision: number, title: string, script: DialogueDraft): DialogueTask {
    const json = JSON.stringify(script)
    const row = this.db.prepare(`UPDATE dialogue_tasks SET title = ?, script = ?,
      generated_revision = CASE WHEN script = ? AND generated_revision = revision THEN revision + 1 ELSE generated_revision END,
      revision = revision + 1, updated_at = ?
      WHERE id = ? AND revision = ? RETURNING ${record}`).get(title, json, json, now(), id, revision)
    if (!row) this.conflict(id)
    return this.unpack(row)
  }

  begin(id: string, revision: number): string {
    const runId = randomUUID()
    const result = this.db.prepare(`UPDATE dialogue_tasks SET status = 'generating', message = NULL,
      run_id = ?, updated_at = ? WHERE id = ? AND revision = ? AND status <> 'generating'`)
      .run(runId, now(), id, revision)
    if (!result.changes) this.conflict(id)
    return runId
  }

  finish(id: string, runId: string, revision: number, outcome: DialogueOutcome) {
    if (outcome.status === 'completed') {
      this.db.prepare(`UPDATE dialogue_tasks SET status = 'completed', message = NULL, run_id = NULL,
        file = ?, generated_revision = ?, updated_at = ? WHERE id = ? AND run_id = ?`)
        .run(outcome.file, revision, now(), id, runId)
    } else {
      this.db.prepare(`UPDATE dialogue_tasks SET status = ?, message = ?, run_id = NULL,
        updated_at = ? WHERE id = ? AND run_id = ?`).run(outcome.status, outcome.message, now(), id, runId)
    }
  }

  private conflict(id: string): never {
    const task = this.get(id)
    throw new DialogueTaskProblem(409, task.status === 'generating'
      ? '任务正在生成或台本版本已更新，请刷新后再试。'
      : '台本版本已更新，请刷新任务后再试。')
  }
}

let store: DialogueTaskStore | undefined
// Express static ignores dot-directories; the audio volume already survives Docker restarts.
export const dialogueTasks = () => store ??= new DialogueTaskStore(
  process.env.DIALOGUE_DB_PATH || join(AUDIO_DIR, '.dialogue', 'tasks.sqlite')
)
