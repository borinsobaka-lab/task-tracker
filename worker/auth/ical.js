// iCalendar (RFC 5545) и CalDAV-XML для синхронизации с Яндекс Календарём:
// разбор и сборка .ics, развёртывание повторений (RRULE), часовые пояса,
// разбор ответов multistatus. Без зависимостей — работает в Cloudflare Workers.

// ---------- Разбор .ics ----------

/** Склеить перенесённые строки (RFC 5545 §3.1) */
export function unfold(text) {
  return String(text).replace(/\r?\n[ \t]/g, '')
}

/** Строка свойства → { name, params, value } */
export function parseLine(line) {
  // Имя и параметры до первого «:» вне кавычек
  let i = 0
  let inQ = false
  for (; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') inQ = !inQ
    else if (ch === ':' && !inQ) break
  }
  const head = line.slice(0, i)
  const value = line.slice(i + 1)
  const parts = []
  let cur = ''
  inQ = false
  for (const ch of head) {
    if (ch === '"') inQ = !inQ
    if (ch === ';' && !inQ) {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  parts.push(cur)
  const name = parts.shift().toUpperCase()
  const params = {}
  for (const p of parts) {
    const eq = p.indexOf('=')
    if (eq < 0) continue
    params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '')
  }
  return { name, params, value }
}

/** Текст .ics → дерево компонентов { name, props: [], children: [] } */
export function parseICS(text) {
  const root = { name: 'ROOT', props: [], children: [] }
  const stack = [root]
  for (const raw of unfold(text).split(/\r?\n/)) {
    if (!raw) continue
    const p = parseLine(raw)
    const top = stack[stack.length - 1]
    if (p.name === 'BEGIN') {
      const c = { name: p.value.toUpperCase(), props: [], children: [] }
      top.children.push(c)
      stack.push(c)
    } else if (p.name === 'END') {
      if (stack.length > 1) stack.pop()
    } else top.props.push(p)
  }
  return root
}

export function prop(comp, name) {
  return comp.props.find((p) => p.name === name)
}

export function props(comp, name) {
  return comp.props.filter((p) => p.name === name)
}

export function unescapeText(v) {
  return String(v || '').replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c))
}

export function escapeText(v) {
  return String(v || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

/** Перенос длинных строк по 73 символа (с запасом на многобайтные) */
export function fold(line) {
  if (line.length <= 73) return line
  const out = []
  for (let i = 0; i < line.length; i += 73) out.push((i ? ' ' : '') + line.slice(i, i + 73))
  return out.join('\r\n')
}

// ---------- Часовые пояса ----------

const fmtCache = new Map()

function tzFormatter(tz) {
  let f = fmtCache.get(tz)
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    } catch {
      f = null
    }
    fmtCache.set(tz, f)
  }
  return f
}

/** Смещение пояса tz относительно UTC (мс) в момент utcMs */
function tzOffset(tz, utcMs) {
  const f = tzFormatter(tz)
  if (!f) return null
  const p = {}
  for (const part of f.formatToParts(new Date(utcMs))) p[part.type] = part.value
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second)
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

/** Настенное время l = {y, mo, d, h, mi, s} в поясе tz → мс UTC */
export function zonedToUtc(l, tz, fallbackTz) {
  const asUtc = Date.UTC(l.y, l.mo - 1, l.d, l.h || 0, l.mi || 0, l.s || 0)
  let zone = tz
  if (!zone || tzFormatter(zone) === null) zone = fallbackTz
  if (!zone || tzFormatter(zone) === null) return asUtc
  let off = tzOffset(zone, asUtc)
  let t = asUtc - off
  const off2 = tzOffset(zone, t)
  if (off2 !== off) t = asUtc - off2
  return t
}

/** Мс UTC → настенное время в поясе tz */
export function utcToZoned(ms, tz) {
  const off = (tz && tzOffset(tz, ms)) || 0
  const d = new Date(ms + off)
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() }
}

