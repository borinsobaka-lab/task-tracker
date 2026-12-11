// Вход по почте для «Задач» — Cloudflare Worker.
//
// 1. POST /auth/request {email} — если адрес есть у участника в настройках
//    приложения (board.json → members[].email), шлёт письмо через Resend:
//    кнопка-ссылка для входа и 6-значный код (код — для приложения на Android,
//    где ссылка откроется в браузере, а не в приложении).
// 2. POST /auth/verify {link} или {reqId, code} — выдаёт сессию (подписанный
//    токен на 90 дней).
// 4. /push/* и cron каждую минуту — push-уведомления (см. push.js).
//    В 9:00 — утренняя сводка участникам: push и письмо (см. digest.js).
// 5. /cal/* — Google Календарь и Яндекс Календарь (см. calendar.js).
// 6. /mcp — MCP-сервер для ИИ-ассистента (Claude), вход — OAuth (/oauth/*,
//    /.well-known/*) с подтверждением кодом из письма. См. mcp/.
// 7. GET /timeline — задачи для виджета, только с досок участника (см. timelineRoute).
// 3. /gh/* — прокси к GitHub API: ключ к репозиторию данных живёт только здесь
//    (секрет DATA_TOKEN), браузер его не видит. Пускаем только с действующей
//    сессией и только пока адрес участника есть в настройках: убрали почту или
//    участника — доступ пропадает в течение минуты. Участник, кроме владельца
//    (OWNER_MEMBER_IDS), получает и меняет только свои доски (dataProxy.ts).
//
// Секреты: RESEND_API_KEY, DATA_TOKEN; для Google Календаря — GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET. Переменные: см. wrangler.toml.
// Хранилище KV (AUTH_KV): одноразовые коды входа и ключ подписи сессий.

import { fetchBoard, pushKey, runScheduled, subscribe, unsubscribe } from './push.js'
import { runDigest } from './digest.js'
import { runFocusPush } from './focusPush.js'
import { calendarRoutes, externalEvents, externalRespond, syncCalendars } from './calendar.js'
import { handleMcp } from './mcp/server.ts'
import { authenticate, corsHeaders as oauthCors, metadata, oauthRoutes } from './mcp/oauth.ts'
import { buildTimeline } from '../../src/timelineData.ts'
import { memberDataRequest } from './dataProxy.ts'

const CODE_TTL = 15 * 60 // сек — сколько живут ссылка и код из письма
const SESSION_DAYS = 90
const MAX_CODE_ATTEMPTS = 5
const MAX_REQUESTS_PER_EMAIL = 5 // писем на один адрес за CODE_TTL
const MEMBERS_TTL_MS = 60 * 1000

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    // MCP и OAuth: открыты для любых клиентов (CORS *), защищены токеном
    if (url.pathname === '/mcp' || url.pathname.startsWith('/oauth/') || url.pathname.startsWith('/.well-known/')) {
      try {
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: oauthCors })
        const meta = metadata(url.origin, url.pathname)
        if (meta) return meta
        if (url.pathname.startsWith('/oauth/')) return await oauthRoutes(request, env, url, oauthDeps)
        if (url.pathname === '/mcp') return withHeaders(await handleMcp(request, env, mcpDeps), oauthCors)
        return withHeaders(json({ error: 'not_found' }, 404), oauthCors)
      } catch (e) {
        return withHeaders(json({ error: 'server_error', message: String(e && e.message ? e.message : e) }, 500), oauthCors)
      }
    }
    const cors = corsHeaders(request, env)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    try {
      let res
      if (url.pathname === '/auth/request' && request.method === 'POST') res = await requestLogin(request, env)
      else if (url.pathname === '/auth/verify' && request.method === 'POST') res = await verifyLogin(request, env)
      else if (url.pathname === '/auth/me' && request.method === 'GET') res = await me(request, env)
      else if (url.pathname.startsWith('/gh/')) res = await proxy(request, env, url)
      else if (url.pathname === '/timeline' && request.method === 'GET') res = await timelineRoute(request, env, url)
      else if (url.pathname === '/push/key' && request.method === 'GET') res = json(await pushKey(env))
      else if (url.pathname === '/push/subscribe' && request.method === 'POST') res = await pushSubscribe(request, env, subscribe)
      else if (url.pathname === '/push/unsubscribe' && request.method === 'POST') res = await pushSubscribe(request, env, unsubscribe)
      else if (url.pathname.startsWith('/cal/')) {
        res = await calendarRoutes(request, env, url, { authorize, json, sign: signSession, verify: verifySession })
        if (res.status === 302) return res // возврат из Google — переадресация в приложение
      } else if (url.pathname === '/' || url.pathname === '/health') res = json({ ok: true })
      else res = json({ error: 'not_found' }, 404)
      return withHeaders(res, cors)
    } catch (e) {
      return withHeaders(json({ error: 'server_error', message: String(e && e.message ? e.message : e) }, 500), cors)
    }
  },

  // Каждую минуту: push-уведомления о событиях задач и напоминания о встречах,
  // затем — отправка задач во внешние календари (Google, Яндекс)
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        let data = null
        let focusJob = null
        try {
          data = await runScheduled(env)
          // Утренняя сводка (9:00): сбой в ней не должен мешать остальному
          await runDigest(env, data, () => fetchBoard(env)).catch((e) => console.log('digest', String(e && e.message ? e.message : e)))
          // Сигнал фокус-таймера: ждёт до конца отрезка (до минуты), поэтому идёт последним
          focusJob = runFocusPush(env, data, () => fetchBoard(env)).catch((e) => console.log('focus', String(e && e.message ? e.message : e)))
        } finally {
          await syncCalendars(env, data, () => fetchBoard(env))
          await focusJob
        }
      })(),
    )
  },
}

