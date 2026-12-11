// Web Push для «Задач»: подписки устройств, рассылка уведомлений о событиях
// задач (из board.json → notifications) и напоминаний о встречах.
//
//   GET  /push/key          — публичный VAPID-ключ (создаётся при первом запросе)
//   POST /push/subscribe    — подписка устройства (с сессией входа по почте)
//   POST /push/unsubscribe  — отписка
//   scheduled (каждую минуту) — читает board.json и рассылает новое
//
// Шифрование — RFC 8291 (aes128gcm), подпись — VAPID (RFC 8292, ES256).

const MAX_SUBS = 10
const REMIND_BEFORE_MIN = 10
const enc = new TextEncoder()

// ---------- Ключи VAPID ----------

// Ключи VAPID не меняются — читаем из KV и импортируем один раз на жизнь воркера
let vapidCached = null

async function vapid(env) {
  vapidCached ??= await loadVapid(env)
  return vapidCached
}

async function loadVapid(env) {
  const raw = await env.AUTH_KV.get('cfg:vapid')
  if (raw) {
    const v = JSON.parse(raw)
    const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
    return { key, pub: v.pub }
  }
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  const pub = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  await env.AUTH_KV.put('cfg:vapid', JSON.stringify({ jwk, pub }))
  return { key: pair.privateKey, pub }
}

/** Подпись для сервиса доставки (один на origin) действует 12 часов — не подписываем каждый push заново */
const vapidTokens = new Map()

async function vapidAuth(env, endpoint) {
  const aud = new URL(endpoint).origin
  const hit = vapidTokens.get(aud)
  if (hit && hit.until > Date.now()) return hit.value
  const value = await signVapid(env, aud)
  vapidTokens.set(aud, { value, until: Date.now() + 6 * 3600 * 1000 })
  return value
}