// Windows-имена поясов, которые встречаются в приглашениях из Outlook/Exchange
const WIN_TZ = {
  'Russian Standard Time': 'Europe/Moscow',
  'Russia Time Zone 3': 'Europe/Samara',
  'Ekaterinburg Standard Time': 'Asia/Yekaterinburg',
  'N. Central Asia Standard Time': 'Asia/Novosibirsk',
  'North Asia Standard Time': 'Asia/Krasnoyarsk',
  'North Asia East Standard Time': 'Asia/Irkutsk',
  'Yakutsk Standard Time': 'Asia/Yakutsk',
  'Vladivostok Standard Time': 'Asia/Vladivostok',
  'Kaliningrad Standard Time': 'Europe/Kaliningrad',
  'UTC': 'UTC',
  'GMT Standard Time': 'Europe/London',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central European Standard Time': 'Europe/Warsaw',
  'FLE Standard Time': 'Europe/Kiev',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
}

function normTz(tz) {
  if (!tz) return ''
  const t = tz.replace(/^\/[^/]*\/[^/]*\//, '') // «/mozilla.org/20050126_1/Europe/Moscow»
  return WIN_TZ[t] || t
}

// ---------- Даты ----------

/**
 * Значение DTSTART/DTEND/RECURRENCE-ID/EXDATE → момент.
 * { allDay: true, date: 'YYYY-MM-DD', l } или { allDay: false, ms, l, tz }
 */
export function parseDateValue(value, params, defTz) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(value).trim())
  if (!m) return null
  const l = { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) }
  if (!m[4] || (params && params.VALUE === 'DATE')) {
    return { allDay: true, date: `${m[1]}-${m[2]}-${m[3]}`, l }
  }
  if (m[7]) return { allDay: false, ms: Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi, l.s), l, tz: 'UTC' }
  const tz = normTz(params && params.TZID) || defTz
  return { allDay: false, ms: zonedToUtc(l, tz, defTz), l, tz }
}

export function dateKey(l) {
  return `${l.y}-${String(l.mo).padStart(2, '0')}-${String(l.d).padStart(2, '0')}`
}

/** 'P1D', 'PT1H30M', '-PT15M' → мс */
export function parseDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v || '').trim())
  if (!m) return null
  const ms = ((+(m[2] || 0) * 7 + +(m[3] || 0)) * 86400 + +(m[4] || 0) * 3600 + +(m[5] || 0) * 60 + +(m[6] || 0)) * 1000
  return m[1] === '-' ? -ms : ms
}

const DAY_MS = 86400000

function addDaysL(l, n) {
  const d = new Date(Date.UTC(l.y, l.mo - 1, l.d + n))
  return { ...l, y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate() }
}

function daysInMonth(y, mo) {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate()
}

/** День недели настенной даты: 0=Вс … 6=Сб */
function weekday(y, mo, d) {
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay()
}

const WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }

// ---------- Повторения (RRULE) ----------

export function parseRRule(v) {
  const r = {}
  for (const part of String(v || '').split(';')) {
    const [k, val] = part.split('=')
    if (k && val !== undefined) r[k.toUpperCase()] = val
  }
  return r
}

/** Дни месяца (y, mo), подходящие под BYDAY с порядковыми номерами (1MO, -1FR, MO) */
function monthDaysByDay(y, mo, byday) {
  const n = daysInMonth(y, mo)
  const out = []
  for (const item of byday) {
    const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(item)
    if (!m || !(m[2] in WD)) continue
    const wd = WD[m[2]]
    const all = []
    for (let d = 1; d <= n; d++) if (weekday(y, mo, d) === wd) all.push(d)
    if (m[1]) {
      const k = +m[1]
      const d = k > 0 ? all[k - 1] : all[all.length + k]
      if (d) out.push(d)
    } else out.push(...all)
  }
  return [...new Set(out)].sort((a, b) => a - b)
}

/** Дни месяца по BYMONTHDAY (поддержка отрицательных) */
function monthDaysByMonthDay(y, mo, list) {
  const n = daysInMonth(y, mo)
  return [...new Set(list.map((x) => (x > 0 ? x : n + x + 1)).filter((d) => d >= 1 && d <= n))].sort((a, b) => a - b)
}

/**
 * Начала повторений (настенные даты/время в поясе события), попадающие в
 * окно [fromMs, toMs). start — DTSTART (parseDateValue). Возвращает массив l.
 * toUtc(l) переводит настенное время в мс UTC.
 */
