// Общие утилиты: идентификаторы, даты, base64, форматирование.

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return 'id-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}

export function nowISO(): string {
  return new Date().toISOString()
}

// ---------- Даты (локальные, без таймзон) ----------

/** Date -> 'YYYY-MM-DD' в локальном времени */
export function toDateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 'YYYY-MM-DD' -> Date (локальная полночь) */
export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** Понедельник недели, в которую входит дата */
export function startOfWeek(d: Date): Date {
  const res = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const dow = (res.getDay() + 6) % 7 // 0 = понедельник
  res.setDate(res.getDate() - dow)
  return res
}

export function addDays(d: Date, days: number): Date {
  const res = new Date(d)
  res.setDate(res.getDate() + days)
  return res
}

const DAY_FMT = new Intl.DateTimeFormat('ru-RU', { weekday: 'short' })
const DATE_FMT = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' })
const FULL_FMT = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
const DATETIME_FMT = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

export function fmtWeekday(d: Date): string {
  return DAY_FMT.format(d)
}
export function fmtDayMonth(d: Date): string {
  return DATE_FMT.format(d).replace('.', '')
}
export function fmtFullDate(d: Date): string {
  return FULL_FMT.format(d)
}
/** «7 июл, 14:30» — дата и время для комментариев */
export function fmtDateTime(d: Date): string {
  return DATETIME_FMT.format(d).replace('.,', ',')
}

/** 'HH:MM' -> минуты от полуночи */
export function timeToMin(t: string): number {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}

/** минуты от полуночи -> 'HH:MM' */
export function minToTime(min: number): string {
  const m = Math.max(0, Math.min(24 * 60 - 5, Math.round(min)))
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

// ---------- Участники ----------

export const MEMBER_COLORS = [
  '#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444',
  '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#84cc16',
]

/** Фиксированный цвет встреч в календаре — чтобы отличать их от задач. */
export const MEETING_COLOR = '#7c3aed'

/**
 * Читает картинку из файла, обрезает по центру в квадрат и сжимает в data-URL
 * (JPEG), чтобы хранить аватарку прямо в board.json без раздувания.
 */
export function imageFileToAvatar(file: File, size = 96): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('Это не изображение'))
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      try {
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) return reject(new Error('Canvas недоступен'))
        const scale = Math.max(size / img.width, size / img.height)
        const w = img.width * scale
        const h = img.height * scale
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h)
        resolve(canvas.toDataURL('image/jpeg', 0.82))
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Не удалось открыть изображение'))
    }
    img.src = url
  })
}

/** WebP с прозрачностью в разы легче PNG (иконка лежит прямо в board.json); браузер не умеет — PNG */
function iconDataUrl(canvas: HTMLCanvasElement): string {
  const webp = canvas.toDataURL('image/webp', 0.9)
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png')
}

/**
 * Тяжёлую PNG-иконку доски (сохранённую прошлыми версиями) пережимает в WebP.
 * null — пережимать нечего или выигрыша нет.
 */
export function recompressIcon(dataUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    if (!dataUrl.startsWith('data:image/png') || dataUrl.length < 6_000) return resolve(null)
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = img.width
        canvas.height = img.height
        canvas.getContext('2d')!.drawImage(img, 0, 0)
        const out = canvas.toDataURL('image/webp', 0.9)
        resolve(out.startsWith('data:image/webp') && out.length < dataUrl.length * 0.6 ? out : null)
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = dataUrl
  })
}

/**
 * Иконка доски из файла. SVG сохраняем как есть (векторно, без растеризации) —
 * data-URL рендерим через <img>, скрипты внутри не исполняются. Растровые
 * форматы вписываем (contain) в квадрат 128px с прозрачным фоном, чтобы логотип
 * не обрезался, и сохраняем в WebP.
 */
export function imageFileToIcon(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)
    if (isSvg) {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(new Error('Не удалось прочитать SVG'))
      reader.readAsDataURL(file)
      return
    }
    if (!file.type.startsWith('image/')) return reject(new Error('Это не изображение'))
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      try {
        const size = 128
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) return reject(new Error('Canvas недоступен'))
        const scale = Math.min(size / img.width, size / img.height) // вписываем целиком
        const w = img.width * scale
        const h = img.height * scale
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h)
        resolve(iconDataUrl(canvas))
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Не удалось открыть изображение'))
    }
    img.src = url
  })
}

/** Совпадение карточки с поисковым запросом (по заголовку и тексту описания). */
export function cardMatchesQuery(c: { title: string; description?: string }, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const hay = (c.title + ' ' + (c.description ?? '').replace(/<[^>]*>/g, ' ')).toLowerCase()
  return hay.includes(q)
}

/** Фильтр досок: пустой набор — «Все»; иначе задача/заметка должна быть на одной из выбранных досок. */
/** Пункт фильтра «Без доски»: задачи и встречи, не привязанные ни к одной доске */
export const NO_BOARD = '__none__'

export function inBoardFilter(boardId: string | undefined, filter: ReadonlySet<string>): boolean {
  if (filter.size === 0) return true
  return boardId ? filter.has(boardId) : filter.has(NO_BOARD)
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

// ---------- base64 (unicode-безопасно) ----------

export function b64EncodeUtf8(str: string): string {
  const bytes = new TextEncoder().encode(str)
  return bytesToBase64(bytes)
}

/** sha файла, как его считает git (blob sha) — он же ревизия файла в GitHub Contents API */
export async function gitBlobSha(bytes: Uint8Array): Promise<string> {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`)
  const buf = new Uint8Array(head.length + bytes.length)
  buf.set(head)
  buf.set(bytes, head.length)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', buf))
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function b64DecodeUtf8(b64: string): string {
  const clean = b64.replace(/\s/g, '')
  const bin = atob(clean)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

export async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  return bytesToBase64(new Uint8Array(buf))
}

// ---------- Форматирование ----------

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} Б`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} КБ`
  return `${(n / 1024 / 1024).toFixed(1)} МБ`
}

/**
 * Есть ли в описании видимое содержимое. Вызывается при отрисовке каждой
 * карточки доски, поэтому без DOMParser — быстрый разбор регуляркой.
 */
/** Короткий текст без разметки (для журнала: сниппет комментария и т.п.). */
export function plainSnippet(html: string, max = 80): string {
  const text = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > max ? text.slice(0, max).trimEnd() + '…' : text
}

export function hasContent(html: string): boolean {
  if (!html) return false
  const stripped = html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&[a-z]+;|&#\d+;/gi, 'x')
  if (stripped.trim().length > 0) return true
  // Медиа без текста (картинка, разделитель и т.п.) тоже считается содержимым
  return /<(img|video|iframe|hr)\b/i.test(html)
}

export function sanitizeFileName(name: string): string {
  return name.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 80) || 'file'
}
