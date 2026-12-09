// Заметки.

import type { Attachment } from '../types'
import { hasContent, nowISO, uid } from '../utils'
import { deleteFiles, touch } from './helpers'
import type { StoreCtx } from './context'
import type { NoteActions } from './types'

export function notesActions(ctx: StoreCtx): NoteActions {
  const { engine, snap, data, identity, noteVisible } = ctx
  return {
    notes: Object.values(data.notes ?? {})
      .filter((n) => !n.deleted && noteVisible(n))
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt)),
    note: (id) => {
      const n = data.notes?.[id]
      return n && !n.deleted && noteVisible(n) ? n : undefined
    },
    addNote: (boardId) => {
      const id = uid()
      const ts = nowISO()
      engine.update((d) => {
        if (!d.notes) d.notes = {}
        d.notes[id] = {
          id,
          title: '',
          html: '',
          attachments: [],
          ...(identity ? { authorId: identity.id } : {}),
          ...(boardId ? { boardId } : {}),
          createdAt: ts,
          updatedAt: ts,
        }
      })
      return id
    },
    updateNote: (id, patch) =>
      engine.update((d) => {
        const n = d.notes?.[id]
        if (!n || n.deleted) return
        let changed = false
        if (patch.title !== undefined && patch.title !== n.title) {
          n.title = patch.title
          changed = true
        }
        if (patch.html !== undefined && patch.html !== n.html) {
          n.html = patch.html
          changed = true
        }
        if (patch.boardId !== undefined && patch.boardId !== (n.boardId ?? null)) {
          if (patch.boardId) n.boardId = patch.boardId
          else {
            delete n.boardId
            // Заметка стала личной; у старой заметки без автора им становится тот,
            // кто снял доску, — иначе её видели бы все
            if (!n.authorId && identity) n.authorId = identity.id
          }
          changed = true
        }
        if (changed) touch(n)
      }),
    setNotePinned: (id, pinned) =>
      engine.update((d) => {
        const n = d.notes?.[id]
        if (!n || n.deleted || !!n.pinned === pinned) return
        if (pinned) n.pinned = true
        else delete n.pinned
        // updatedAt не трогаем через touch: закрепление не должно поднимать заметку
        // в «Сегодня». Но для слияния (LWW) нужна отметка — сдвигаем на 1 мс вперёд.
        n.updatedAt = new Date(Date.parse(n.updatedAt) + 1).toISOString()
      }),
    deleteNote: (id) => {
      const files: Attachment[] = []
      engine.update((d) => {
        const n = d.notes?.[id]
        if (!n || n.deleted) return
        files.push(...n.attachments.map((a) => ({ ...a })))
        n.deleted = true
        n.title = ''
        n.html = ''
        n.attachments = []
        touch(n)
      })
      deleteFiles(engine, files)
    },
    cleanupNote: (id) => {
      const files: Attachment[] = []
      engine.update((d) => {
        const n = d.notes?.[id]
        if (!n || n.deleted) return
        const empty = !n.title.trim() && !hasContent(n.html) && !n.html.includes('data-note-att') && n.attachments.length === 0
        if (empty) {
          n.deleted = true
          touch(n)
          return
        }
        // Вложения, которых больше нет в тексте (узел удалили), — убираем вместе с файлом
        const orphans = n.attachments.filter((a) => !n.html.includes(`data-note-att="${a.id}"`))
        if (orphans.length === 0) return
        files.push(...orphans.map((a) => ({ ...a })))
        n.attachments = n.attachments.filter((a) => !orphans.includes(a))
        n.removedAttachmentIds = [...new Set([...(n.removedAttachmentIds ?? []), ...orphans.map((a) => a.id)])]
        touch(n)
      })
      deleteFiles(engine, files)
    },
    uploadNoteAttachment: async (noteId, file, meta) => {
      const uploaded = await engine.adapter.uploadAttachment(`note-${noteId}`, file, snap.identityId ?? undefined, meta.id)
      const att: Attachment = { ...uploaded }
      if (meta.thumb) att.thumb = meta.thumb
      if (meta.w && meta.h) {
        att.w = meta.w
        att.h = meta.h
      }
      engine.update((d) => {
        const n = d.notes?.[noteId]
        if (!n || n.deleted) return
        if (n.attachments.some((a) => a.id === att.id)) return
        n.attachments.push(att)
        touch(n)
      })
    },
  }
}
