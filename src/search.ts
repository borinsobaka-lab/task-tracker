// Общий поиск (строка в шапке): задачи и встречи всех видимых досок — по названию,
// описанию, чек-листу, комментариям и меткам, включая архив, — и заметки.
// Сначала совпадения в названии, затем в тексте; невыполненные выше выполненных.

import type { Card, ID, Note } from './types'
import type { BoardStore } from './store'
import { mdToPlain } from './markdownText'

export interface SearchHit {
  kind: 'card' | 'note'
  /** Что это: задача, встреча, повторяющаяся задача или заметка */
  type: 'task' | 'meeting' | 'recurring' | 'note'
  /** Доска, к которой относится (у личной заметки — нет) */
  boardId?: ID
  /** Дата (и время) встречи или срок задачи — ключ дня и «ЧЧ:ММ» */
  date?: string
  time?: string
  id: ID
  title: string
  /** Где лежит: «Доска · этап», у заметки — доска или «Личная» */
  where: string
  /** Цвет этапа (точка перед подписью) */
  dot?: string
  /** Где нашлось, если не в названии: «Комментарий», «Чек-лист»… */
  field?: string
  /** Кусок текста вокруг совпадения */
  snippet?: string
  done?: boolean
  archived?: boolean
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е')

// ── Поиск без оглядки на алфавит ────────────────────────────────────────────
// Запрос латиницей находит русское название и наоборот: «zadacha» → «Задача»,
// «Джира» → «Jira». Плюс набор не в той раскладке: «pflfxf» → «задача».
// Текст и запрос сводятся к одному «ключу» — латинице с упрощениями (kh→h,
// zh/dzh→j, x→ks, двойные буквы — одна); для каждой буквы ключа помним,
// из какой позиции исходного текста она взялась, чтобы подсветить совпадение.

const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g',
}
/** Упрощения латиницы — от длинных к коротким */
const FOLD: [string, string][] = [
  ['shch', 'sch'], ['dzh', 'j'], ['zh', 'j'], ['kh', 'h'], ['ph', 'f'], ['ck', 'k'], ['iy', 'i'], ['yy', 'y'],
  ['oo', 'u'], ['ee', 'i'], ['x', 'ks'], ['w', 'v'], ['q', 'k'],
]

interface Key { key: string; map: number[] }

function toKey(t: string): Key {
  // 1) кириллица → латиница
  let chars: string[] = []
  let src: number[] = []
  for (let i = 0; i < t.length; i++) {
    const tr = CYR[t[i]]
    const out = tr ?? t[i]
    for (const ch of out) { chars.push(ch); src.push(i) }
  }
  // 2) упрощения
  const s = chars.join('')
  const c2: string[] = []
  const m2: number[] = []
  for (let i = 0; i < s.length; ) {
    const rule = FOLD.find(([from]) => s.startsWith(from, i))
    if (rule) {
      for (const ch of rule[1]) { c2.push(ch); m2.push(src[i]) }
      i += rule[0].length
    } else { c2.push(s[i]); m2.push(src[i]); i++ }
  }
  // 3) двойные буквы → одна
  chars = []
  src = []
  for (let i = 0; i < c2.length; i++) {
    if (i > 0 && c2[i] === c2[i - 1] && /\p{L}/u.test(c2[i])) continue
    chars.push(c2[i]); src.push(m2[i])
  }
  return { key: chars.join(''), map: src }
}

const keyCache = new Map<string, Key>()
function keyOf(t: string): Key {
  let k = keyCache.get(t)
  if (!k) {
    if (keyCache.size > 5000) keyCache.clear()
    k = toKey(t)
    keyCache.set(t, k)
  }
  return k
}

const EN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,."
const RU = 'ёйцукенгшщзхъфывапролджэячсмитьбю'
const LAYOUT = new Map<string, string>()
for (let i = 0; i < EN.length; i++) { LAYOUT.set(EN[i], RU[i]); LAYOUT.set(RU[i], EN[i]) }
/** Набрано не в той раскладке: «ghbdtn» ↔ «привет». Только если слово целиком в одной раскладке */
function swapLayout(w: string): string | null {
  const latin = /[a-z]/.test(w)
  const cyr = /[а-яё]/.test(w)
  if (latin === cyr) return null
  let out = ''
  for (const ch of w) {
    const sw = /[a-zа-яё]/.test(ch) || !cyr ? LAYOUT.get(ch) : undefined
    out += sw ?? ch
  }
  return out === w ? null : norm(out)
}

interface Word { text: string; swapped: string | null; key: string }

function parseQuery(query: string): Word[] {
  return norm(query).split(/\s+/).filter(Boolean).map((text) => ({
    text,
    swapped: swapLayout(text),
    key: text.length >= 2 ? toKey(text).key : '',
  }))
}

/** Где в (нормализованном) тексте встречается слово: [начало, конец) или null */
function findWord(t: string, w: Word, from = 0): [number, number] | null {
  const i = t.indexOf(w.text, from)
  if (i >= 0) return [i, i + w.text.length]
  if (w.swapped) {
    const j = t.indexOf(w.swapped, from)
    if (j >= 0) return [j, j + w.swapped.length]
  }
  if (w.key.length >= 2) {
    const k = keyOf(t)
    let at = 0
    while (at < k.map.length && k.map[at] < from) at++
    const j = k.key.indexOf(w.key, at)
    if (j >= 0) return [k.map[j], k.map[j + w.key.length - 1] + 1]
  }
  return null
}

/** Все слова запроса должны встретиться; возвращает позицию первого слова или -1 */
function matchAll(text: string, words: Word[]): number {
  const t = norm(text)
  let first = -1
  for (const w of words) {
    const r = findWord(t, w)
    if (!r) return -1
    if (first < 0) first = r[0]
  }
  return first
}

