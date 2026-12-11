// «Безголовый» движок для MCP: те же действия хранилища, что и в приложении
// (src/store/*Actions.ts), но над board.json, прочитанным воркером из GitHub.
// update() повторяет SyncEngine.update(): правила по сроку, автоматизация досок,
// история задач и уведомления участникам (push по ним рассылает cron воркера).

import { produce, setAutoFreeze } from 'immer'
import type { BoardData, ID } from '../../../src/types'
import { normalizeBoard } from '../../../src/merge'
import { recordNotifications } from '../../../src/notifications'
import { recordHistory } from '../../../src/cardHistory'
import { applyAutomations, applyDueRules } from '../../../src/automation'
import { makeScope } from '../../../src/store/context'
import { membersActions } from '../../../src/store/membersActions'
import { boardsActions } from '../../../src/store/boardsActions'
import { columnsActions } from '../../../src/store/columnsActions'
import { cardsActions } from '../../../src/store/cardsActions'
import { seriesActions } from '../../../src/store/seriesActions'
import { notesActions } from '../../../src/store/notesActions'
import { notificationsActions } from '../../../src/store/notificationsActions'
import { focusActions } from '../../../src/store/focusActions'
import { gitBlobSha, nowISO } from '../../../src/utils'

// Замороженные объекты не нужны: снимок живёт один запрос
setAutoFreeze(false)

export interface Env {
  DATA_OWNER: string
  DATA_REPO: string
  DATA_BRANCH: string
  DATA_TOKEN: string
  TZ_OFFSET_MIN?: string
  [k: string]: any
}

const BOARD_FILE = 'board.json'

export class GitHubError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function gh(env: Env, path: string, init: RequestInit = {}, accept = 'application/vnd.github+json'): Promise<Response> {
  const res = await fetch(`https://api.github.com/repos/${env.DATA_OWNER}/${env.DATA_REPO}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.DATA_TOKEN}`,
      Accept: accept,
      'User-Agent': 'task-tracker-mcp',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new GitHubError(res.status, `GitHub ${res.status}: ${text.slice(0, 200)}`)
  }
  return res
}

function b64Encode(str: string): string {
  const bytes = new TextEncoder().encode(str)
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 0x8000) chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[]))
  return btoa(chunks.join(''))
}

/** board.json и его sha (для записи без потери чужих правок) */
export async function loadBoard(env: Env): Promise<{ data: BoardData; sha: string }> {
  // Одним запросом: файл как есть (raw, любой размер), его sha (ревизию для
  // записи) считаем по содержимому — так же, как приложение
  const res = await gh(env, `/contents/${BOARD_FILE}?ref=${encodeURIComponent(env.DATA_BRANCH)}`, {}, 'application/vnd.github.raw+json')
  const bytes = new Uint8Array(await res.arrayBuffer())
  return { data: normalizeBoard(JSON.parse(new TextDecoder().decode(bytes)) as BoardData), sha: await gitBlobSha(bytes) }
}

async function saveBoard(env: Env, data: BoardData, sha: string, message: string): Promise<void> {
  await gh(env, `/contents/${BOARD_FILE}`, {
    method: 'PUT',
    body: JSON.stringify({ message, content: b64Encode(JSON.stringify(data)), sha, branch: env.DATA_BRANCH }),
  })
}

export async function deleteDataFile(env: Env, path: string): Promise<void> {
  const enc = path.split('/').map(encodeURIComponent).join('/')
  try {
    // sha — из списка папки: запрос самого файла вернул бы всё его содержимое
    const dir = enc.slice(0, enc.lastIndexOf('/'))
    const list: any = await (await gh(env, `/contents/${dir}?ref=${encodeURIComponent(env.DATA_BRANCH)}`)).json()
    const meta = Array.isArray(list) ? list.find((f) => f.path === path) : null
    if (!meta) return
    await gh(env, `/contents/${enc}`, {
      method: 'DELETE',
      body: JSON.stringify({ message: `Удаление вложения ${path}`, sha: meta.sha, branch: env.DATA_BRANCH }),
    })
  } catch (e) {
    if (!(e instanceof GitHubError && e.status === 404)) throw e
  }
}

/** Новые комментарии участника в этой правке написал ассистент — помечаем */
function markNewComments(prev: BoardData, draft: BoardData, memberId: ID): void {
  for (const [id, card] of Object.entries(draft.cards)) {
    const before = prev.cards[id]
    if (!card.comments?.length || card.comments === before?.comments) continue
    const had = new Set((before?.comments ?? []).map((c) => c.id))
    for (const c of card.comments) if (!had.has(c.id) && c.authorId === memberId) c.via = 'claude'
  }
}

/** Движок одного запроса: данные в памяти, правки копятся и пишутся одним коммитом */
export class HeadlessEngine {
  changed = false
  pendingDeletes: string[] = []
  adapter = {
    deleteAttachment: async (att: { path: string }) => {
      this.pendingDeletes.push(att.path)
    },
  }
  constructor(public data: BoardData, public identityId: ID) {}

  update(mutator: (d: BoardData) => void, opts: { quiet?: boolean } = {}): void {
    const prev = this.data
    const next = produce(prev, (draft) => {
      mutator(draft)
      markNewComments(prev, draft, this.identityId)
      applyDueRules(draft, prev)
      applyAutomations(draft)
    })
    if (next === prev) return
    const ts = nowISO()
    this.data = produce(next, (draft) => {
      draft.updatedAt = ts
      if (!opts.quiet) {
        // Действия ассистента в истории и уведомлениях — от имени Claude
        recordNotifications(prev, next, draft, this.identityId, ts, 'claude')
        recordHistory(prev, next, draft, this.identityId, ts, 'claude')
      }
    })
    this.changed = true
  }

  requestCelebrate(): void {}

  /** Свежий API хранилища (как в приложении) — пересобирается после каждой правки */
  store() {
    const snap = { data: this.data, identityId: this.identityId } as any
    const ctx = makeScope(this as any, snap)
    return {
      ctx,
      /** Живые карточки, видимые участнику (как store.liveCards в приложении) */
      liveCards: () => Object.values(ctx.data.cards).filter((c) => !c.deleted && !c.archivedAt && ctx.cardVisible(c)),
      ...membersActions(ctx),
      ...boardsActions(ctx),
      ...columnsActions(ctx),
      ...cardsActions(ctx),
      ...seriesActions(ctx),
      ...notesActions(ctx),
      ...notificationsActions(ctx),
      ...focusActions(ctx),
    }
  }
}

export type Store = ReturnType<HeadlessEngine['store']>

/**
 * Выполнить действие над свежими данными и записать результат. Если board.json
 * успел измениться (кто-то сохранил с телефона) — перечитываем и повторяем
 * действие целиком над новой версией: чужие правки не теряются.
 */
export async function withBoard<T>(
  env: Env,
  memberId: ID,
  action: (engine: HeadlessEngine) => T | Promise<T>,
  message = 'Изменение через ассистента (MCP)',
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const { data, sha } = await loadBoard(env)
    const engine = new HeadlessEngine(data, memberId)
    const result = await action(engine)
    if (!engine.changed) return result
    try {
      await saveBoard(env, engine.data, sha, message)
    } catch (e) {
      if (e instanceof GitHubError && (e.status === 409 || e.status === 422) && attempt < 4) {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)))
        continue
      }
      throw e
    }
    for (const p of engine.pendingDeletes) await deleteDataFile(env, p).catch(() => {})
    return result
  }
}