async function pushSubscribe(request, env, fn) {
  const s = await authorize(request, env)
  if (s instanceof Response) return s
  const body = await request.json().catch(() => null)
  const ok = await fn(env, s.m, body)
  return ok === false ? json({ error: 'bad_subscription' }, 400) : json({ ok: true })
}

// ---------- Вход ----------

async function requestLogin(request, env) {
  const body = await request.json().catch(() => ({}))
  const r = await sendLoginCode(env, body.email, true)
  return r.reqId ? json({ reqId: r.reqId }) : json({ error: r.error, message: r.message }, r.status)
}

/**
 * Письмо со входом: код (и ссылка в приложение, если withLink). Для ассистента
 * (OAuth) — только код: его вводят на странице подтверждения доступа.
 * Возвращает { reqId } или { error, message, status }.
 */
async function sendLoginCode(env, rawEmail, withLink) {
  const email = normEmail(rawEmail)
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'bad_email', message: 'Введите адрес почты', status: 400 }
  const member = (await loadMembers(env, true)).get(email)
  if (!member) {
    return { error: 'not_member', message: 'Этого адреса нет в списке участников. Попросите владельца добавить его в настройках.', status: 403 }
  }

  // Не больше нескольких писем на адрес за 15 минут
  const rlKey = `rl:${email}`
  const sent = Number((await env.AUTH_KV.get(rlKey)) || 0)
  if (sent >= MAX_REQUESTS_PER_EMAIL) return { error: 'too_many', message: 'Слишком много писем подряд. Попробуйте через 15 минут.', status: 429 }
  await env.AUTH_KV.put(rlKey, String(sent + 1), { expirationTtl: CODE_TTL })

  const reqId = randomHex(16)
  const link = randomHex(24)
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000))
  const rec = { memberId: member.id, email, code, link, attempts: 0 }
  await env.AUTH_KV.put(`req:${reqId}`, JSON.stringify(rec), { expirationTtl: CODE_TTL })
  if (withLink) await env.AUTH_KV.put(`link:${link}`, reqId, { expirationTtl: CODE_TTL })

  const appUrl = env.APP_URL
  const href = withLink ? `${appUrl}${appUrl.includes('?') ? '&' : '?'}login=${link}` : ''
  const sendRes = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM || 'Задачи <onboarding@resend.dev>',
      to: [email],
      subject: withLink ? `Вход в «Задачи»: код ${code}` : `Доступ ассистента к «Задачам»: код ${code}`,
      html: withLink ? emailHtml(member.name, href, code) : assistantEmailHtml(member.name, code),
      text: withLink
        ? `Здравствуйте, ${member.name}!\n\nЧтобы войти в «Задачи», откройте ссылку:\n${href}\n\nИли введите код: ${code}\n\nСсылка и код действуют 15 минут. Если вы не запрашивали вход — просто удалите письмо.`
        : `Здравствуйте, ${member.name}!\n\nКод для подключения ИИ-ассистента к «Задачам»: ${code}\n\nАссистент получит полный доступ к вашим задачам от вашего имени. Код действует 15 минут. Если вы ничего не подключали — просто удалите письмо.`,
    }),
  })
  if (!sendRes.ok) {
    const detail = await sendRes.text().catch(() => '')
    return { error: 'mail_failed', message: `Не удалось отправить письмо (Resend ${sendRes.status}). ${detail.slice(0, 200)}`, status: 502 }
  }
  return { reqId }
}

