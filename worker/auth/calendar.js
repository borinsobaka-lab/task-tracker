// Синхронизация календаря «Задач» с Google Календарём и Яндекс Календарём.
//
// Подключение — у каждого участника своё (по сессии входа по почте):
//   • Google — OAuth 2.0 (нужны секреты GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET);
//   • Яндекс — CalDAV (caldav.yandex.ru) по логину и паролю приложения.
// Ключи доступа хранятся в KV в зашифрованном виде (AES-GCM).
//
// Из внешнего календаря в «Задачи»: GET /cal/events — встречи за период со всеми
// данными (участники, почта, описание, ссылка на видео, телефон), POST /cal/respond —
// принять / отклонить / «возможно». Изменённые во внешнем календаре время или
// название встречи, отправленной из «Задач», приложение переносит в задачу.
// Из «Задач» во внешний календарь: cron раз в минуту отправляет встречи и задачи
// участника (где он ответственный) в его календарь и убирает удалённые.
//
//   GET  /cal/accounts            — подключения участника
//   POST /cal/google/start        — адрес входа Google  → { url }
//   GET  /cal/google/callback     — возврат из Google (без сессии, по подписанному state)
//   POST /cal/yandex/connect      — { login, password }
//   POST /cal/settings            — { provider, push?, target? }
//   POST /cal/disconnect          — { provider }
//   GET  /cal/events?from&to      — события (ISO)
//   POST /cal/respond             — { provider, calendarId, eventId, href, status }

import { buildICS, decodeXml, eventsFromICS, multistatus, setPartstat, xmlTag } from './ical.js'

const GOOGLE_SCOPES = 'openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly'
const GAPI = 'https://www.googleapis.com/calendar/v3'
const YA = 'https://caldav.yandex.ru'
const PUSH_MODES = ['none', 'meetings', 'timed', 'all']
const DEFAULT_PUSH = 'timed'
const MAX_RANGE_DAYS = 70
const SYNC_PAST_DAYS = 7
const SYNC_AHEAD_DAYS = 90
const MAX_OPS_PER_RUN = 25 // запросов к календарям за один запуск cron (лимит подзапросов воркера)
const FULL_SYNC_MS = 3 * 3600 * 1000

// ---------- Маршруты ----------

export async function calendarRoutes(request, env, url, d) {
  const p = url.pathname
  if (p === '/cal/google/callback' && request.method === 'GET') return googleCallback(request, env, url, d)
  const s = await d.authorize(request, env)
  if (s instanceof Response) return s
  const m = s.m
  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {}
  if (p === '/cal/accounts' && request.method === 'GET') return d.json(await accountsView(env, m))
  if (p === '/cal/google/start' && request.method === 'POST') return googleStart(request, env, m, d)
  if (p === '/cal/yandex/connect' && request.method === 'POST') return yandexConnect(env, m, body, d)
  if (p === '/cal/settings' && request.method === 'POST') return saveSettings(env, m, body, d)
  if (p === '/cal/disconnect' && request.method === 'POST') return disconnect(env, m, body, d)
  if (p === '/cal/events' && request.method === 'GET') return listEvents(env, m, url, d)
  if (p === '/cal/respond' && request.method === 'POST') return respond(env, m, body, d)
  return d.json({ error: 'not_found' }, 404)
}

// ---------- Хранилище ----------

async function loadAcc(env, m) {
  return JSON.parse((await env.AUTH_KV.get(`cal:acc:${m}`)) || '{}')
}

async function saveAcc(env, m, acc) {
  if (acc.google || acc.yandex) await env.AUTH_KV.put(`cal:acc:${m}`, JSON.stringify(acc))
  else await env.AUTH_KV.delete(`cal:acc:${m}`)
  const list = new Set(JSON.parse((await env.AUTH_KV.get('cal:members')) || '[]'))
  const had = list.has(m)
  if (acc.google || acc.yandex) list.add(m)
  else list.delete(m)
  if (had !== list.has(m)) await env.AUTH_KV.put('cal:members', JSON.stringify([...list]))
}

async function loadMap(env, m, prov) {
  return JSON.parse((await env.AUTH_KV.get(`cal:map:${m}:${prov}`)) || '{}')
}

async function saveMap(env, m, prov, map) {
  if (Object.keys(map).length) await env.AUTH_KV.put(`cal:map:${m}:${prov}`, JSON.stringify(map))
  else await env.AUTH_KV.delete(`cal:map:${m}:${prov}`)
}

