// Telegram-бот «Задачи»: принимает сообщения владельца (обычные и пересланные),
// через MCP таск-трекера ставит задачи и встречи с помощью Claude.
//
//   POST /telegram/webhook — вебхук Telegram (заголовок X-Telegram-Bot-Api-Secret-Token)
//   GET  /                 — проверка, что бот жив
//
// На каждый чат — свой Durable Object: копит пачку сообщений (несколько
// пересланных подряд → один запрос), отвечает по таймеру и хранит историю диалога.

import Anthropic from '@anthropic-ai/sdk'
import { DurableObject } from 'cloudflare:workers'
import { createFn, runTurn, type Turn } from './assistant.ts'
import { batchDelay, composeUserText, trimHistory, type Pending } from './chat.ts'
import { isVoice, messageText, sendText, tg, type TgUpdate } from './telegram.ts'

export interface Env {
  CHAT: DurableObjectNamespace<ChatSession>
  TELEGRAM_BOT_TOKEN: string
  TELEGRAM_WEBHOOK_SECRET: string
  ANTHROPIC_API_KEY: string
  MCP_URL: string
  MCP_TOKEN: string
  ALLOWED_USER_ID?: string
  /** Часовой пояс владельца, минуты от UTC (Тбилиси — 240) */
  USER_TZ_OFFSET_MIN?: string
}

const HELP = `Пришлите или перешлите сообщение — поставлю задачу или встречу в «Задачи». Несколько пересланных подряд соберу в один запрос. Если чего-то не хватает (доска, срок, время), спрошу.

/new — начать разговор заново (забыть историю)`

function same(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false
  let x = 0
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return x === 0
}

const offset = (env: Env) => Number(env.USER_TZ_OFFSET_MIN || 240)

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname === '/') return new Response('ok')
    if (url.pathname !== '/telegram/webhook' || request.method !== 'POST') return new Response('not found', { status: 404 })
    if (!same(request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '', env.TELEGRAM_WEBHOOK_SECRET || '')) return new Response('forbidden', { status: 403 })

    const update = (await request.json().catch(() => null)) as TgUpdate | null
    const m = update?.message
    if (!update || !m || !m.from || m.chat.type !== 'private') return new Response('ok')
    const token = env.TELEGRAM_BOT_TOKEN

    const allowed = (env.ALLOWED_USER_ID || '').trim()
    if (!allowed) {
      await sendText(token, m.chat.id, `Ваш Telegram id: ${m.from.id}\nДобавьте его в секрет ALLOWED_USER_ID — после этого я буду отвечать только вам.`)
      return new Response('ok')
    }
    if (String(m.from.id) !== allowed) return new Response('ok') // чужим не отвечаем

    if (isVoice(m)) {
      await sendText(token, m.chat.id, 'Голосовые пока не поддерживаются — напишите, пожалуйста, текстом.')
      return new Response('ok')
    }
    const cmd = !m.forward_origin && m.text?.startsWith('/') ? m.text.split(/[\s@]/)[0] : ''
    if (cmd === '/start' || cmd === '/help') {
      await sendText(token, m.chat.id, HELP)
      return new Response('ok')
    }
    const stub = env.CHAT.get(env.CHAT.idFromName(String(m.chat.id)))
    if (cmd === '/new') {
      await stub.reset()
      await sendText(token, m.chat.id, 'Начнём сначала — историю разговора забыл.')
      return new Response('ok')
    }
    const text = messageText(m, offset(env))
    if (!text) {
      await sendText(token, m.chat.id, 'Пока понимаю только текст (и подписи к фото и файлам).')
      return new Response('ok')
    }
    await stub.add(update.update_id, m.chat.id, { text, fwd: !!m.forward_origin })
    return new Response('ok')
  },
} satisfies ExportedHandler<Env>

export class ChatSession extends DurableObject<Env> {
  private busy = false

  /** Новое сообщение в пачку; ответ — когда сообщения перестанут приходить. */
  async add(updateId: number, chatId: number, p: Pending): Promise<void> {
    const seen = (await this.ctx.storage.get<number[]>('seen')) || []
    if (seen.includes(updateId)) return // Telegram прислал повторно
    await this.ctx.storage.put('seen', [...seen, updateId].slice(-50))
    const buf = [...((await this.ctx.storage.get<Pending[]>('buf')) || []), p]
    await this.ctx.storage.put({ buf, chatId })
    await this.ctx.storage.setAlarm(Date.now() + batchDelay(buf))
  }

  async reset(): Promise<void> {
    await this.ctx.storage.delete(['hist', 'buf'])
    await this.ctx.storage.deleteAlarm()
  }

  async alarm(): Promise<void> {
    if (this.busy) {
      await this.ctx.storage.setAlarm(Date.now() + 2000) // ответим после текущего хода
      return
    }
    const buf = (await this.ctx.storage.get<Pending[]>('buf')) || []
    const chatId = await this.ctx.storage.get<number>('chatId')
    if (!buf.length || !chatId) return
    await this.ctx.storage.delete('buf')
    this.busy = true

    const env = this.env
    const token = env.TELEGRAM_BOT_TOKEN
    const typing = () => tg(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {})
    await typing()
    const timer = setInterval(typing, 4500)
    try {
      const now = Date.now()
      const history = trimHistory((await this.ctx.storage.get<Turn[]>('hist')) || [], now)
      const userText = composeUserText(buf, now, offset(env))
      const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2 })
      const res = await runTurn(createFn(client), { mcpUrl: env.MCP_URL, mcpToken: env.MCP_TOKEN }, history, userText, (t) => sendText(token, chatId, t))
      if (res.reply) await sendText(token, chatId, res.reply)
      if (!res.refused) {
        await this.ctx.storage.put('hist', [...history, { role: 'user', text: userText, at: now }, { role: 'assistant', text: res.historyText, at: Date.now() }])
      }
    } catch (e: any) {
      console.log('turn failed', e?.status, e?.message)
      await sendText(token, chatId, errorText(e)).catch(() => {})
    } finally {
      clearInterval(timer)
      this.busy = false
      const left = (await this.ctx.storage.get<Pending[]>('buf')) || []
      if (left.length) await this.ctx.storage.setAlarm(Date.now() + batchDelay(left))
    }
  }
}

function errorText(e: any): string {
  const s = e?.status
  if (s === 401) return 'Не получилось обратиться к Claude: неверный ANTHROPIC_API_KEY.'
  if (s === 429 || s === 529 || s === 503) return 'Claude сейчас перегружен — повторите сообщение через минуту.'
  if (s === 400 && /mcp/i.test(String(e?.message))) return 'Не удалось подключиться к трекеру (MCP). Проверьте MCP_URL и MCP_TOKEN — возможно, токен истёк.'
  return 'Что-то пошло не так, задача не поставлена. Повторите сообщение чуть позже.'
}
