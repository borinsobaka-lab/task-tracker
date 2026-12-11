// OAuth 2.1 для MCP-коннектора (Claude): регистрация клиента (RFC 7591), вход
// с PKCE (S256) и выдача токенов. Подтверждение — тем же входом по почте, что и в
// приложении: участник вводит адрес, получает письмо с кодом и вводит код.
// Токены — подписанные (как сессии приложения); доступ пропадает, если участника
// убрали или стёрли его почту в настройках.
//
//   GET  /.well-known/oauth-protected-resource[/mcp]
//   GET  /.well-known/oauth-authorization-server[/mcp]
//   POST /oauth/register
//   GET  /oauth/authorize          — страница входа
//   POST /oauth/authorize          — шаги «почта» и «код»
//   POST /oauth/token              — authorization_code / refresh_token
//   GET  /oauth/personal-token     — личный долгий токен для своих программ
//                                    (Telegram-бот и т. п.): тот же вход по почте

export interface OAuthDeps {
  sign(env: any, payload: Record<string, unknown>): Promise<string>
  verify(env: any, token: string): Promise<any | null>
  /** Письмо с кодом входа: { reqId } или { error, message } */
  sendCode(env: any, email: string): Promise<{ reqId?: string; error?: string; message?: string }>
  /** Проверка кода: участник или { error, message } */
  checkCode(env: any, reqId: string, code: string): Promise<{ memberId?: string; email?: string; name?: string; error?: string; message?: string }>
  /** Участник с этой почтой по-прежнему активен */
  memberActive(env: any, memberId: string, email: string): Promise<boolean>
}

const ACCESS_TTL = 7 * 86400
const REFRESH_TTL = 180 * 86400
const CODE_TTL = 600
const TX_TTL = 30 * 60
const PERSONAL_TTL = 365 * 86400
const PERSONAL_NAME = 'Личный токен (Telegram-бот, скрипты)'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id' }

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors } })

export const corsHeaders = cors

function randomHex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function sha256b64url(s: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  let bin = ''
  for (const b of h) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function okRedirect(u: string): boolean {
  try {
    const url = new URL(u)
    if (url.hash) return false
    return url.protocol === 'https:' || (url.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname))
  } catch {
    return false
  }
}

export function metadata(origin: string, path: string): Response | null {
  if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') {
    return json({ resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ['header'], resource_name: 'Задачи' })
  }
  if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-authorization-server/mcp' || path === '/.well-known/openid-configuration') {
    return json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['tasks'],
    })
  }
  return null
}

export async function oauthRoutes(request: Request, env: any, url: URL, d: OAuthDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  const p = url.pathname
  if (p === '/oauth/register' && request.method === 'POST') return register(request, env)
  if (p === '/oauth/authorize' && request.method === 'GET') return authorizeStart(env, url, d)
  if (p === '/oauth/personal-token' && request.method === 'GET') return personalStart(env, d)
  if (p === '/oauth/authorize' && request.method === 'POST') return authorizeStep(request, env, d)
  if (p === '/oauth/token' && request.method === 'POST') return token(request, env, d)
  return json({ error: 'not_found' }, 404)
}

/** Токен доступа к /mcp → участник */
export async function authenticate(request: Request, env: any, d: OAuthDeps): Promise<{ m: string; e: string } | null> {
  const h = request.headers.get('Authorization') || ''
  const t = h.startsWith('Bearer ') ? h.slice(7).trim() : ''
  if (!t) return null
  const p = await d.verify(env, t)
  if (!p || p.t !== 'mcp' || !p.m || !p.e) return null
  if (!(await d.memberActive(env, p.m, p.e))) return null
  return { m: p.m, e: p.e }
}

// ---------- Регистрация клиента ----------

async function register(request: Request, env: any): Promise<Response> {
  const body: any = await request.json().catch(() => null)
  const uris: string[] = Array.isArray(body?.redirect_uris) ? body.redirect_uris.filter((u: unknown) => typeof u === 'string') : []
  if (!uris.length || !uris.every(okRedirect)) return json({ error: 'invalid_redirect_uri', error_description: 'Нужны адреса возврата https' }, 400)
  const clientId = `mcp_${randomHex(16)}`
  const name = typeof body.client_name === 'string' ? body.client_name.slice(0, 100) : 'MCP-клиент'
  await env.AUTH_KV.put(`oc:${clientId}`, JSON.stringify({ uris, name }), { expirationTtl: 400 * 86400 })
  return json(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    201,
  )
}

async function client(env: any, id: string): Promise<{ uris: string[]; name: string } | null> {
  if (!/^mcp_[0-9a-f]{32}$/.test(id)) return null
  const raw = await env.AUTH_KV.get(`oc:${id}`)
  return raw ? JSON.parse(raw) : null
}

// ---------- Вход ----------

interface Tx {
  t: 'oatx'
  /** личный токен: без клиента и адреса возврата */
  pt?: 1
  cid?: string
  ru?: string
  cc?: string
  st?: string
  cn: string
  exp: number
}

