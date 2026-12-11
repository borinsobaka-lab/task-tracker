// Данные для участника (не владельца) через прокси /gh: board.json — только его
// доски (src/accessFilter.ts), сохранение — слиянием с тем, чего он не видит;
// вложения закрытых для него задач и заметок недоступны; прочие пути — запрещены.
//
// Ревизия, которую видит приложение участника (sha его копии), — это git-sha блоба
// его копии: приложение считает её само по полученным байтам и присылает при
// сохранении. Воркер сверяет её с копией текущего board.json; не совпала —
// 409, и приложение, как при обычном конфликте, перечитает данные и сольёт правки.

import type { BoardData, ID } from '../../src/types'
import { attachmentVisible, mergeFromMember, viewForMember } from '../../src/accessFilter'

interface Env {
  DATA_OWNER: string
  DATA_REPO: string
  DATA_BRANCH: string
  DATA_TOKEN: string
}

interface Real {
  etag: string
  sha: string
  data: BoardData
}

let real: Real | null = null
const views = new Map<string, { text: string; sha: string }>()

const enc = new TextEncoder()

async function gitBlobSha(bytes: Uint8Array): Promise<string> {
  const head = enc.encode(`blob ${bytes.length}\0`)
  const buf = new Uint8Array(head.length + bytes.length)
  buf.set(head)
  buf.set(bytes, head.length)
  const d = await crypto.subtle.digest('SHA-1', buf)
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function b64encode(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function b64decodeUtf8(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ''))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

const gh = (env: Env) => ({
  Authorization: `Bearer ${env.DATA_TOKEN}`,
  'User-Agent': 'task-tracker-auth',
  'X-GitHub-Api-Version': '2022-11-28',
})

const boardUrl = (env: Env) => `https://api.github.com/repos/${env.DATA_OWNER}/${env.DATA_REPO}/contents/board.json`

/** Текущий board.json (условный запрос: не изменился — из памяти) */
async function loadReal(env: Env): Promise<Real | null> {
  const headers: Record<string, string> = { ...gh(env), Accept: 'application/vnd.github.raw+json' }
  if (real) headers['If-None-Match'] = real.etag
  const res = await fetch(`${boardUrl(env)}?ref=${encodeURIComponent(env.DATA_BRANCH)}`, { headers })
  if (res.status === 304 && real) return real
  if (!res.ok) return null
  const bytes = new Uint8Array(await res.arrayBuffer())
  const sha = await gitBlobSha(bytes)
  real = { etag: res.headers.get('ETag') ?? `"${sha}"`, sha, data: JSON.parse(new TextDecoder().decode(bytes)) }
  return real
}

/** Копия участника и её sha (в памяти — пока не изменился board.json) */
async function viewOf(r: Real, me: ID): Promise<{ text: string; sha: string }> {
  const key = `${r.sha}:${me}`
  const hit = views.get(key)
  if (hit) return hit
  const text = JSON.stringify(viewForMember(r.data, me))
  const v = { text, sha: await gitBlobSha(enc.encode(text)) }
  if (views.size > 50) views.clear()
  views.set(key, v)
  return v
}

const jsonRes = (obj: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } })

const bare = (s: string | null) => (s ?? '').replace(/^W\//, '').replace(/"/g, '')

/**
 * Запрос участника me к репозиторию данных. rest — путь после /repos/<owner>/<repo>.
 * null — пропустить запрос к GitHub как есть (разрешённый путь).
 */
export async function memberDataRequest(request: Request, env: Env, rest: string, me: ID): Promise<Response | null> {
  const path = rest.split('?')[0]
  const method = request.method

  if (path === '/contents/board.json') {
    if (method === 'GET') {
      const r = await loadReal(env)
      if (!r) return jsonRes({ message: 'Not Found' }, 404)
      const v = await viewOf(r, me)
      const etag = `"${v.sha}"`
      if (bare(request.headers.get('If-None-Match')) === v.sha) return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'no-store' } })
      return new Response(v.text, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ETag: etag, 'Cache-Control': 'no-store' } })
    }
    if (method === 'PUT') {
      const body = (await request.json().catch(() => null)) as { content?: string; sha?: string; message?: string } | null
      if (!body?.content || !body.sha) return jsonRes({ message: 'Нужны content и sha' }, 422)
      const r = await loadReal(env)
      if (!r) return jsonRes({ message: 'Not Found' }, 404)
      // Копия участника устарела — пусть перечитает и сольёт (как при обычном конфликте)
      if ((await viewOf(r, me)).sha !== body.sha) return jsonRes({ message: 'Conflict: данные изменились' }, 409)
      let client: BoardData
      try {
        client = JSON.parse(b64decodeUtf8(body.content))
      } catch {
        return jsonRes({ message: 'Некорректные данные' }, 422)
      }
      const merged = mergeFromMember(r.data, client, me)
      const text = JSON.stringify(merged)
      const bytes = enc.encode(text)
      const res = await fetch(boardUrl(env), {
        method: 'PUT',
        headers: { ...gh(env), Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: body.message || 'Обновление задач', content: b64encode(bytes), sha: r.sha, branch: env.DATA_BRANCH }),
      })
      if (res.status === 409 || res.status === 422) return jsonRes({ message: 'Conflict: данные изменились' }, 409)
      if (!res.ok) return jsonRes({ message: `GitHub: ${res.status}` }, 502)
      const out = (await res.json()) as { content?: { sha?: string } }
      const sha = out.content?.sha ?? (await gitBlobSha(bytes))
      real = { etag: `"${sha}"`, sha, data: merged }
      const v = await viewOf(real, me)
      return jsonRes({ content: { sha: v.sha } })
    }
    return jsonRes({ message: 'Недоступно' }, 403)
  }

  // Вложения: attachments/<id задачи или заметки>/… — только видимых ему
  const att = path.match(/^\/contents\/attachments\/([^/]+)(?:\/|$)/)
  if (att) {
    const r = await loadReal(env)
    if (r && !attachmentVisible(r.data, me, decodeURIComponent(att[1]))) return jsonRes({ message: 'Нет доступа' }, 403)
    return null
  }

  // Проверка ветки (приложение смотрит, есть ли она) — можно
  if (method === 'GET' && path.startsWith('/branches/')) return null

  return jsonRes({ message: 'Недоступно для участника' }, 403)
}