export function expandRRule(rule, start, fromMs, toMs, toUtc, durMs) {
  const freq = rule.FREQ
  const interval = Math.max(1, +(rule.INTERVAL || 1))
  const count = rule.COUNT ? +rule.COUNT : Infinity
  let until = Infinity
  if (rule.UNTIL) {
    const u = parseDateValue(rule.UNTIL, {}, start.tz)
    if (u) until = u.allDay ? Date.UTC(u.l.y, u.l.mo - 1, u.l.d, 23, 59, 59) : u.ms
  }
  const byday = rule.BYDAY ? rule.BYDAY.split(',').map((s) => s.trim().toUpperCase()) : null
  const bymonthday = rule.BYMONTHDAY ? rule.BYMONTHDAY.split(',').map(Number).filter(Boolean) : null
  const bymonth = rule.BYMONTH ? rule.BYMONTH.split(',').map(Number).filter(Boolean) : null
  const s = start.l
  const out = []
  let n = 0
  // Грубая оценка UTC без пересчёта пояса: для отсечения далёких дат
  const shift = toUtc(s) - Date.UTC(s.y, s.mo - 1, s.d, s.h, s.mi, s.s)
  const approx = (l) => Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi, l.s) + shift
  const startKey = Date.UTC(s.y, s.mo - 1, s.d, s.h, s.mi, s.s)

  /** Обработать кандидатов одного периода; false — пора остановиться */
  const take = (cands) => {
    for (const l of cands) {
      const k = Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi, l.s)
      if (k < startKey) continue
      const a = approx(l)
      if (a > until + DAY_MS || n >= count) return false
      n++
      if (a > toMs + DAY_MS) return false
      if (a + durMs + DAY_MS < fromMs) continue
      const ms = toUtc(l)
      if (ms > until) return false
      if (ms < toMs && ms + Math.max(durMs, 1) > fromMs) out.push(l)
    }
    return true
  }
  const time = { h: s.h, mi: s.mi, s: s.s }

  for (let p = 0; p < 20000; p++) {
    let cands = []
    if (freq === 'DAILY') {
      const l = addDaysL(s, p * interval)
      if (bymonth && !bymonth.includes(l.mo)) {
        if (approx(l) > toMs + DAY_MS) break
        continue
      }
      if (byday && !byday.some((b) => WD[b.slice(-2)] === weekday(l.y, l.mo, l.d))) {
        if (approx(l) > toMs + DAY_MS) break
        continue
      }
      cands = [l]
    } else if (freq === 'WEEKLY') {
      // Неделя с понедельника (WKST=MO)
      const wd0 = (weekday(s.y, s.mo, s.d) + 6) % 7
      const monday = addDaysL(s, -wd0 + p * 7 * interval)
      const days = byday ? byday.map((b) => (WD[b.slice(-2)] + 6) % 7).filter((x) => !isNaN(x)) : [wd0]
      cands = [...new Set(days)].sort((a, b) => a - b).map((k) => ({ ...addDaysL(monday, k), ...time }))
    } else if (freq === 'MONTHLY') {
      const t = s.mo - 1 + p * interval
      const y = s.y + Math.floor(t / 12)
      const mo = (t % 12) + 1
      let days
      if (bymonthday) days = monthDaysByMonthDay(y, mo, bymonthday)
      else if (byday) days = monthDaysByDay(y, mo, byday)
      else days = s.d <= daysInMonth(y, mo) ? [s.d] : []
      cands = days.map((d) => ({ y, mo, d, ...time }))
    } else if (freq === 'YEARLY') {
      const y = s.y + p * interval
      const months = bymonth || [s.mo]
      for (const mo of months) {
        let days
        if (bymonthday) days = monthDaysByMonthDay(y, mo, bymonthday)
        else if (byday) days = monthDaysByDay(y, mo, byday)
        else days = s.d <= daysInMonth(y, mo) ? [s.d] : []
        cands.push(...days.map((d) => ({ y, mo, d, ...time })))
      }
    } else {
      return [s]
    }
    if (!take(cands)) break
  }
  return out
}

// ---------- Событие VEVENT → данные ----------