async function authorizeStart(env: any, url: URL, d: OAuthDeps): Promise<Response> {
  const q = url.searchParams
  const cid = q.get('client_id') || ''
  const ru = q.get('redirect_uri') || ''
  const c = await client(env, cid)
  if (!c) return page('Ошибка', '<p>Неизвестное приложение. Подключите коннектор заново.</p>', 400)
  if (!c.uris.includes(ru)) return page('Ошибка', '<p>Неверный адрес возврата.</p>', 400)
  const back = (params: Record<string, string>) => {
    const u = new URL(ru)
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
    if (q.get('state')) u.searchParams.set('state', q.get('state')!)
    return Response.redirect(u.toString(), 302)
  }
  if (q.get('response_type') !== 'code') return back({ error: 'unsupported_response_type' })
  if (!q.get('code_challenge') || (q.get('code_challenge_method') || 'plain') !== 'S256') return back({ error: 'invalid_request', error_description: 'PKCE S256 required' })
  const tx: Tx = { t: 'oatx', cid, ru, cc: q.get('code_challenge')!, ...(q.get('state') ? { st: q.get('state')! } : {}), cn: c.name, exp: Math.floor(Date.now() / 1000) + TX_TTL }
  return emailForm(await d.sign(env, tx as any), c.name)
}

async function personalStart(env: any, d: OAuthDeps): Promise<Response> {
  const tx: Tx = { t: 'oatx', pt: 1, cn: PERSONAL_NAME, exp: Math.floor(Date.now() / 1000) + TX_TTL }
  return emailForm(await d.sign(env, tx as any), PERSONAL_NAME)
}

async function authorizeStep(request: Request, env: any, d: OAuthDeps): Promise<Response> {
  const form = await request.formData()
  const txToken = String(form.get('tx') || '')
  const tx: Tx | null = await d.verify(env, txToken)
  if (!tx || tx.t !== 'oatx') return page('Ошибка', '<p>Срок входа истёк. Начните подключение заново.</p>', 400)

  if (form.get('step') === 'email') {
    const email = String(form.get('email') || '').trim()
    const r = await d.sendCode(env, email)
    if (!r.reqId) return emailForm(txToken, tx.cn, r.message || 'Не удалось отправить письмо', email)
    return codeForm(txToken, tx.cn, r.reqId, email)
  }

  if (form.get('step') === 'code') {
    const reqId = String(form.get('reqId') || '')
    const email = String(form.get('email') || '')
    const r = await d.checkCode(env, reqId, String(form.get('code') || ''))
    if (!r.memberId) {
      if (r.error === 'bad_code') return codeForm(txToken, tx.cn, reqId, email, r.message || 'Неверный код')
      return emailForm(txToken, tx.cn, r.message || 'Код устарел. Запросите новое письмо.', email)
    }
    if (tx.pt) {
      const now = Math.floor(Date.now() / 1000)
      const tok = await d.sign(env, { t: 'mcp', m: r.memberId, e: r.email, cid: 'personal', iat: now, exp: now + PERSONAL_TTL })
      return tokenPage(tok, now + PERSONAL_TTL)
    }
    const code = randomHex(24)
    await env.AUTH_KV.put(`oa:${code}`, JSON.stringify({ cid: tx.cid, ru: tx.ru, cc: tx.cc, m: r.memberId, e: r.email }), { expirationTtl: CODE_TTL })
    const u = new URL(tx.ru!)
    u.searchParams.set('code', code)
    if (tx.st) u.searchParams.set('state', tx.st)
    return Response.redirect(u.toString(), 302)
  }
  return page('Ошибка', '<p>Неизвестный шаг.</p>', 400)
}

// ---------- Токены ----------

async function token(request: Request, env: any, d: OAuthDeps): Promise<Response> {
  let p: URLSearchParams
  const type = request.headers.get('Content-Type') || ''
  if (type.includes('application/json')) {
    const b: any = await request.json().catch(() => ({}))
    p = new URLSearchParams(Object.entries(b).map(([k, v]) => [k, String(v)]))
  } else p = new URLSearchParams(await request.text())
  const grant = p.get('grant_type')
  const cid = p.get('client_id') || ''

  if (grant === 'authorization_code') {
    const code = p.get('code') || ''
    const raw = /^[0-9a-f]{48}$/.test(code) ? await env.AUTH_KV.get(`oa:${code}`) : null
    if (!raw) return json({ error: 'invalid_grant', error_description: 'Код устарел' }, 400)
    await env.AUTH_KV.delete(`oa:${code}`) // одноразовый
    const rec = JSON.parse(raw)
    if (cid && rec.cid !== cid) return json({ error: 'invalid_grant' }, 400)
    if (p.get('redirect_uri') && p.get('redirect_uri') !== rec.ru) return json({ error: 'invalid_grant', error_description: 'redirect_uri' }, 400)
    if ((await sha256b64url(p.get('code_verifier') || '')) !== rec.cc) return json({ error: 'invalid_grant', error_description: 'PKCE' }, 400)
    return json(await issue(env, d, rec.m, rec.e, rec.cid))
  }

  if (grant === 'refresh_token') {
    const r = await d.verify(env, p.get('refresh_token') || '')
    if (!r || r.t !== 'mcp_r' || (cid && r.cid !== cid)) return json({ error: 'invalid_grant' }, 400)
    if (!(await d.memberActive(env, r.m, r.e))) return json({ error: 'invalid_grant', error_description: 'Доступ закрыт' }, 400)
    return json(await issue(env, d, r.m, r.e, r.cid))
  }
  return json({ error: 'unsupported_grant_type' }, 400)
}

