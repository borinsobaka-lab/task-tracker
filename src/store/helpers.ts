// Общие помощники действий хранилища: штамп времени, удаление файлов, комментарии.

import type { Attachment, Comment, ID, Member } from '../types'
import { nowISO, uid } from '../utils'
import { mdToPlain } from '../markdownText'
import { SyncEngine } from './syncEngine'

/** Удаление файлов вложений в хранилище (в фоне; ошибки — только в консоль). */
export function deleteFiles(engine: SyncEngine, files: Attachment[]): void {
  for (const att of files) {
    engine.adapter.deleteAttachment(att).catch((e) => console.warn('Не удалось удалить файл вложения', e))
  }
}

export function touch(e: { updatedAt: string }): void {
  e.updatedAt = nowISO()
}

/** Комментарий от текущего участника — в конец списка (задачи). */
export function pushComment(target: { comments?: Comment[] }, html: string, identity: Member | null, replyToId?: ID): void {
  const ts = nowISO()
  const orig = replyToId ? target.comments?.find((x) => x.id === replyToId && !x.deleted) : undefined
  const comment: Comment = {
    id: uid(),
    ...(identity ? { authorId: identity.id } : {}),
    authorName: identity?.name ?? 'Аноним',
    md: html,
    ...(orig
      ? { replyTo: { id: orig.id, ...(orig.authorId ? { authorId: orig.authorId } : {}), authorName: orig.authorName, excerpt: mdToPlain(orig.md ?? orig.html ?? '', 120) } }
      : {}),
    createdAt: ts,
    updatedAt: ts,
  }
  if (!target.comments) target.comments = []
  target.comments.push(comment)
}

/** Правка своего комментария. true — что-то изменилось. */
export function editComment(target: { comments?: Comment[] }, commentId: ID, html: string, identity: Member | null): boolean {
  const c = target.comments?.find((x) => x.id === commentId)
  if (!c || c.deleted) return false
  // Редактировать можно только свои комментарии
  if (identity && c.authorId && c.authorId !== identity.id) return false
  const ts = nowISO()
  c.md = html
  delete c.html
  c.updatedAt = ts
  c.editedAt = ts
  return true
}

/** Удаление своего комментария (надгробие). true — что-то изменилось. */
export function dropComment(target: { comments?: Comment[] }, commentId: ID, identity: Member | null): boolean {
  const c = target.comments?.find((x) => x.id === commentId)
  if (!c || c.deleted) return false
  if (identity && c.authorId && c.authorId !== identity.id) return false
  // Надгробие: сохраняем факт удаления для синхронизации, содержимое стираем
  c.deleted = true
  c.md = ''
  delete c.html
  c.updatedAt = nowISO()
  return true
}