/** Пометить, что нужно досинхронизировать (подключили календарь и т.п.) */
async function markPending(env) {
  const st = JSON.parse((await env.AUTH_KV.get('cal:state')) || '{}')
  if (!st.pending) await env.AUTH_KV.put('cal:state', JSON.stringify({ ...st, pending: true }))
}

// ---------- Шифрование ключей доступа ----------

let aesKey = null

async function cryptoKey(env) {
  if (aesKey) return aesKey
  let secret = await env.AUTH_KV.get('cfg:session-secret')
  if (!secret) {
    secret = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')
    await env.AUTH_KV.put('cfg:session-secret', secret)
  }
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${secret}:calendar`))
  aesKey = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
  return aesKey
}

async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(env), new TextEncoder().encode(text)))
  return `${b64(iv)}.${b64(ct)}`
}

async function unseal(env, s) {
  const [iv, ct] = String(s || '').split('.')
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await cryptoKey(env), unb64(ct))
  return new TextDecoder().decode(pt)
}

// ---------- Подключения ----------

async function accountsView(env, m) {
  const acc = await loadAcc(env, m)
  return {
    googleAvailable: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    google: acc.google ? { email: acc.google.email, push: acc.google.push || DEFAULT_PUSH, error: acc.google.error || '' } : null,
    yandex: acc.yandex
      ? {
          login: acc.yandex.login,
          push: acc.yandex.push || DEFAULT_PUSH,
          target: acc.yandex.target,
          calendars: (acc.yandex.cals || []).map((c) => ({ href: c.href, name: c.name })),
          error: acc.yandex.error || '',
        }
      : null,
  }
}

async function saveSettings(env, m, body, d) {
  const acc = await loadAcc(env, m)
  const a = acc[body.provider === 'yandex' ? 'yandex' : 'google']
  if (!a) return d.json({ error: 'not_connected', message: 'Календарь не подключён' }, 400)
  if (body.push !== undefined) {
    if (!PUSH_MODES.includes(body.push)) return d.json({ error: 'bad_push' }, 400)
    a.push = body.push
  }
  if (body.provider === 'yandex' && body.target) {
    if (!(a.cals || []).some((c) => c.href === body.target)) return d.json({ error: 'bad_target' }, 400)
    a.target = body.target
  }
  await saveAcc(env, m, acc)
  await markPending(env)
  return d.json(await accountsView(env, m))
}

async function disconnect(env, m, body, d) {
  const prov = body.provider === 'yandex' ? 'yandex' : 'google'
  const acc = await loadAcc(env, m)
  if (acc[prov]) {
    // Убираем из календаря отправленные туда задачи (сколько успеем)
    const map = await loadMap(env, m, prov)
    const refs = Object.values(map).slice(0, 40)
    try {
      const client = await providerClient(env, m, prov, acc[prov])
      await Promise.all(refs.map((e) => client.remove(e.r).catch(() => {})))
    } catch {
      /* ключ уже недействителен — события останутся */
    }
    if (prov === 'google' && acc.google.rt) {
      try {
        await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(await unseal(env, acc.google.rt))}`, { method: 'POST' })
      } catch {
        /* не важно */
      }
    }
    delete acc[prov]
    gTokens.delete(m)
    await saveAcc(env, m, acc)
    await env.AUTH_KV.delete(`cal:map:${m}:${prov}`)
  }
  return d.json(await accountsView(env, m))
}

// ---------- Google: вход ----------

function redirectUri(request) {
  return `${new URL(request.url).origin}/cal/google/callback`
}

