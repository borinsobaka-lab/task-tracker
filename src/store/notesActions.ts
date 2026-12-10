// Заметки.

import type { Attachment, Card, Note } from '../types'
import { nowISO, uid } from '../utils'
import { noteHasAttachment, noteText, normalizeNoteTags } from '../notes'
import { isLegacyHtml } from '../markdownText'
import { deleteFiles, touch } from './helpers'
import type { StoreCtx } from './context'
import type { NoteActions } from './types'

export function notesActions(ctx: StoreCtx): NoteActions {
  const { engine, snap, data, identity, noteVisible, getCard } = ctx
  const liveLinks = (n: Note) => (n.cardLinks ?? []).filter((l) => !l.removed)
  // Связь меняет только cardLinks: дату изменения сдвигаем на 1 мс (для слияния),
  // чтобы прикрепление не поднимало заметку в «Сегодня»
  const nudge = (n: Note) => {
    n.updatedAt = new Date(Date.parse(n.updatedAt) + 1).toISOString()
  }
  const setLink = (noteId: string, cardId: string, on: boolean) =>
    engine.update((d) => {
      const n = d.notes?.[noteId]
      if (!n || n.deleted) return
      const links = n.cardLinks ?? []
      const cur = links.find((l) => l.cardId === cardId)
      if (cur ? !cur.removed === on : !on) return
      const link = { cardId, at: nowISO(), ...(on ? {} : { removed: true as const }) }
      n.cardLinks = cur ? links.map((l) => (l === cur ? link : l)) : [...links, link]
      nudge(n)
    })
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
          md: '',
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
        if (patch.md !== undefined && (patch.md !== n.md || n.html !== undefined)) {
          n.md = patch.md
          delete n.html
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
        if (patch.tags !== undefined) {
          const tags = normalizeNoteTags(patch.tags)
          if (tags.join('\n') !== (n.tags ?? []).join('\n')) {
            if (tags.length) n.tags = tags
            else delete n.tags
            changed = true
          }
        }
        if (changed) touch(n)
      }),
    migrateNotesToMarkdown: (convert) => {
      const legacy = Object.values(data.notes ?? {}).filter((n) => !n.deleted && typeof n.html === 'string' && !n.md)
      if (!Object.values(data.notes ?? {}).some((n) => n.md === undefined || n.html !== undefined)) return
      const converted = new Map(legacy.map((n) => [n.id, convert(n.html ?? '')]))
      engine.update((d) => {
        for (const n of Object.values(d.notes ?? {})) {
          const md = converted.get(n.id)
          if (md !== undefined) n.md = md
          else if (n.md === undefined) n.md = ''
          // updatedAt не трогаем: перевод формата не должен поднимать заметку в списке
          delete n.html
        }
      }, { quiet: true })
    },
    migrateTextToMarkdown: (convert) => {
      const legacyCards = Object.values(data.cards).filter(
        (c) => !c.deleted && (isLegacyHtml(c.description) || (c.comments ?? []).some((x) => x.html !== undefined)),
      )
      const legacySeries = Object.values(data.series ?? {}).filter((x) => !x.deleted && isLegacyHtml(x.description))
      if (!legacyCards.length && !legacySeries.length) return
      // Переводим заранее (вне мутатора), в мутаторе только подставляем
      const desc = new Map<string, string>()
      const comm = new Map<string, string>()
      for (const c of legacyCards) {
        if (isLegacyHtml(c.description)) desc.set(c.id, convert(c.description))
        for (const x of c.comments ?? []) if (x.html !== undefined && x.md === undefined) comm.set(x.id, x.deleted ? '' : convert(x.html))
      }
      for (const x of legacySeries) desc.set('s:' + x.id, convert(x.description))
      engine.update((d) => {
        for (const c of Object.values(d.cards)) {
          const md = desc.get(c.id)
          if (md !== undefined && isLegacyHtml(c.description)) c.description = md
          for (const x of c.comments ?? []) {
            if (x.html === undefined) continue
            if (x.md === undefined) x.md = comm.get(x.id) ?? ''
            delete x.html
          }
          // updatedAt не трогаем: перевод формата — не правка задачи
        }
        for (const x of Object.values(d.series ?? {})) {
          const md = desc.get('s:' + x.id)
          if (md !== undefined && isLegacyHtml(x.description)) x.description = md
        }
      }, { quiet: true })
    },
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
        n.md = ''
        delete n.html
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
        const text = noteText(n)
        const empty = !n.title.trim() && !text.trim() && n.attachments.length === 0
        if (empty) {
          n.deleted = true
          touch(n)
          return
        }
        // Вложения, которых больше нет в тексте (узел удалили), — убираем вместе с файлом
        const orphans = n.attachments.filter((a) => !noteHasAttachment(n, a.id))
        if (orphans.length === 0) return
        files.push(...orphans.map((a) => ({ ...a })))
        n.attachments = n.attachments.filter((a) => !orphans.includes(a))
        n.removedAttachmentIds = [...new Set([...(n.removedAttachmentIds ?? []), ...orphans.map((a) => a.id)])]
        touch(n)
      })
      deleteFiles(engine, files)
    },
    notesForCard: (cardId) => {
      const out: { n: Note; at: string }[] = []
      for (const n of Object.values(data.notes ?? {})) {
        if (n.deleted || !noteVisible(n)) continue
        const l = liveLinks(n).find((x) => x.cardId === cardId)
        if (l) out.push({ n, at: l.at })
      }
      return out.sort((a, b) => a.at.localeCompare(b.at)).map((x) => x.n)
    },
    cardsForNote: (noteId) => {
      const n = data.notes?.[noteId]
      if (!n) return []
      return liveLinks(n)
        .map((l) => getCard(l.cardId))
        .filter((c): c is Card => !!c)
    },
    linkNote: (noteId, cardId) => setLink(noteId, cardId, true),
    unlinkNote: (noteId, cardId) => setLink(noteId, cardId, false),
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
