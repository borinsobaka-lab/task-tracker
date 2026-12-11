// Telegram Bot API: типы входящих сообщений и отправка ответов.

export interface TgUser { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string }
export interface TgChat { id: number; type: string; title?: string; username?: string }
export type TgOrigin =
  | { type: 'user'; date: number; sender_user: TgUser }
  | { type: 'hidden_user'; date: number; sender_user_name: string }
  | { type: 'chat'; date: number; sender_chat: TgChat; author_signature?: string }
  | { type: 'channel'; date: number; chat: TgChat; author_signature?: string }

export interface TgMessage {
  message_id: number
  date: number
  chat: TgChat
  from?: TgUser
  text?: string
  caption?: string
  forward_origin?: TgOrigin
  voice?: unknown
  audio?: unknown
  video_note?: unknown
  photo?: unknown[]
  document?: { file_name?: string }
  video?: unknown
  sticker?: { emoji?: string }
}
export interface TgUpdate { update_id: number; message?: TgMessage }

const LIMIT = 4000

export async function tg(token: string, method: string, body: Record<string, unknown>): Promise<any> {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const j: any = await r.json().catch(() => ({}))
  if (!j.ok) console.log(`telegram ${method}: ${r.status} ${j.description || ''}`)
  return j
}

/** Длинный текст — несколькими сообщениями (лимит Telegram 4096 символов). */
export function splitText(text: string, limit = LIMIT): string[] {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit)
    if (cut < limit / 2) cut = rest.lastIndexOf(' ', limit)
    if (cut < limit / 2) cut = limit
    out.push(rest.slice(0, cut).trimEnd())
    rest = rest.slice(cut).trimStart()
  }
  if (rest) out.push(rest)
  return out
}

export async function sendText(token: string, chatId: number, text: string): Promise<void> {
  for (const part of splitText(text)) await tg(token, 'sendMessage', { chat_id: chatId, text: part, link_preview_options: { is_disabled: true } })
}

export function isVoice(m: TgMessage): boolean {
  return !!(m.voice || m.audio || m.video_note)
}

function personName(u: { first_name?: string; last_name?: string; username?: string }): string {
  return [u.first_name, u.last_name].filter(Boolean).join(' ') || (u.username ? '@' + u.username : 'без имени')
}

export function originName(o: TgOrigin): string {
  switch (o.type) {
    case 'user': return personName(o.sender_user)
    case 'hidden_user': return o.sender_user_name
    case 'chat': return (o.sender_chat.title || 'группа') + (o.author_signature ? ` (${o.author_signature})` : '')
    case 'channel': return (o.chat.title || 'канал') + (o.author_signature ? ` (${o.author_signature})` : '')
  }
}

/** Дата пересланного сообщения в часовом поясе пользователя: «2026-12-10 14:05». */
export function localTime(unix: number, offsetMin: number): string {
  return new Date((unix + offsetMin * 60) * 1000).toISOString().slice(0, 16).replace('T', ' ')
}

/** Текст сообщения для ассистента (пересланное — с отправителем и датой). Пусто — нечего передавать. */
export function messageText(m: TgMessage, offsetMin: number): string {
  let body = (m.text ?? m.caption ?? '').trim()
  const att = m.photo ? 'фото' : m.video ? 'видео' : m.document ? `файл ${m.document.file_name || ''}`.trim() : m.sticker ? `стикер ${m.sticker.emoji || ''}`.trim() : ''
  if (att) body = body ? `[${att}] ${body}` : `[${att} без подписи — содержимое не видно]`
  if (!body) return ''
  if (m.forward_origin) return `[Пересланное сообщение от ${originName(m.forward_origin)}, ${localTime(m.forward_origin.date, offsetMin)}]\n${body}`
  return body
}