async function googleStart(request, env, m, d) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return d.json({ error: 'google_off', message: 'Владелец ещё не включил Google Календарь (нужны ключи Google в настройках репозитория).' }, 400)
  }
  const now = Math.floor(Date.now() / 1000)
  const state = await d.sign(env, { m, k: 'gcal', iat: now, exp: now + 900 })
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(request),
    response_type: 'code',
    scope: GOOGLE_SCOPES,
    access_type: 'offline',
    prompt: 'consent select_account',
    include_granted_scopes: 'true',
    state,
  })
  return d.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${q}` })
}

function backToApp(env, params) {
  const app = env.APP_URL || '/'
  const q = new URLSearchParams(params).toString()
  return new Response(null, { status: 302, headers: { Location: `${app}${app.includes('?') ? '&' : '?'}${q}` } })
}

async function googleCallback(request, env, url, d) {
  const state = await d.verify(env, url.searchParams.get('state') || '')
  if (!state || state.k !== 'gcal') return backToApp(env, { calendar: 'google', calendar_error: 'Ссылка устарела — подключите ещё раз.' })
  const code = url.searchParams.get('code')
  if (!code) return backToApp(env, { calendar: 'google', calendar_error: url.searchParams.get('error') === 'access_denied' ? 'Доступ к календарю не выдан.' : 'Google не выдал доступ.' })
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri(request),
      grant_type: 'authorization_code',
    }),
  })
  const tok = await res.json().catch(() => ({}))
  if (!res.ok || !tok.refresh_token) {
    return backToApp(env, { calendar: 'google', calendar_error: `Google: ${tok.error_description || tok.error || res.status}` })
  }
  if (!String(tok.scope || '').includes('calendar.events')) {
    return backToApp(env, { calendar: 'google', calendar_error: 'Не отмечен доступ к календарю — подключите ещё раз и поставьте все галочки.' })
  }
  let email = ''
  try {
    email = JSON.parse(new TextDecoder().decode(unb64(tok.id_token.split('.')[1]))).email || ''
  } catch {
    /* без почты */
  }
  const acc = await loadAcc(env, state.m)
  acc.google = { email, rt: await seal(env, tok.refresh_token), push: acc.google?.push || DEFAULT_PUSH }
  gTokens.set(state.m, { token: tok.access_token, exp: Date.now() + (tok.expires_in - 120) * 1000 })
  await saveAcc(env, state.m, acc)
  await markPending(env)
  return backToApp(env, { calendar: 'google' })
}

// ---------- Google: API ----------

const gTokens = new Map()

class CalError extends Error {
  constructor(message, auth) {
    super(message)
    this.auth = !!auth
  }
}

async function googleToken(env, m, a) {
  const c = gTokens.get(m)
  if (c && c.exp > Date.now()) return c.token
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID || '',
      client_secret: env.GOOGLE_CLIENT_SECRET || '',
      refresh_token: await unseal(env, a.rt),
      grant_type: 'refresh_token',
    }),
  })
  const tok = await res.json().catch(() => ({}))
  if (!res.ok) {
    const auth = tok.error === 'invalid_grant' || res.status === 401
    throw new CalError(auth ? 'Google отозвал доступ — подключите календарь заново.' : `Google: ${tok.error_description || tok.error || res.status}`, auth)
  }
  gTokens.set(m, { token: tok.access_token, exp: Date.now() + (tok.expires_in - 120) * 1000 })
  return tok.access_token
}

async function gapi(env, m, a, path, init = {}) {
  const token = await googleToken(env, m, a)
  const res = await fetch(`${GAPI}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) },
  })
  if (res.status === 401) {
    gTokens.delete(m)
    throw new CalError('Google отозвал доступ — подключите календарь заново.', true)
  }
  return res
}

async function gjson(res) {
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new CalError(`Google: ${data.error?.message || res.status}`, res.status === 403 && /insufficient/i.test(data.error?.message || ''))
  return data
}

const gCalCache = new Map()

