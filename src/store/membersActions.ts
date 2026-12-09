// Участники.

import type { Member } from '../types'
import { nowISO, uid } from '../utils'
import { touch } from './helpers'
import type { StoreCtx } from './context'
import type { MemberActions } from './types'

export function membersActions(ctx: StoreCtx): MemberActions {
  const { engine } = ctx
  return {
    addMember: (name, color, email) => {
      const ts = nowISO()
      const mail = email?.trim().toLowerCase()
      const member: Member = { id: uid(), name: name.trim(), color, ...(mail ? { email: mail } : {}), createdAt: ts, updatedAt: ts }
      engine.update((d) => {
        d.members.push(member)
      })
      return member
    },
    updateMember: (id, patch) =>
      engine.update((d) => {
        const m = d.members.find((x) => x.id === id)
        if (!m) return
        Object.assign(m, patch)
        if ('email' in patch) {
          const mail = patch.email?.trim().toLowerCase()
          if (mail) m.email = mail
          else delete m.email
        }
        touch(m)
      }),
    archiveMember: (id) =>
      engine.update((d) => {
        const m = d.members.find((x) => x.id === id)
        if (!m) return
        m.archived = true
        touch(m)
      }),
  }
}
