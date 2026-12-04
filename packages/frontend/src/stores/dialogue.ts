import { defineStore } from 'pinia'
import type { DialogueLine, DialogueRole } from '@/utils/dialogue'

const makeRole = (id: number, name = '', voice = ''): DialogueRole => ({
  id, name, voice, rate: 0, pitch: 0, volume: 0,
})
const makeLine = (id: number, roleId: number): DialogueLine => ({
  id, roleId, text: '', pauseSeconds: 0,
})

export const useDialogueStore = defineStore('dialogue', {
  state: () => ({
    roles: [
      makeRole(1, '角色 A', 'zh-CN-XiaoxiaoNeural'),
      makeRole(2, '角色 B', 'zh-CN-YunxiNeural'),
    ],
    lines: [makeLine(3, 1), makeLine(4, 2)],
    nextId: 5,
  }),
  actions: {
    addRole() {
      this.roles.push(makeRole(this.nextId++))
    },
    addLine() {
      const lastRoleId = this.lines[this.lines.length - 1].roleId
      this.lines.push(makeLine(this.nextId++, lastRoleId))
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
    removeRole(id: number) {
      if (this.roles.length > 1 && !this.lines.some((line) => line.roleId === id)) {
        this.roles = this.roles.filter((role) => role.id !== id)
      }
    },
  },
  persist: true,
})