/** Проверка кода из письма: { memberId, email, name } или { error, message } */
async function checkLoginCode(env, reqId, rawCode) {
  if (!/^[0-9a-f]{32}$/.test(reqId)) return { error: 'expired', message: 'Код устарел. Запросите новое письмо.' }
  const raw = await env.AUTH_KV.get(`req:${reqId}`)
  if (!raw) return { error: 'expired', message: 'Код устарел или уже использован. Запросите новое письмо.' }
  const rec = JSON.parse(raw)
  const code = String(rawCode || '').replace(/\D/g, '')
  if (code !== rec.code) {
    rec.attempts += 1
    if (rec.attempts >= MAX_CODE_ATTEMPTS) {
      await env.AUTH_KV.delete(`req:${reqId}`)
      await env.AUTH_KV.delete(`link:${rec.link}`)
      return { error: 'expired', message: 'Слишком много неверных попыток. Запросите новое письмо.' }
    }
    await env.AUTH_KV.put(`req:${reqId}`, JSON.stringify(rec), { expirationTtl: CODE_TTL })
    return { error: 'bad_code', message: 'Неверный код' }
  }
  await env.AUTH_KV.delete(`req:${reqId}`)
  await env.AUTH_KV.delete(`link:${rec.link}`)
  const member = (await loadMembers(env, true)).get(rec.email)
  if (!member || member.id !== rec.memberId) return { error: 'not_member', message: 'Доступ закрыт владельцем.' }
  return { memberId: member.id, email: rec.email, name: member.name }
}

async function memberActive(env, memberId, email) {
  let member = (await loadMembers(env, false)).get(email)
  if (!member || member.id !== memberId) member = (await loadMembers(env, true)).get(email)
  return !!member && member.id === memberId
}

const oauthDeps = {
  sign: (env, p) => signSession(env, p),
  verify: (env, t) => verifySession(env, t),
  sendCode: (env, email) => sendLoginCode(env, email, false),
  checkCode: (env, reqId, code) => checkLoginCode(env, reqId, code),
  memberActive,
}

const mcpDeps = {
  authenticate: (request, env) => authenticate(request, env, oauthDeps),
  external: (env, memberId) => ({
    events: (fromIso, toIso) => externalEvents(env, memberId, fromIso, toIso),
    respond: (body) => externalRespond(env, memberId, body),
  }),
}

