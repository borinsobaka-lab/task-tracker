// Публикует публичный timeline.json прямо из приложения (когда владелец работает),
// чтобы виджет на телефоне видел свежие статусы почти сразу, не дожидаясь
// планового воркфлоу. Пишет в ветку app-config публичного репозитория токеном
// владельца. Всё «мягко»: при отсутствии доступа/сети просто ничего не делает.

import type { Card, CustomBoard, Member } from './types'
import type { TLBoard, TLItem } from './timelineShare'
import { fetchWithTimeout } from './net'
import { boardAccentOf } from './boardBackgrounds'

interface StoreLike {
  liveCards: () => Card[]
  members: Member[]
}

/** Доски задач таймлайна: цвет (как метка доски в календаре) и иконка */
export function buildTimelineBoards(
  items: TLItem[],
  boards: CustomBoard[],
  bgLookup: (key: string) => string | undefined,
): Record<string, TLBoard> {
  const used = new Set(items.map((i) => i.boardId).filter(Boolean))
  const out: Record<string, TLBoard> = {}
  for (const b of boards) {
    if (b.deleted || !used.has(b.id)) continue
    out[b.id] = {
      color: boardAccentOf(bgLookup, b.id).solid,
      letter: (b.name.trim()[0] ?? 'Д').toUpperCase(),
      ...(b.icon ? { icon: b.icon } : {}),
    }
  }
  return out
}

export interface TimelinePayload {
  items: TLItem[]
  boards: Record<string, TLBoard>
}

/** Снимок задач для таймлайна (все запланированные, только публичные поля). */
export function buildTimelineItems(store: StoreLike): TLItem[] {
  const byId = new Map(store.members.map((m) => [m.id, m]))
  return store
    .liveCards()
    // Блоки — личное время (сон, спорт…), в публичный таймлайн не выкладываем
    .filter((c) => !!c.date && c.kind !== 'block')
    .map((c) => ({
      id: c.id,
      title: c.title,
      date: c.date!,
      ...(c.start ? { start: c.start } : {}),
      ...(c.durationMin ? { durationMin: c.durationMin } : {}),
      ...(c.kind ? { kind: c.kind } : {}),
      ...(c.done ? { done: true } : {}),
      boardId: c.boardId,
      members: c.assigneeIds
        .map((id) => byId.get(id))
        .filter((m): m is Member => !!m)
        .map((m) => ({ id: m.id, name: m.name, color: m.color })),
    }))
    .sort((a, b) => (a.date + (a.start ?? '')).localeCompare(b.date + (b.start ?? '')))
}

function repoCoords(): { owner: string; repo: string } {
  let owner = 'borinsobaka-lab'
  let repo = 'task-tracker'
  if (location.hostname.endsWith('.github.io')) {
    owner = location.hostname.split('.')[0] || owner
    const seg = location.pathname.split('/').filter(Boolean)[0]
    if (seg) repo = seg
  }
  return { owner, repo }
}

/** Что уже лежит в timeline.json (известно с прошлой публикации): не перечитываем файл перед каждой записью */
let known: { api: string; sha?: string; json: string } | null = null

/** PUT timeline.json в app-config (best-effort). Возвращает true при успехе/без изменений. */
export async function publishTimeline(token: string, data: TimelinePayload, apiBase = 'https://api.github.com'): Promise<boolean> {
  const { owner, repo } = repoCoords()
  const branch = 'app-config'
  const api = `${apiBase}/repos/${owner}/${repo}/contents/timeline.json`
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  const json = JSON.stringify({ items: data.items, boards: data.boards })
  // Первая публикация (или после конфликта) — читаем файл: его sha и содержимое
  if (known?.api !== api) {
    try {
      const r = await fetchWithTimeout(`${api}?ref=${branch}`, { headers, cache: 'no-store' })
      if (r.ok) {
        const f = await r.json()
        let existing = ''
        try {
          const j = JSON.parse(decodeURIComponent(escape(atob(String(f.content).replace(/\s/g, '')))))
          existing = JSON.stringify({ items: j.items, boards: j.boards })
        } catch {
          /* старый формат — перезапишем */
        }
        known = { api, sha: f.sha, json: existing }
      } else if (r.status === 404) {
        known = { api, json: '' }
      } else {
        return false // нет доступа — не спамим
      }
    } catch {
      return false
    }
  }
  if (known.json === json) return true // ничего не изменилось
  const sha = known.sha
  const payload = { generatedAt: new Date().toISOString(), items: data.items, boards: data.boards }
  const content = btoa(unescape(encodeURIComponent(JSON.stringify(payload))))
  try {
    const r = await fetchWithTimeout(api, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Обновление таймлайна из приложения', content, branch, ...(sha ? { sha } : {}) }),
    })
    if (!r.ok) {
      known = null // файл изменил кто-то другой (другое устройство, воркфлоу) — в следующий раз перечитаем
      return false
    }
    const f = await r.json().catch(() => null)
    known = f?.content?.sha ? { api, sha: f.content.sha, json } : null
    return true
  } catch {
    known = null
    return false
  }
}