async function issue(env: any, d: OAuthDeps, m: string, e: string, cid: string) {
  const now = Math.floor(Date.now() / 1000)
  return {
    access_token: await d.sign(env, { t: 'mcp', m, e, cid, iat: now, exp: now + ACCESS_TTL }),
    token_type: 'Bearer',
    expires_in: ACCESS_TTL,
    refresh_token: await d.sign(env, { t: 'mcp_r', m, e, cid, iat: now, exp: now + REFRESH_TTL }),
    scope: 'tasks',
  }
}

// ---------- Страницы ----------

function esc(s: string): string {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

function page(title: string, inner: string, status = 200): Response {
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — Задачи</title>
<style>
body{margin:0;background:#f1f2f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#172b4d}
main{max-width:420px;margin:48px auto;background:#fff;border-radius:12px;padding:28px;box-shadow:0 1px 3px rgba(9,30,66,.15)}
h1{font-size:20px;margin:0 0 12px}p{line-height:1.5;margin:0 0 16px}
label{display:block;font-weight:600;margin:0 0 6px}
input{box-sizing:border-box;width:100%;font-size:16px;padding:10px 12px;border:1px solid #8590a2;border-radius:6px;margin:0 0 16px}
input:focus{outline:2px solid #0c66e4;border-color:#0c66e4}
button{background:#0c66e4;color:#fff;border:0;border-radius:6px;padding:12px 20px;font-size:16px;font-weight:600;cursor:pointer;width:100%}
.err{background:#ffeceb;color:#ae2e24;padding:10px 12px;border-radius:6px}.muted{color:#626f86;font-size:14px}
</style></head><body><main>${inner}</main></body></html>`
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' } })
}

function emailForm(tx: string, clientName: string, error = '', email = ''): Response {
  return page(
    'Доступ ассистента',
    `<h1>Доступ к «Задачам»</h1>
<p><b>${esc(clientName)}</b> просит полный доступ к вашим задачам, доскам, календарю и заметкам: смотреть, создавать, менять и удалять — от вашего имени.</p>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<form method="post" action="/oauth/authorize">
<input type="hidden" name="tx" value="${esc(tx)}"><input type="hidden" name="step" value="email">
<label for="email">Ваша почта в «Задачах»</label>
<input id="email" name="email" type="email" autocomplete="email" required autofocus value="${esc(email)}">
<button type="submit">Прислать код</button>
</form>
<p class="muted" style="margin-top:16px">${clientName === PERSONAL_NAME ? 'Токен покажем один раз — сохраните его в секретах своей программы.' : 'Отключить доступ можно в настройках коннекторов Claude.'}</p>`,
  )
}

function tokenPage(tok: string, exp: number): Response {
  const until = new Date(exp * 1000).toISOString().slice(0, 10)
  return page(
    'Личный токен',
    `<h1>Личный токен MCP</h1>
<p>Полный доступ к «Задачам» от вашего имени до <b>${until}</b>. Вставьте его как секрет <code>MCP_TOKEN</code> (например, в настройки Telegram-бота) и никому не показывайте.</p>
<textarea id="t" readonly rows="6" style="box-sizing:border-box;width:100%;font:13px monospace;padding:10px;border:1px solid #8590a2;border-radius:6px;margin:0 0 16px;word-break:break-all">${esc(tok)}</textarea>
<button type="button" onclick="var t=document.getElementById('t');t.select();navigator.clipboard&&navigator.clipboard.writeText(t.value);this.textContent='Скопировано'">Скопировать</button>
<p class="muted" style="margin-top:16px">Токен перестанет работать, если участника уберут из «Задач» или сменят его почту.</p>`,
  )
}

function codeForm(tx: string, clientName: string, reqId: string, email: string, error = ''): Response {
  return page(
    'Код из письма',
    `<h1>Код из письма</h1>
<p>Мы отправили код на <b>${esc(email)}</b>. Введите его, чтобы разрешить доступ для «${esc(clientName)}».</p>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<form method="post" action="/oauth/authorize">
<input type="hidden" name="tx" value="${esc(tx)}"><input type="hidden" name="step" value="code">
<input type="hidden" name="reqId" value="${esc(reqId)}"><input type="hidden" name="email" value="${esc(email)}">
<label for="code">Код</label>
<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" required autofocus>
<button type="submit">Разрешить доступ</button>
</form>`,
  )
}