async function verifyLogin(request, env) {
  const body = await request.json().catch(() => ({}))
  let reqId = typeof body.reqId === 'string' ? body.reqId : ''
  if (typeof body.link === 'string' && body.link) {
    reqId = (await env.AUTH_KV.get(`link:${body.link}`)) || ''
    if (!reqId) return json({ error: 'expired', message: 'Ссылка устарела или уже использована. Запросите новое письмо.' }, 401)
  }
  if (!/^[0-9a-f]{32}$/.test(reqId)) return json({ error: 'expired', message: 'Код устарел. Запросите новое письмо.' }, 401)
  const raw = await env.AUTH_KV.get(`req:${reqId}`)
  if (!raw) return json({ error: 'expired', message: 'Код устарел или уже использован. Запросите новое письмо.' }, 401)
  const rec = JSON.parse(raw)
  if (!body.link) {
    const code = String(body.code || '').replace(/\D/g, '')
    if (code !== rec.code) {
      rec.attempts += 1
      if (rec.attempts >= MAX_CODE_ATTEMPTS) {
        await env.AUTH_KV.delete(`req:${reqId}`)
        await env.AUTH_KV.delete(`link:${rec.link}`)
        return json({ error: 'expired', message: 'Слишком много неверных попыток. Запросите новое письмо.' }, 401)
      }
      await env.AUTH_KV.put(`req:${reqId}`, JSON.stringify(rec), { expirationTtl: CODE_TTL })
      return json({ error: 'bad_code', message: 'Неверный код' }, 401)
    }
  }
  // Одноразово
  await env.AUTH_KV.delete(`req:${reqId}`)
  await env.AUTH_KV.delete(`link:${rec.link}`)

  // Участника могли убрать, пока письмо шло
  const member = (await loadMembers(env, true)).get(rec.email)
  if (!member || member.id !== rec.memberId) return json({ error: 'not_member', message: 'Доступ закрыт владельцем.' }, 403)

  const now = Math.floor(Date.now() / 1000)
  const session = await signSession(env, { m: member.id, e: rec.email, iat: now, exp: now + SESSION_DAYS * 86400 })
  return json({ session, memberId: member.id, name: member.name })
}

async function me(request, env) {
  const s = await authorize(request, env)
  if (s instanceof Response) return s
  return json({ memberId: s.m, email: s.e })
}

/** Сессия из заголовка Authorization + участник по-прежнему в списке. Иначе — ответ 401/403. */
async function authorize(request, env) {
  const h = request.headers.get('Authorization') || ''
  const token = h.startsWith('Bearer ') ? h.slice(7) : ''
  const s = token ? await verifySession(env, token) : null
  // Токены ассистента (OAuth, поле t) — только для /mcp, не для приложения
  if (!s || s.t) return json({ error: 'unauthorized', message: 'Войдите заново' }, 401)
  let member = (await loadMembers(env, false)).get(s.e)
  if (!member || member.id !== s.m) member = (await loadMembers(env, true)).get(s.e) // свежий список
  if (!member || member.id !== s.m) return json({ error: 'unauthorized', message: 'Доступ закрыт владельцем' }, 401)
  return s
}

// ---------- Прокси к GitHub ----------

async function proxy(request, env, url) {
  const s = await authorize(request, env)
  if (s instanceof Response) return s
  const path = url.pathname.slice(3) // '/gh/repos/…' → '/repos/…'
  const dataRepo = `/repos/${env.DATA_OWNER}/${env.DATA_REPO}`
  const allowed = path === dataRepo || path.startsWith(dataRepo + '/')
  if (!allowed) return json({ error: 'forbidden', message: 'Недоступный путь' }, 403)
  // Не владелец — только свои доски: board.json урезан, сохранение сливается
  // с тем, чего он не видит, вложения чужих досок закрыты (dataProxy.ts)
  if (!isOwnerMember(env, s.m)) {
    const own = await memberDataRequest(request, env, path.slice(dataRepo.length) + url.search, s.m)
    if (own) return own
  }

  const headers = new Headers({
    Authorization: `Bearer ${env.DATA_TOKEN}`,
    'User-Agent': 'task-tracker-auth',
    'X-GitHub-Api-Version': '2022-11-28',
    Accept: request.headers.get('Accept') || 'application/vnd.github+json',
  })
  for (const k of ['Content-Type', 'If-None-Match']) {
    const v = request.headers.get(k)
    if (v) headers.set(k, v)
  }
  const init = { method: request.method, headers }
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = await request.arrayBuffer()
  const res = await fetch(`https://api.github.com${path}${url.search}`, init)
  const out = new Headers()
  for (const k of ['Content-Type', 'ETag']) {
    const v = res.headers.get(k)
    if (v) out.set(k, v)
  }
  // Доска в «сыром» виде приходит с типом application/vnd.github.raw+json, который
  // Cloudflare не сжимает; с обычным application/json ответ уходит в браузер сжатым
  if (path.endsWith('.json') && (out.get('Content-Type') || '').startsWith('application/vnd.github.raw+json')) {
    out.set('Content-Type', 'application/json; charset=utf-8')
  }
  out.set('Cache-Control', 'no-store')
  return new Response(res.status === 304 ? null : res.body, { status: res.status, headers: out })
}