async function googleCalendars(env, m, a) {
  const c = gCalCache.get(m)
  if (c && c.at > Date.now() - 10 * 60000) return c.list
  const data = await gjson(await gapi(env, m, a, '/users/me/calendarList?minAccessRole=reader&maxResults=50'))
  const list = (data.items || [])
    .filter((x) => !x.hidden && (x.selected || x.primary) && !/#holiday@|#contacts@|#weeknum@/.test(x.id))
    .sort((x, y) => (y.primary ? 1 : 0) - (x.primary ? 1 : 0))
    .slice(0, 8)
    .map((x) => ({ id: x.id, name: x.summaryOverride || x.summary || '', color: x.backgroundColor || '', primary: !!x.primary }))
  gCalCache.set(m, { at: Date.now(), list })
  return list
}

function googleEvent(ev, cal) {
  const allDay = !!ev.start?.date
  const conf = ev.conferenceData
  const video = []
  const phones = []
  let more = ''
  for (const ep of conf?.entryPoints || []) {
    if (ep.entryPointType === 'video') video.push({ uri: ep.uri, label: ep.label || '' })
    else if (ep.entryPointType === 'phone') phones.push({ uri: ep.uri, label: ep.label || ep.uri.replace(/^tel:/, ''), pin: ep.pin || ep.accessCode || ep.passcode || '' })
    else if (ep.entryPointType === 'sip') video.push({ uri: ep.uri, label: ep.label || 'SIP' })
    else if (ep.entryPointType === 'more') more = ep.uri
  }
  if (!video.length && ev.hangoutLink) video.push({ uri: ev.hangoutLink, label: '' })
  const attendees = (ev.attendees || []).map((x) => ({
    name: x.displayName || '',
    email: (x.email || '').toLowerCase(),
    status: x.responseStatus || 'needsAction',
    optional: !!x.optional,
    resource: !!x.resource,
    organizer: !!x.organizer,
    self: !!x.self,
  }))
  const self = attendees.find((x) => x.self)
  const iAmOrganizer = !!ev.organizer?.self || !!ev.creator?.self && !ev.organizer
  return {
    id: `g:${cal.id}:${ev.id}`,
    provider: 'google',
    calendarId: cal.id,
    calendarName: cal.name,
    color: cal.color,
    eventId: ev.id,
    title: ev.summary || '',
    description: ev.description || '',
    descriptionHtml: true,
    location: ev.location || '',
    url: '',
    allDay,
    start: allDay ? ev.start.date : new Date(ev.start.dateTime).toISOString(),
    end: allDay ? ev.end.date : new Date(ev.end.dateTime).toISOString(),
    organizer: ev.organizer ? { name: ev.organizer.displayName || '', email: (ev.organizer.email || '').toLowerCase() } : null,
    attendees,
    myStatus: iAmOrganizer ? 'organizer' : self ? self.status : '',
    canRespond: !!self && !iAmOrganizer,
    conference: video.length || phones.length ? { name: conf?.conferenceSolution?.name || (ev.hangoutLink ? 'Google Meet' : ''), video, phones, more } : null,
    link: ev.htmlLink || '',
    recurring: !!ev.recurringEventId,
    updated: ev.updated || '',
    cardId: ev.extendedProperties?.private?.ttCardId || '',
  }
}

async function googleEvents(env, m, a, fromIso, toIso) {
  const cals = await googleCalendars(env, m, a)
  const lists = await Promise.all(
    cals.map(async (cal) => {
      const q = new URLSearchParams({ timeMin: fromIso, timeMax: toIso, singleEvents: 'true', orderBy: 'startTime', maxResults: '250' })
      const res = await gapi(env, m, a, `/calendars/${encodeURIComponent(cal.id)}/events?${q}`)
      if (res.status === 404 || res.status === 403) return []
      const data = await gjson(res)
      return (data.items || []).filter((ev) => ev.status !== 'cancelled' && ev.start).map((ev) => googleEvent(ev, cal))
    }),
  )
  return lists.flat()
}

async function googleRespond(env, m, a, calendarId, eventId, status) {
  const path = `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`
  const ev = await gjson(await gapi(env, m, a, path))
  const attendees = ev.attendees || []
  const me = attendees.find((x) => x.self)
  if (!me) throw new CalError('Вы не участник этой встречи')
  me.responseStatus = status
  const res = await gapi(env, m, a, `${path}?sendUpdates=all`, { method: 'PATCH', body: JSON.stringify({ attendees }) })
  const cal = (await googleCalendars(env, m, a)).find((c) => c.id === calendarId) || { id: calendarId, name: '', color: '' }
  return googleEvent(await gjson(res), cal)
}

// ---------- Яндекс: CalDAV ----------

function yaAuth(login, password) {
  const bytes = new TextEncoder().encode(`${login}:${password}`)
  return `Basic ${b64std(bytes)}`
}

function yaSelf(login) {
  return login.includes('@') ? login.toLowerCase() : `${login.toLowerCase()}@yandex.ru`
}

async function dav(auth, method, path, body, headers = {}) {
  const res = await fetch(path.startsWith('http') ? path : `${YA}${path}`, {
    method,
    headers: {
      Authorization: auth,
      'User-Agent': 'task-tracker-calendar',
      ...(body ? { 'Content-Type': headers['Content-Type'] || 'application/xml; charset=utf-8' } : {}),
      ...headers,
    },
    body,
  })
  if (res.status === 401) throw new CalError('Яндекс не пустил: проверьте логин и пароль приложения.', true)
  return res
}

const PROPFIND_CALS = `<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:A="http://apple.com/ns/ical/">
<D:prop><D:resourcetype/><D:displayname/><C:supported-calendar-component-set/><A:calendar-color/></D:prop>
</D:propfind>`

async function yandexDiscover(auth) {
  let home = ''
  const r1 = await dav(auth, 'PROPFIND', '/', `<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:current-user-principal/></D:prop></D:propfind>`, { Depth: '0' })
  if (!r1.ok && r1.status !== 207) throw new CalError(`Яндекс: ${r1.status}`)
  const principal = decodeXml((xmlTag(xmlTag(await r1.text(), 'current-user-principal') || '', 'href') || '').trim())
  if (principal) {
    const r2 = await dav(auth, 'PROPFIND', principal, `<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:prop><C:calendar-home-set/></D:prop></D:propfind>`, { Depth: '0' })
    home = decodeXml((xmlTag(xmlTag(await r2.text(), 'calendar-home-set') || '', 'href') || '').trim())
  }
  if (!home) throw new CalError('Яндекс: не нашёл календари в аккаунте')
  const r3 = await dav(auth, 'PROPFIND', home, PROPFIND_CALS, { Depth: '1' })
  const cals = []
  for (const r of multistatus(await r3.text())) {
    const rt = xmlTag(r.props, 'resourcetype') || ''
    if (!/<(?:[\w-]+:)?calendar[\s/>]/i.test(rt)) continue
    const comps = xmlTag(r.props, 'supported-calendar-component-set')
    if (comps && !/VEVENT/i.test(comps)) continue
    cals.push({ href: r.href, name: decodeXml(xmlTag(r.props, 'displayname') || '').trim() || 'Календарь', color: decodeXml(xmlTag(r.props, 'calendar-color') || '').trim().slice(0, 7) })
  }
  if (!cals.length) throw new CalError('Яндекс: в аккаунте нет календарей событий')
  return { home, cals }
}

async function yandexConnect(env, m, body, d) {
  const login = String(body.login || '').trim().toLowerCase()
  const password = String(body.password || '').replace(/\s+/g, '')
  if (!login || !password) return d.json({ error: 'bad_input', message: 'Введите логин и пароль приложения' }, 400)
  const auth = yaAuth(login, password)
  let found
  try {
    found = await yandexDiscover(auth)
  } catch (e) {
    return d.json({ error: 'yandex_failed', message: e.message }, e.auth ? 401 : 502)
  }
  const acc = await loadAcc(env, m)
  acc.yandex = {
    login,
    pw: await seal(env, password),
    home: found.home,
    cals: found.cals,
    target: found.cals[0].href,
    push: acc.yandex?.push || DEFAULT_PUSH,
  }
  await saveAcc(env, m, acc)
  await markPending(env)
  return d.json(await accountsView(env, m))
}

function davTime(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
}

async function yandexEvents(env, a, fromMs, toMs) {
  const auth = yaAuth(a.login, await unseal(env, a.pw))
  const self = yaSelf(a.login)
  const tz = env.TZ_NAME || 'Europe/Moscow'
  const q = `<?xml version="1.0" encoding="utf-8"?>
<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
<D:prop><D:getetag/><C:calendar-data/></D:prop>
<C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT"><C:time-range start="${davTime(fromMs)}" end="${davTime(toMs)}"/></C:comp-filter></C:comp-filter></C:filter>
</C:calendar-query>`
  const lists = await Promise.all(
    (a.cals || []).slice(0, 10).map(async (cal) => {
      const res = await dav(auth, 'REPORT', cal.href, q, { Depth: '1' })
      if (res.status === 404 || res.status === 403) return []
      if (!res.ok && res.status !== 207) throw new CalError(`Яндекс: ${res.status}`)
      const out = []
      for (const r of multistatus(await res.text())) {
        const data = decodeXml(xmlTag(r.props, 'calendar-data') || '')
        if (!data) continue
        for (const ev of eventsFromICS(data, fromMs, toMs, tz, self)) {
          out.push({
            id: `y:${hashStr(r.href)}:${ev.recurrenceId || '0'}`,
            provider: 'yandex',
            calendarId: cal.href,
            calendarName: cal.name,
            color: cal.color,
            eventId: ev.uid,
            href: r.href,
            title: ev.title,
            description: ev.description,
            descriptionHtml: false,
            location: ev.location,
            url: ev.url,
            allDay: ev.allDay,
            start: ev.start,
            end: ev.end,
            organizer: ev.organizer,
            attendees: ev.attendees,
            myStatus: ev.myStatus,
            canRespond: ev.canRespond,
            conference: ev.conference,
            link: '',
            recurring: ev.recurring,
            updated: ev.updated,
            cardId: ev.ttCardId,
          })
        }
      }
      return out
    }),
  )
  return lists.flat()
}

async function yandexRespond(env, a, href, status) {
  const auth = yaAuth(a.login, await unseal(env, a.pw))
  const res = await dav(auth, 'GET', href)
  if (!res.ok) throw new CalError(`Яндекс: встреча не найдена (${res.status})`)
  const etag = res.headers.get('ETag')
  const next = setPartstat(await res.text(), yaSelf(a.login), status)
  if (!next) throw new CalError('Вы не участник этой встречи')
  const put = await dav(auth, 'PUT', href, next, { 'Content-Type': 'text/calendar; charset=utf-8', ...(etag ? { 'If-Match': etag } : {}) })
  if (!put.ok) throw new CalError(`Яндекс не сохранил ответ (${put.status})`)
}

// ---------- События: чтение и ответ ----------

// Для MCP-ассистента: те же события и ответы на приглашения, без HTTP-обёртки
const plain = { json: (obj) => obj }

export function externalEvents(env, m, fromIso, toIso) {
  const url = new URL('https://x/cal/events')
  url.searchParams.set('from', fromIso)
  url.searchParams.set('to', toIso)
  return listEvents(env, m, url, plain)
}

export function externalRespond(env, m, body) {
  return respond(env, m, body, plain)
}

async function listEvents(env, m, url, d) {
  const from = Date.parse(url.searchParams.get('from') || '')
  const to = Date.parse(url.searchParams.get('to') || '')
  if (!from || !to || to <= from || to - from > MAX_RANGE_DAYS * 86400000) return d.json({ error: 'bad_range' }, 400)
  const acc = await loadAcc(env, m)
  const events = []
  const errors = []
  let accChanged = false
  const run = async (prov, fn) => {
    try {
      const list = await fn()
      await markExternalChanges(env, m, prov, list)
      events.push(...list)
      if (acc[prov].error) {
        delete acc[prov].error
        accChanged = true
      }
    } catch (e) {
      errors.push({ provider: prov, message: e.message || String(e) })
      if (e.auth && acc[prov].error !== e.message) {
        acc[prov].error = e.message
        accChanged = true
      }
    }
  }
  await Promise.all([
    acc.google && run('google', () => googleEvents(env, m, acc.google, new Date(from).toISOString(), new Date(to).toISOString())),
    acc.yandex && run('yandex', () => yandexEvents(env, acc.yandex, from, to)),
  ])
  if (accChanged) await saveAcc(env, m, acc)
  return d.json({ events, errors })
}

/**
 * Встречи, отправленные из «Задач» и изменённые во внешнем календаре:
 * время или название отличаются от отправленных — помечаем extChanged,
 * приложение перенесёт изменения в задачу.
 */
async function markExternalChanges(env, m, prov, list) {
  if (!list.some((e) => e.cardId)) return
  const map = await loadMap(env, m, prov)
  for (const e of list) {
    const x = e.cardId && map[e.cardId]
    if (!x) continue
    const same = x.s === e.start && x.e === e.end && !!x.ad === e.allDay && x.t === e.title
    if (!same) e.extChanged = true
  }
}

async function respond(env, m, body, d) {
  const status = body.status
  if (!['accepted', 'declined', 'tentative'].includes(status)) return d.json({ error: 'bad_status' }, 400)
  const acc = await loadAcc(env, m)
  try {
    if (body.provider === 'google' && acc.google) {
      const event = await googleRespond(env, m, acc.google, String(body.calendarId || ''), String(body.eventId || ''), status)
      return d.json({ ok: true, event })
    }
    if (body.provider === 'yandex' && acc.yandex) {
      const href = String(body.href || '')
      if (!(acc.yandex.cals || []).some((c) => href.startsWith(c.href))) return d.json({ error: 'bad_href' }, 400)
      await yandexRespond(env, acc.yandex, href, status)
      return d.json({ ok: true })
    }
  } catch (e) {
    return d.json({ error: 'respond_failed', message: e.message }, 502)
  }
  return d.json({ error: 'not_connected', message: 'Календарь не подключён' }, 400)
}

// ---------- Из «Задач» во внешний календарь (cron) ----------

function pad(n) {
  return String(n).padStart(2, '0')
}

function shiftDate(key, days) {
  const [y, mo, d] = key.split('-').map(Number)
  const t = new Date(Date.UTC(y, mo - 1, d + days))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

function todayKey(env) {
  const t = new Date(Date.now() + Number(env.TZ_OFFSET_MIN || 180) * 60000)
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Подходит ли задача для отправки в календарь участника */
function wanted(c, m, mode, from, to) {
  if (c.deleted || !c.date || !c.assigneeIds?.includes(m) || c.kind === 'block') return false
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date)) return false
  if ((c.endDate || c.date) < from || c.date > to) return false
  if (c.kind === 'meeting') return mode !== 'none'
  if (mode === 'timed') return !!c.start
  return mode === 'all'
}

/** Задача → событие (одинаково для Google и Яндекса) */
function eventOf(env, c, data) {
  const off = Number(env.TZ_OFFSET_MIN || 180)
  const names = (c.assigneeIds || []).map((id) => (data.members || []).find((x) => x.id === id)?.name).filter(Boolean)
  const desc = [stripHtml(c.description).slice(0, 3000), names.length ? `Участники: ${names.join(', ')}` : '', `Открыть в «Задачах»: ${env.APP_URL}#card=${encodeURIComponent(c.id)}`]
    .filter(Boolean)
    .join('\n\n')
  const title = `${c.done ? '✓ ' : ''}${(c.title || '').trim() || (c.kind === 'meeting' ? 'Встреча' : 'Задача')}`
  let start, end
  const allDay = !c.start
  if (allDay) {
    start = c.date
    end = shiftDate(c.endDate && c.endDate > c.date ? c.endDate : c.date, 1)
  } else {
    const [y, mo, d] = c.date.split('-').map(Number)
    const [h, mi] = c.start.split(':').map(Number)
    const ms = Date.UTC(y, mo - 1, d, h, mi) - off * 60000
    start = new Date(ms).toISOString()
    end = new Date(ms + Math.max(5, c.durationMin || 60) * 60000).toISOString()
  }
  return {
    cardId: c.id,
    title,
    description: desc,
    location: c.meetingUrl || '',
    url: c.meetingUrl && /^https?:\/\//.test(c.meetingUrl) ? c.meetingUrl : '',
    allDay,
    start,
    end,
    transparent: c.kind !== 'meeting' && allDay,
  }
}

function sigOf(ev, extra = '') {
  return hashStr(JSON.stringify([ev.title, ev.description, ev.location, ev.allDay, ev.start, ev.end, ev.transparent, extra]))
}

async function providerClient(env, m, prov, a) {
  if (prov === 'google') {
    const tz = env.TZ_NAME || 'Europe/Moscow'
    return {
      extra: '',
      async upsert(ev) {
        const id = `tt${await sha256hex(ev.cardId)}`.slice(0, 40)
        const time = (v) => (ev.allDay ? { date: v } : { dateTime: v, timeZone: tz })
        const body = JSON.stringify({
          summary: ev.title,
          description: ev.description,
          location: ev.location || undefined,
          start: time(ev.start),
          end: time(ev.end),
          status: 'confirmed',
          transparency: ev.transparent ? 'transparent' : 'opaque',
          extendedProperties: { private: { ttCardId: ev.cardId } },
          ...(/^https?:\/\//.test(env.APP_URL || '') ? { source: { title: 'Задачи', url: `${env.APP_URL}#card=${encodeURIComponent(ev.cardId)}` } } : {}),
        })
        let res = await gapi(env, m, a, `/calendars/primary/events/${id}`, { method: 'PUT', body })
        if (res.status === 404) res = await gapi(env, m, a, '/calendars/primary/events', { method: 'POST', body: JSON.stringify({ ...JSON.parse(body), id }) })
        await gjson(res)
        return id
      },
      async remove(ref) {
        const res = await gapi(env, m, a, `/calendars/primary/events/${encodeURIComponent(ref)}`, { method: 'DELETE' })
        if (!res.ok && res.status !== 404 && res.status !== 410) throw new CalError(`Google: ${res.status}`)
      },
    }
  }
  const auth = yaAuth(a.login, await unseal(env, a.pw))
  const target = a.target || a.cals?.[0]?.href
  return {
    extra: target,
    async upsert(ev, old) {
      const name = `tt-${(await sha256hex(ev.cardId)).slice(0, 32)}`
      const href = `${target.replace(/\/?$/, '/')}${name}.ics`
      const res = await dav(auth, 'PUT', href, buildICS({ ...ev, uid: `${name}@task-tracker` }), { 'Content-Type': 'text/calendar; charset=utf-8' })
      if (!res.ok) throw new CalError(`Яндекс: ${res.status}`)
      if (old && old !== href) await this.remove(old).catch(() => {})
      return href
    },
    async remove(ref) {
      const res = await dav(auth, 'DELETE', ref)
      if (!res.ok && res.status !== 404 && res.status !== 410) throw new CalError(`Яндекс: ${res.status}`)
    },
  }
}

/**
 * Отправка задач во внешние календари. data — свежий board.json, если cron его
 * уже прочитал (иначе читаем сами, когда есть незаконченная работа или давно не
 * проверяли). fetchBoard() — чтение board.json.
 */
export async function syncCalendars(env, data, fetchBoard) {
  const members = JSON.parse((await env.AUTH_KV.get('cal:members')) || '[]')
  if (!members.length) return
  const st = JSON.parse((await env.AUTH_KV.get('cal:state')) || '{}')
  const now = Date.now()
  if (!data) {
    if (!st.pending && now - (st.lastFull || 0) < FULL_SYNC_MS) return
    data = await fetchBoard()
    if (!data) return
  }
  const from = shiftDate(todayKey(env), -SYNC_PAST_DAYS)
  const to = shiftDate(todayKey(env), SYNC_AHEAD_DAYS)
  const cards = data.cards || {}
  let ops = 0
  let pending = false

  for (const m of members) {
    const acc = await loadAcc(env, m)
    let accChanged = false
    for (const prov of ['google', 'yandex']) {
      const a = acc[prov]
      if (!a) continue
      const mode = a.push || DEFAULT_PUSH
      const map = await loadMap(env, m, prov)
      let changed = false
      let client = null
      try {
        const want = new Map()
        if (mode !== 'none') for (const c of Object.values(cards)) if (wanted(c, m, mode, from, to)) want.set(c.id, c)
        // Удалённые / снятые / не подходящие больше
        for (const [cardId, x] of Object.entries(map)) {
          if (want.has(cardId)) continue
          const c = cards[cardId]
          const stillMine = c && !c.deleted && c.date && c.assigneeIds?.includes(m) && mode !== 'none'
          if (stillMine && (c.endDate || c.date) < from) {
            delete map[cardId] // ушла в прошлое — событие оставляем как есть
            changed = true
            continue
          }
          if (ops >= MAX_OPS_PER_RUN) {
            pending = true
            break
          }
          client ??= await providerClient(env, m, prov, a)
          ops++
          await client.remove(x.r)
          delete map[cardId]
          changed = true
        }
        for (const c of want.values()) {
          const ev = eventOf(env, c, data)
          client ??= await providerClient(env, m, prov, a)
          const h = sigOf(ev, client.extra)
          const x = map[c.id]
          if (x && x.h === h) continue
          if (ops >= MAX_OPS_PER_RUN) {
            pending = true
            break
          }
          ops++
          const r = await client.upsert(ev, x?.r)
          map[c.id] = { r, h, s: ev.start, e: ev.end, ad: ev.allDay ? 1 : 0, t: ev.title }
          changed = true
        }
        if (a.error) {
          delete a.error
          accChanged = true
        }
      } catch (e) {
        if (e.auth && a.error !== e.message) {
          a.error = e.message
          accChanged = true
        }
      }
      if (changed) await saveMap(env, m, prov, map)
    }
    if (accChanged) await env.AUTH_KV.put(`cal:acc:${m}`, JSON.stringify(acc))
  }
  const next = { lastFull: now, pending }
  if (next.pending !== !!st.pending || now - (st.lastFull || 0) >= FULL_SYNC_MS || st.pending) await env.AUTH_KV.put('cal:state', JSON.stringify(next))
}

// ---------- Мелочи ----------

function hashStr(s) {
  // FNV-1a, 2×32 бита — короткий отпечаток для сравнения
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0
  }
  return h1.toString(36) + h2.toString(36)
}

async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function b64std(bytes) {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function b64(bytes) {
  return b64std(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function unb64(s) {
  const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