async function signVapid(env, aud) {
  const { key, pub } = await vapid(env)
  const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = b64url(
    enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.APP_URL || 'mailto:noreply@example.com' })),
  )
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`))
  return `vapid t=${header}.${claims}.${b64url(new Uint8Array(sig))}, k=${pub}`
}

// ---------- Шифрование (RFC 8291) ----------

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8))
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) {
    out.set(p, i)
    i += p.length
  }
  return out
}

export async function encryptPayload(sub, payload) {
  const uaPublic = unb64url(sub.keys.p256dh)
  const authSecret = unb64url(sub.keys.auth)
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey))
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256))

  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12)

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const plain = concat(enc.encode(payload), new Uint8Array([2])) // 2 — последняя запись
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain))

  const rs = new Uint8Array([0, 0, 16, 0]) // 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher)
}

/** Отправить push одному устройству. Возвращает false, если подписка больше не действует. */
async function sendPush(env, sub, message) {
  const body = await encryptPayload(sub, JSON.stringify(message))
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuth(env, sub.endpoint),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'high',
      ...(message.tag ? { Topic: message.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) } : {}),
    },
    body,
  })
  if (!res.ok) {
    // Видно в `wrangler tail`: например, 403 BadJwtToken от Apple
    let detail = ''
    try {
      detail = (await res.text()).slice(0, 300)
    } catch {}
    console.log('push failed', new URL(sub.endpoint).host, res.status, detail)
  }
  return !(res.status === 404 || res.status === 410)
}

/** cache — подписки участников в пределах одного запуска cron (несколько уведомлений одному участнику — одно чтение KV) */
async function pushToMember(env, memberId, message, cache) {
  let subs = cache.get(memberId)
  if (!subs) {
    subs = JSON.parse((await env.AUTH_KV.get(`subs:${memberId}`)) || '[]')
    cache.set(memberId, subs)
  }
  if (!subs.length) return
  // Устройства участника — одновременно, а не по очереди
  const results = await Promise.all(subs.map((s) => sendPush(env, s, message).catch(() => true))) // временная ошибка — подписку не трогаем
  const alive = subs.filter((_, i) => results[i])
  if (alive.length !== subs.length) {
    cache.set(memberId, alive)
    await env.AUTH_KV.put(`subs:${memberId}`, JSON.stringify(alive))
  }
}

// ---------- HTTP ----------

export async function pushKey(env) {
  const { pub } = await vapid(env)
  return { key: pub }
}

export async function subscribe(env, memberId, body) {
  if (!body || typeof body.endpoint !== 'string' || !/^https:\/\//.test(body.endpoint) || !body.keys?.p256dh || !body.keys?.auth) return false
  const key = `subs:${memberId}`
  const subs = JSON.parse((await env.AUTH_KV.get(key)) || '[]').filter((s) => s.endpoint !== body.endpoint)
  subs.push({ endpoint: body.endpoint, keys: { p256dh: body.keys.p256dh, auth: body.keys.auth }, at: Date.now() })
  await env.AUTH_KV.put(key, JSON.stringify(subs.slice(-MAX_SUBS)))
  return true
}

export async function unsubscribe(env, memberId, body) {
  const key = `subs:${memberId}`
  const raw = await env.AUTH_KV.get(key)
  if (!raw) return
  const subs = JSON.parse(raw).filter((s) => s.endpoint !== body?.endpoint)
  await env.AUTH_KV.put(key, JSON.stringify(subs))
}

// ---------- Рассылка (cron) ----------

const VERB = {
  assigned: ['назначил(а) вас ответственным', 'пригласил(а) вас на встречу'],
  stage: ['сменил(а) этап'],
  done: ['изменил(а) отметку «выполнено»'],
  comment: ['написал(а) комментарий'],
  mention: ['упомянул(а) вас в комментарии'],
  reply: ['ответил(а) на ваш комментарий'],
  description: ['изменил(а) описание'],
  title: ['переименовал(а) задачу'],
  date: ['изменил(а) срок', 'перенёс(ла) встречу'],
}

function messageOf(n, data) {
  const card = data.cards?.[n.cardId]
  const meeting = card?.kind === 'meeting'
  const actor = (data.members || []).find((m) => m.id === n.actorId)
  const verbs = VERB[n.kind] || ['изменил(а) задачу']
  const what = (meeting && verbs[1]) || verbs[0]
  const who = n.via ? 'Claude' : actor?.name
  const line = who ? `${who} ${what}` : what
  return {
    title: (card?.title || n.cardTitle || 'Задача').trim(),
    body: n.text ? `${line}: ${n.text}` : line,
    cardId: n.cardId,
    tag: `tt-n-${n.id}`,
  }
}

const sigOf = (n) => `${n.recipientIds.join(',')}|${n.text || ''}|${n.cardTitle || ''}`

/** Время начала встречи (мс), дата и время — по часовому поясу приложения */
function startMs(env, date, time) {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const offset = Number(env.TZ_OFFSET_MIN || 180)
  return Date.UTC(y, mo - 1, d, h, mi) - offset * 60000
}

/** Встречи и задачи со временем на ближайшие сутки — для напоминаний */
function upcoming(env, data, now) {
  const out = []
  for (const c of Object.values(data.cards || {})) {
    if (c.deleted || c.done || c.kind === 'block' || !c.date || !c.start || !c.assigneeIds?.length) continue
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date) || !/^\d{1,2}:\d{2}$/.test(c.start)) continue
    const at = startMs(env, c.date, c.start)
    if (at < now - 60000 || at > now + 26 * 3600 * 1000) continue
    out.push({ id: c.id, title: (c.title || '').trim(), at, start: c.start, meeting: c.kind === 'meeting', to: c.assigneeIds })
  }
  return out
}

/** Возвращает свежий board.json, если он изменился с прошлого запуска (иначе null) */
export async function runScheduled(env) {
  let fresh = null
  const state = JSON.parse((await env.AUTH_KV.get('push:state')) || 'null') || { etag: '', sent: null, upcoming: [], reminded: {} }
  let changed = false
  const now = Date.now()
  const subsCache = new Map()

  const res = await fetch(
    `https://api.github.com/repos/${env.DATA_OWNER}/${env.DATA_REPO}/contents/board.json?ref=${encodeURIComponent(env.DATA_BRANCH)}`,
    {
      headers: {
        Authorization: `Bearer ${env.DATA_TOKEN}`,
        Accept: 'application/vnd.github.raw+json',
        'User-Agent': 'task-tracker-auth',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(state.etag ? { 'If-None-Match': state.etag } : {}),
      },
    },
  )
  if (res.ok) {
    const data = await res.json()
    fresh = data
    state.etag = res.headers.get('ETag') || ''
    changed = true
    const list = Object.values(data.notifications || {})
    const first = !state.sent // первый запуск — старое не рассылаем
    const sent = {}
    for (const n of list) {
      const sig = sigOf(n)
      sent[n.id] = sig
      if (first || state.sent[n.id] === sig) continue
      if (now - Date.parse(n.createdAt) > 24 * 3600 * 1000) continue
      const msg = messageOf(n, data)
      for (const to of n.recipientIds) {
        if (to === n.actorId || n.readBy?.includes(to)) continue
        await pushToMember(env, to, msg, subsCache)
      }
    }
    state.sent = sent
    state.upcoming = upcoming(env, data, now)
  } else if (res.status !== 304) {
    throw new Error(`board.json: GitHub ${res.status}`)
  }

  // Напоминания о встречах и задачах со временем — за 10 минут до начала
  for (const u of state.upcoming || []) {
    const key = `${u.id}@${u.at}`
    if (state.reminded[key] || now < u.at - REMIND_BEFORE_MIN * 60000 || now > u.at) continue
    state.reminded[key] = u.at
    changed = true
    const mins = Math.max(1, Math.round((u.at - now) / 60000))
    const msg = {
      title: u.title || (u.meeting ? 'Встреча' : 'Задача'),
      body: `${u.meeting ? 'Встреча' : 'Задача'} начнётся через ${mins} мин, в ${u.start}`,
      cardId: u.id,
      tag: `tt-r-${u.id}`,
    }
    for (const to of u.to) await pushToMember(env, to, msg, subsCache)
  }
  for (const [k, at] of Object.entries(state.reminded)) {
    if (at < now - 3600 * 1000) {
      delete state.reminded[k]
      changed = true
    }
  }

  if (changed) await env.AUTH_KV.put('push:state', JSON.stringify(state))
  return fresh
}

/** Прочитать board.json целиком (без кэша) */
export async function fetchBoard(env) {
  const res = await fetch(
    `https://api.github.com/repos/${env.DATA_OWNER}/${env.DATA_REPO}/contents/board.json?ref=${encodeURIComponent(env.DATA_BRANCH)}`,
    {
      headers: {
        Authorization: `Bearer ${env.DATA_TOKEN}`,
        Accept: 'application/vnd.github.raw+json',
        'User-Agent': 'task-tracker-auth',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    },
  )
  return res.ok ? res.json() : null
}

// ---------- base64url ----------

function b64url(bytes) {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function unb64url(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}