/** Владелец (OWNER_MEMBER_IDS в wrangler.toml) видит и меняет все данные, как раньше */
function isOwnerMember(env, memberId) {
  return (env.OWNER_MEMBER_IDS || '').split(',').map((x) => x.trim()).filter(Boolean).includes(memberId)
}

// ---------- Таймлайн для виджета и страницы #timeline ----------

// Ключи владельца к GitHub, уже проверенные на доступ к данным: sha256 → до какого времени
const ownerTokens = new Map()
const OWNER_TOKEN_TTL_MS = 10 * 60 * 1000

async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Ключ GitHub открывает репозиторий данных — это владелец (вход без почты) */
async function isOwnerToken(env, token) {
  const key = await sha256hex(token)
  if ((ownerTokens.get(key) ?? 0) > Date.now()) return true
  const res = await fetch(`https://api.github.com/repos/${env.DATA_OWNER}/${env.DATA_REPO}`, {
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'task-tracker-auth', 'X-GitHub-Api-Version': '2022-11-28' },
  })
  if (!res.ok) return false
  ownerTokens.set(key, Date.now() + OWNER_TOKEN_TTL_MS)
  return true
}

/**
 * GET /timeline — запланированные задачи для виджета: по сессии участника и только
 * с досок, которые он видит (вместо публичного timeline.json, где были все доски).
 * Ключ владельца к GitHub тоже подходит — он и так видит всё (?me= — кто он).
 */
async function timelineRoute(request, env, url) {
  const h = request.headers.get('Authorization') || ''
  const token = h.startsWith('Bearer ') ? h.slice(7) : ''
  if (!token) return json({ error: 'unauthorized', message: 'Войдите в приложение' }, 401)
  let opts
  if (token.includes('.') && (await verifySession(env, token))) {
    const s = await authorize(request, env)
    if (s instanceof Response) return s
    opts = { viewerId: s.m }
  } else if (await isOwnerToken(env, token)) {
    opts = { viewerId: url.searchParams.get('me') || null, allBoards: true }
  } else {
    return json({ error: 'unauthorized', message: 'Войдите заново' }, 401)
  }
  const data = await fetchBoard(env)
  if (!data) return json({ error: 'unavailable', message: 'Не удалось прочитать задачи' }, 502)
  return json({ generatedAt: new Date().toISOString(), ...buildTimeline(data, opts) })
}

// ---------- Участники (из board.json) ----------

let membersCache = { at: 0, etag: '', map: new Map() }

/** email → участник (только активные с указанной почтой). fresh — не брать из кэша. */
async function loadMembers(env, fresh) {
  if (!fresh && Date.now() - membersCache.at < MEMBERS_TTL_MS) return membersCache.map
  const res = await fetch(
    `https://api.github.com/repos/${env.DATA_OWNER}/${env.DATA_REPO}/contents/board.json?ref=${encodeURIComponent(env.DATA_BRANCH)}`,
    {
      headers: {
        Authorization: `Bearer ${env.DATA_TOKEN}`,
        Accept: 'application/vnd.github.raw+json',
        'User-Agent': 'task-tracker-auth',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(membersCache.etag ? { 'If-None-Match': membersCache.etag } : {}),
      },
    },
  )
  if (res.status === 304) {
    membersCache.at = Date.now()
    return membersCache.map
  }
  if (!res.ok) throw new Error(`Не удалось прочитать участников (GitHub ${res.status})`)
  const data = await res.json()
  const map = new Map()
  for (const m of data.members || []) {
    const email = normEmail(m.email)
    if (!m.archived && email) map.set(email, { id: m.id, name: m.name || '' })
  }
  membersCache = { at: Date.now(), etag: res.headers.get('ETag') || '', map }
  return map
}