/** Кусок текста вокруг первого совпадения (совпадение — ближе к началу) */
function around(text: string, at: number, len: number, max = 90): string {
  const from = Math.max(0, at - 24)
  const to = Math.min(text.length, Math.max(at + len + 40, from + max))
  return (from > 0 ? '…' : '') + text.slice(from, to).trim() + (to < text.length ? '…' : '')
}

export function searchAll(store: BoardStore, query: string, limit = 40): SearchHit[] {
  const words = parseQuery(query)
  if (words.length === 0) return []
  const cols = new Map(store.columns.map((c) => [c.id, c]))
  const boards = new Map(store.boards.map((b) => [b.id, b]))
  const labels = new Map<ID, string>()
  for (const b of store.boards) for (const l of b.labels ?? []) if (l.name) labels.set(l.id, l.name)

  type Scored = SearchHit & { score: number; at: string }
  const hits: Scored[] = []
  const seenSeries = new Set<ID>()

  const cardHit = (c: Card): void => {
    if (c.kind === 'block') return // блоки времени (сон, спорт…) — не задачи
    const board = boards.get(c.boardId)?.name
    const col = cols.get(c.columnId)
    const meeting = c.kind === 'meeting'
    const where = [board, meeting || c.seriesId ? '' : col?.title].filter(Boolean).join(' · ')
    const base = {
      kind: 'card' as const,
      type: meeting ? ('meeting' as const) : c.seriesId ? ('recurring' as const) : ('task' as const),
      ...(boards.has(c.boardId) ? { boardId: c.boardId } : {}),
      ...(c.date ? { date: c.date } : {}),
      ...(c.date && c.start ? { time: c.start } : {}),
      id: c.id,
      title: c.title.trim() || 'Без названия',
      where,
      ...(col?.color && !meeting && !c.seriesId ? { dot: col.color } : {}),
      ...(c.done ? { done: true } : {}),
      ...(c.archivedAt ? { archived: true } : {}),
      at: c.updatedAt,
    }
    const penalty = (c.done ? 2 : 0) + (c.archivedAt ? 2 : 0)
    if (matchAll(c.title, words) >= 0) {
      hits.push({ ...base, score: penalty })
      return
    }
    const fields: [string, string][] = [
      ['Описание', mdToPlain(c.description)],
      ...c.checklist.map((i): [string, string] => ['Чек-лист', i.text]),
      ...(c.comments ?? []).filter((x) => !x.deleted).map((x): [string, string] => [`Комментарий · ${x.authorName}`, mdToPlain(x.md ?? x.html)]),
      ...(c.labelIds ?? []).map((id): [string, string] => ['Метка', labels.get(id) ?? '']),
      ...c.attachments.map((a): [string, string] => ['Файл', a.name]),
    ]
    for (const [field, text] of fields) {
      const i = text ? matchAll(text, words) : -1
      if (i < 0) continue
      hits.push({ ...base, field, snippet: around(text, i, words[0].text.length), score: 10 + penalty })
      return
    }
    // Слова запроса разбросаны по разным полям (название + описание и т.п.)
    const whole = [c.title, ...fields.map((f) => f[1])].join(' ')
    if (words.length > 1 && matchAll(whole, words) >= 0) hits.push({ ...base, score: 20 + penalty })
  }

  // Повторы: из экземпляров серии показываем один — ближайший невыполненный
  const live = store.liveCards().sort((a, b) => Number(!!a.done) - Number(!!b.done) || (a.date ?? '').localeCompare(b.date ?? ''))
  for (const c of live) {
    if (c.seriesId) {
      if (seenSeries.has(c.seriesId)) continue
      seenSeries.add(c.seriesId)
    }
    cardHit(c)
  }
  for (const c of store.archivedCards()) cardHit(c)

  const noteHit = (n: Note): void => {
    const where = n.boardId ? (boards.get(n.boardId)?.name ?? 'Доска') : 'Личная'
    const base = { kind: 'note' as const, type: 'note' as const, ...(n.boardId && boards.has(n.boardId) ? { boardId: n.boardId } : {}), id: n.id, title: n.title.trim() || 'Новая заметка', where, at: n.updatedAt }
    if (matchAll(n.title, words) >= 0) {
      hits.push({ ...base, score: 5 })
      return
    }
    const text = mdToPlain(n.md ?? n.html)
    const i = matchAll(text, words)
    if (i >= 0) hits.push({ ...base, snippet: around(text, i, words[0].text.length), score: 15 })
    else if (matchAll((n.tags ?? []).join(' '), words) >= 0) hits.push({ ...base, field: 'Тег', snippet: (n.tags ?? []).join(', '), score: 15 })
  }
  for (const n of store.notes) noteHit(n)

  return hits
    .sort((a, b) => a.score - b.score || b.at.localeCompare(a.at))
    .slice(0, limit)
    .map(({ score: _s, at: _a, ...h }) => h)
}

/** Разбить текст на куски для подсветки совпадений со словами запроса */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const words = parseQuery(query)
  if (!words.length || !text) return [{ text, hit: false }]
  const t = norm(text)
  const marks = new Array<boolean>(text.length).fill(false)
  for (const w of words) {
    for (let r = findWord(t, w); r; r = findWord(t, w, r[1])) marks.fill(true, r[0], r[1])
  }
  const parts: { text: string; hit: boolean }[] = []
  for (let i = 0; i < text.length; ) {
    let j = i
    while (j < text.length && marks[j] === marks[i]) j++
    parts.push({ text: text.slice(i, j), hit: marks[i] })
    i = j
  }
  return parts
}