const VIDEO_RE =
  /https?:\/\/(?:[\w-]+\.)*(?:telemost\.yandex\.[a-z.]+|telemost\.360\.yandex\.[a-z.]+|meet\.google\.com|zoom\.us|[\w-]+\.zoom\.us|teams\.microsoft\.com|teams\.live\.com|ktalk\.ru|[\w-]+\.ktalk\.ru|jazz\.sber\.ru|salutejazz\.ru|meet\.jit\.si|webex\.com|[\w-]+\.webex\.com|skype\.com|join\.skype\.com|whereby\.com|vk\.com\/call|calls\.vk\.com|dion\.vc|[\w-]+\.dion\.vc|mts-link\.ru|[\w-]+\.mts-link\.ru|pruffme\.com|[\w-]+\.webinar\.ru|trueconf\.[a-z]+)[^\s<>"')\]]*/i

/** Ссылка на видеовстречу из текста */
export function findVideoLink(...texts) {
  for (const t of texts) {
    const m = t && VIDEO_RE.exec(t)
    if (m) return m[0].replace(/[.,;]+$/, '')
  }
  return ''
}

export function findPhones(text) {
  const out = []
  const re = /tel:([+\d][\d\-() ,;#*w]{5,})/gi
  let m
  while ((m = re.exec(text || '')) && out.length < 5) out.push(m[1].trim())
  return out
}

const PARTSTAT = { 'NEEDS-ACTION': 'needsAction', ACCEPTED: 'accepted', DECLINED: 'declined', TENTATIVE: 'tentative', DELEGATED: 'declined' }
export const PARTSTAT_OUT = { accepted: 'ACCEPTED', declined: 'DECLINED', tentative: 'TENTATIVE', needsAction: 'NEEDS-ACTION' }

function mailOf(v) {
  return String(v || '').replace(/^mailto:/i, '').trim().toLowerCase()
}

const YA_DOMAINS = ['yandex.ru', 'ya.ru', 'yandex.com', 'yandex.by', 'yandex.kz', 'yandex.ua', 'yandex.com.tr', 'narod.ru']

/** Тот же ли это адрес (у Яндекса: ya.ru = yandex.ru, точка = дефис в логине) */
export function sameMail(a, b) {
  a = mailOf(a)
  b = mailOf(b)
  if (a === b) return true
  const [la, da] = a.split('@')
  const [lb, db] = b.split('@')
  if (!da || !db || !YA_DOMAINS.includes(da) || !YA_DOMAINS.includes(db)) return false
  return la.replace(/\./g, '-') === lb.replace(/\./g, '-')
}

/** Общие поля VEVENT (без времени) */
export function eventFields(ev, selfEmail) {
  const text = (n) => unescapeText(prop(ev, n)?.value || '')
  const org = prop(ev, 'ORGANIZER')
  const organizer = org ? { name: unescapeText(org.params.CN || ''), email: mailOf(org.value) } : null
  const attendees = props(ev, 'ATTENDEE').map((a) => ({
    name: unescapeText(a.params.CN || ''),
    email: mailOf(a.value),
    status: PARTSTAT[(a.params.PARTSTAT || 'NEEDS-ACTION').toUpperCase()] || 'needsAction',
    optional: (a.params.ROLE || '').toUpperCase() === 'OPT-PARTICIPANT',
    resource: ['RESOURCE', 'ROOM'].includes((a.params.CUTYPE || '').toUpperCase()),
    organizer: !!organizer && sameMail(a.value, organizer.email),
    self: !!selfEmail && sameMail(a.value, selfEmail),
  }))
  if (organizer && !attendees.some((a) => a.organizer) && attendees.length) {
    attendees.unshift({ name: organizer.name, email: organizer.email, status: 'accepted', optional: false, resource: false, organizer: true, self: !!selfEmail && sameMail(organizer.email, selfEmail) })
  }
  const description = text('DESCRIPTION')
  const location = text('LOCATION')
  const url = text('URL')
  // Яндекс Телемост и другие сервисы кладут ссылку в X-свойства
  let xLink = ''
  for (const p of ev.props) {
    if (p.name.startsWith('X-') && /^https?:\/\//i.test(p.value) && /CONF|TELEMOST|MEET|VIDEO|ONLINE|JOIN/.test(p.name)) {
      xLink = unescapeText(p.value)
      break
    }
  }
  const video = xLink || findVideoLink(url, location, description)
  const self = attendees.find((a) => a.self)
  const iAmOrganizer = !!organizer && !!selfEmail && sameMail(organizer.email, selfEmail)
  return {
    uid: prop(ev, 'UID')?.value || '',
    title: text('SUMMARY'),
    description,
    location,
    url: url && url !== video ? url : '',
    organizer,
    attendees,
    myStatus: iAmOrganizer ? 'organizer' : self ? self.status : '',
    canRespond: !!self && !iAmOrganizer,
    conference: video || findPhones(description).length ? { name: '', video: video ? [{ uri: video, label: '' }] : [], phones: findPhones(description).map((p) => ({ uri: `tel:${p}`, label: p, pin: '' })) } : null,
    status: (prop(ev, 'STATUS')?.value || '').toUpperCase(),
    ttCardId: prop(ev, 'X-TT-CARD-ID')?.value || '',
    updated: (() => {
      const lm = prop(ev, 'LAST-MODIFIED') || prop(ev, 'DTSTAMP')
      const d = lm && parseDateValue(lm.value, lm.params, 'UTC')
      return d && !d.allDay ? new Date(d.ms).toISOString() : ''
    })(),
  }
}

/**
 * Все экземпляры событий ресурса .ics в окне [fromMs, toMs).
 * Возвращает [{ ...eventFields, allDay, start, end, recurrenceId, recurring }]
 * start/end — ISO (UTC) или 'YYYY-MM-DD' (весь день, end — исключительно).
 */
export function eventsFromICS(text, fromMs, toMs, defTz, selfEmail) {
  const cal = parseICS(text).children.find((c) => c.name === 'VCALENDAR')
  if (!cal) return []
  const vevents = cal.children.filter((c) => c.name === 'VEVENT')
  const masters = vevents.filter((e) => !prop(e, 'RECURRENCE-ID'))
  const overrides = vevents.filter((e) => prop(e, 'RECURRENCE-ID'))
  const out = []

  const timing = (ev) => {
    const ds = prop(ev, 'DTSTART')
    const start = ds && parseDateValue(ds.value, ds.params, defTz)
    if (!start) return null
    const de = prop(ev, 'DTEND')
    let end = de && parseDateValue(de.value, de.params, defTz)
    let durMs
    if (end) durMs = start.allDay ? Date.UTC(end.l.y, end.l.mo - 1, end.l.d) - Date.UTC(start.l.y, start.l.mo - 1, start.l.d) : end.ms - start.ms
    else {
      const du = parseDuration(prop(ev, 'DURATION')?.value)
      durMs = du ?? (start.allDay ? DAY_MS : 0)
    }
    return { start, durMs: Math.max(0, durMs) }
  }

  const emit = (ev, l, start, durMs, recurrenceId, recurring) => {
    const f = eventFields(ev, selfEmail)
    if (f.status === 'CANCELLED') return
    let s, e
    if (start.allDay) {
      const days = Math.max(1, Math.round(durMs / DAY_MS))
      s = dateKey(l)
      e = dateKey(addDaysL(l, days))
      const sMs = Date.UTC(l.y, l.mo - 1, l.d)
      if (sMs >= toMs + DAY_MS || sMs + days * DAY_MS <= fromMs - DAY_MS) return
    } else {
      const ms = zonedToUtc(l, start.tz, defTz)
      if (ms >= toMs || ms + Math.max(durMs, 1) <= fromMs) return
      s = new Date(ms).toISOString()
      e = new Date(ms + durMs).toISOString()
    }
    out.push({ ...f, allDay: start.allDay, start: s, end: e, recurrenceId, recurring })
  }

  const keyOf = (d) => (d.allDay ? d.date : String(d.ms))

  for (const ev of masters) {
    const t = timing(ev)
    if (!t) continue
    const rr = prop(ev, 'RRULE')
    if (!rr) {
      emit(ev, t.start.l, t.start, t.durMs, '', false)
      continue
    }
    const uid = prop(ev, 'UID')?.value
    const ex = new Set()
    for (const p of props(ev, 'EXDATE')) {
      for (const v of p.value.split(',')) {
        const d = parseDateValue(v, p.params, t.start.tz || defTz)
        if (d) ex.add(d.allDay ? d.date : String(d.ms))
      }
    }
    const ovKeys = new Set()
    for (const o of overrides) {
      if (prop(o, 'UID')?.value !== uid) continue
      const r = prop(o, 'RECURRENCE-ID')
      const d = parseDateValue(r.value, r.params, t.start.tz || defTz)
      if (d) ovKeys.add(keyOf(d))
    }
    const toUtc = (l) => (t.start.allDay ? Date.UTC(l.y, l.mo - 1, l.d) : zonedToUtc(l, t.start.tz, defTz))
    const rule = parseRRule(rr.value)
    for (const l of expandRRule(rule, t.start, fromMs, toMs, toUtc, t.durMs)) {
      const key = t.start.allDay ? dateKey(l) : String(toUtc(l))
      if (ex.has(key) || ovKeys.has(key)) continue
      emit(ev, l, t.start, t.durMs, key, true)
    }
  }
  for (const o of overrides) {
    const t = timing(o)
    if (!t) continue
    const r = prop(o, 'RECURRENCE-ID')
    const d = parseDateValue(r.value, r.params, t.start.tz || defTz)
    emit(o, t.start.l, t.start, t.durMs, d ? keyOf(d) : '', true)
  }
  return out
}

/**
 * Ответ на приглашение: сменить PARTSTAT участника selfEmail во всех VEVENT
 * ресурса (у повторяющейся встречи — для всех повторений). null — участника нет.
 */
export function setPartstat(text, selfEmail, status) {
  const ps = PARTSTAT_OUT[status]
  if (!ps) return null
  let found = false
  const lines = unfold(text).split(/\r?\n/).map((line) => {
    if (!/^ATTENDEE[;:]/i.test(line)) return line
    const p = parseLine(line)
    if (!sameMail(p.value, selfEmail)) return line
    found = true
    const colon = line.length - p.value.length - 1
    let head = line.slice(0, colon)
    if (/;PARTSTAT=[^;:]*/i.test(head)) head = head.replace(/;PARTSTAT=[^;:]*/i, `;PARTSTAT=${ps}`)
    else head += `;PARTSTAT=${ps}`
    head = head.replace(/;RSVP=TRUE/i, '')
    return `${head}:${p.value}`
  })
  if (!found) return null
  return lines.filter((l, i) => l || i < lines.length - 1).map(fold).join('\r\n')
}

/** Собрать .ics одного события из задачи трекера */
export function buildICS(ev) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const dt = (v) => v.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//task-tracker//RU',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${ev.uid}`,
    `DTSTAMP:${stamp}`,
    `LAST-MODIFIED:${stamp}`,
    ev.allDay ? `DTSTART;VALUE=DATE:${ev.start.replace(/-/g, '')}` : `DTSTART:${dt(ev.start)}`,
    ev.allDay ? `DTEND;VALUE=DATE:${ev.end.replace(/-/g, '')}` : `DTEND:${dt(ev.end)}`,
    `SUMMARY:${escapeText(ev.title)}`,
  ]
  if (ev.description) lines.push(`DESCRIPTION:${escapeText(ev.description)}`)
  if (ev.location) lines.push(`LOCATION:${escapeText(ev.location)}`)
  if (ev.url) lines.push(`URL:${ev.url}`)
  if (ev.transparent) lines.push('TRANSP:TRANSPARENT')
  lines.push(`X-TT-CARD-ID:${ev.cardId}`, 'END:VEVENT', 'END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

// ---------- CalDAV: ответ multistatus ----------

export function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
}

const NS = '(?:[A-Za-z][\\w.-]*:)?'

/** Содержимое первого элемента name (без учёта префикса пространства имён) */
export function xmlTag(xml, name) {
  const re = new RegExp(`<${NS}${name}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${NS}${name}\\s*>)`, 'i')
  const m = re.exec(xml)
  return m ? m[1] ?? '' : null
}

export function xmlTags(xml, name) {
  const re = new RegExp(`<${NS}${name}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${NS}${name}\\s*>)`, 'gi')
  const out = []
  let m
  while ((m = re.exec(xml))) out.push(m[1] ?? '')
  return out
}

/** multistatus → [{ href, props: xml-строка успешного propstat }] */
export function multistatus(xml) {
  return xmlTags(xml, 'response').map((r) => {
    const href = decodeXml((xmlTag(r, 'href') || '').trim())
    const ok = xmlTags(r, 'propstat').filter((p) => /\s200\s/.test(xmlTag(p, 'status') || ' 200 '))
    return { href, props: ok.join('\n') }
  })
}