// ---------- Сессии: base64url(JSON).подпись HMAC-SHA256 ----------

// Ключ подписи не меняется — держим его в памяти воркера. Иначе каждый запрос
// приложения (а опрос доски идёт каждые 25 секунд с каждого устройства) начинался
// бы с чтения KV и импорта ключа.
// (Храним готовый ключ, а не Promise: делить незавершённые операции между
// запросами в Workers нельзя.)
let sessionKeyCached = null

async function sessionKey(env) {
  if (sessionKeyCached) return sessionKeyCached
  let secret = await env.AUTH_KV.get('cfg:session-secret')
  if (!secret) {
    secret = randomHex(32)
    await env.AUTH_KV.put('cfg:session-secret', secret)
  }
  sessionKeyCached = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
  return sessionKeyCached
}

async function signSession(env, payload) {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)))
  const sig = await crypto.subtle.sign('HMAC', await sessionKey(env), new TextEncoder().encode(body))
  return `${body}.${b64url(new Uint8Array(sig))}`
}

async function verifySession(env, token) {
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  let ok = false
  try {
    ok = await crypto.subtle.verify('HMAC', await sessionKey(env), unb64url(sig), new TextEncoder().encode(body))
  } catch {
    return null
  }
  if (!ok) return null
  try {
    const p = JSON.parse(new TextDecoder().decode(unb64url(body)))
    if (!p.exp || p.exp < Date.now() / 1000) return null
    return p
  } catch {
    return null
  }
}

// ---------- Мелочи ----------

function normEmail(v) {
  return typeof v === 'string' ? v.trim().toLowerCase() : ''
}

function randomHex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function b64url(bytes) {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function unb64url(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || ''
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)
  const ok = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed[0] || '',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, If-None-Match, X-GitHub-Api-Version',
    'Access-Control-Expose-Headers': 'ETag',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function withHeaders(res, extra) {
  const h = new Headers(res.headers)
  for (const [k, v] of Object.entries(extra)) h.set(k, v)
  return new Response(res.body, { status: res.status, headers: h })
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
}

function assistantEmailHtml(name, code) {
  return `<!doctype html><html><body style="margin:0;background:#f1f2f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#172b4d">
<div style="max-width:440px;margin:32px auto;background:#fff;border-radius:12px;padding:28px">
<h1 style="font-size:20px;margin:0 0 12px">Доступ ассистента к «Задачам»</h1>
<p style="margin:0 0 20px;line-height:1.5">Здравствуйте, ${esc(name)}! Введите этот код на странице подключения ИИ-ассистента:</p>
<p style="margin:0 0 24px;font-size:28px;letter-spacing:6px;font-weight:700">${esc(code)}</p>
<p style="margin:0;color:#626f86;font-size:13px">Ассистент получит полный доступ к вашим задачам от вашего имени. Код действует 15 минут. Если вы ничего не подключали — просто удалите письмо.</p>
</div></body></html>`
}

function emailHtml(name, href, code) {
  return `<!doctype html><html><body style="margin:0;background:#f1f2f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#172b4d">
<div style="max-width:440px;margin:32px auto;background:#fff;border-radius:12px;padding:28px">
<h1 style="font-size:20px;margin:0 0 12px">Вход в «Задачи»</h1>
<p style="margin:0 0 20px;line-height:1.5">Здравствуйте, ${esc(name)}! Нажмите кнопку, чтобы войти:</p>
<p style="margin:0 0 24px"><a href="${esc(href)}" style="display:inline-block;background:#0c66e4;color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:600">Войти</a></p>
<p style="margin:0 0 6px;color:#44546f">Или введите код в приложении:</p>
<p style="margin:0 0 24px;font-size:28px;letter-spacing:6px;font-weight:700">${esc(code)}</p>
<p style="margin:0;color:#626f86;font-size:13px">Ссылка и код действуют 15 минут. Если вы не запрашивали вход — просто удалите письмо.</p>
</div></body></html>`
}
