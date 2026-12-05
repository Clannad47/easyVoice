import { defineStore } from 'pinia'
import type { DialogueScript } from '@/api/tts'
import { scriptToDialogueDraft, type DialogueLine, type DialogueRole } from '@/utils/dialogue'

const makeRole = (id: string, name = '', voice = '', engine?: DialogueRole['engine']): DialogueRole => ({
  id, name, voice, engine, rate: 0, pitch: 0, volume: 0,
})
const makeLine = (id: number, roleId: DialogueRole['id']): DialogueLine => ({
  id, roleId, text: '', pauseSeconds: 0,
})

export const useDialogueStore = defineStore('dialogue', {
  state: () => ({
    roles: [
      makeRole('1', '角色 A', 'zh-CN-XiaoxiaoNeural', 'edge'),
      makeRole('2', '角色 B', 'zh-CN-YunxiNeural', 'edge'),
    ],
    lines: [makeLine(3, '1'), makeLine(4, '2')],
    nextId: 5,
  }),
  actions: {
    addRole() {
      let id: string
      do {
        id = String(this.nextId++)
      } while (this.roles.some((role) => String(role.id) === id))
      this.roles.push(makeRole(id))
    },
    addLine() {
      const lastRoleId = this.lines[this.lines.length - 1].roleId
      this.lines.push(makeLine(this.nextId++, lastRoleId))
    },
    insertLineAfter(index: number, roleId?: DialogueRole['id']) {
      const targetRoleId = roleId ?? this.lines[index]?.roleId ?? this.roles[0]?.id
      const line = makeLine(this.nextId++, targetRoleId)
      this.lines.splice(index + 1, 0, line)
      return line
    },
    duplicateLine(index: number) {
      const source = this.lines[index]
      if (!source) return
      const copy: DialogueLine = { ...source, id: this.nextId++ }
      this.lines.splice(index + 1, 0, copy)
      return copy
    },
    moveLine(index: number, direction: -1 | 1) {
      const target = index + direction
      if (target < 0 || target >= this.lines.length) return
      const line = this.lines[index]
      this.lines[index] = this.lines[target]
      this.lines[target] = line
    },
    removeLine(index: number) {
      if (this.lines.length > 1) this.lines.splice(index, 1)
    },
    removeRole(id: DialogueRole['id']) {
      if (this.roles.length > 1 && !this.lines.some((line) => line.roleId === id)) {
        this.roles = this.roles.filter((role) => role.id !== id)
      }
    },
    replaceDraft(script: DialogueScript) {
      const draft = scriptToDialogueDraft(script)
      this.$patch({ ...draft, nextId: draft.lines.length + 1 })
    },
  },
  persist: true,
})
