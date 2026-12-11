// Один ход ассистента: Claude + MCP-коннектор к трекеру (инструменты трекера
// вызывает сам API) + клиентский инструмент show_plan, текст которого сразу
// уходит в чат — так «Ставлю: …» видно до создания задачи.

import type Anthropic from '@anthropic-ai/sdk'
import type { BetaMessage, BetaMessageParam, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import { SHOW_PLAN_TOOL, SYSTEM_PROMPT } from './prompt.ts'

export const MODEL = 'claude-opus-5-5'
const MAX_STEPS = 8

export interface Turn { role: 'user' | 'assistant'; text: string; at: number }

export interface AssistantConfig {
  mcpUrl: string
  mcpToken: string
}

export type CreateFn = (params: MessageCreateParamsNonStreaming) => Promise<BetaMessage>

export function createFn(client: Anthropic): CreateFn {
  return (params) => client.beta.messages.create(params) as Promise<BetaMessage>
}

export interface TurnResult {
  /** Ответ пользователю (уже без того, что ушло через show_plan) */
  reply: string
  /** Для истории: ответ + что сделано инструментами */
  historyText: string
  refused?: boolean
}

/** Краткая запись о действиях с трекером — чтобы в следующих ходах помнить id созданного. */
const READ_ONLY = new Set(['get_overview', 'search_tasks', 'get_task', 'get_calendar', 'list_recurring', 'list_notes', 'get_note', 'get_notifications', 'export_data'])

function brief(v: unknown, n: number): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > n ? s.slice(0, n) + '…' : s
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((b: any) => (b && b.type === 'text' ? b.text : '')).join('')
  return ''
}

function actionNotes(messages: BetaMessage[]): string[] {
  const uses = new Map<string, { name: string; input: unknown }>()
  const notes: string[] = []
  for (const m of messages) {
    for (const b of m.content as any[]) {
      if (b.type === 'mcp_tool_use') uses.set(b.id, { name: b.name, input: b.input })
      if (b.type === 'mcp_tool_result') {
        const u = uses.get(b.tool_use_id)
        if (!u || READ_ONLY.has(u.name)) continue
        notes.push(`${u.name}(${brief(u.input, 200)}) → ${b.is_error ? 'ошибка: ' : ''}${brief(resultText(b.content), 300)}`)
      }
    }
  }
  return notes
}

export function buildMessages(history: Turn[], userText: string): BetaMessageParam[] {
  const msgs: BetaMessageParam[] = []
  for (const t of history) {
    const last = msgs[msgs.length - 1]
    // роли должны чередоваться: подряд идущие реплики одной стороны склеиваем
    if (last && last.role === t.role) last.content = `${last.content as string}\n\n${t.text}`
    else msgs.push({ role: t.role, content: t.text })
  }
  if (msgs.length && msgs[0].role === 'assistant') msgs.shift()
  const last = msgs[msgs.length - 1]
  if (last && last.role === 'user') last.content = `${last.content as string}\n\n${userText}`
  else msgs.push({ role: 'user', content: userText })
  return msgs
}

export async function runTurn(
  create: CreateFn,
  cfg: AssistantConfig,
  history: Turn[],
  userText: string,
  showPlan: (text: string) => Promise<void>,
): Promise<TurnResult> {
  const messages = buildMessages(history, userText)
  const responses: BetaMessage[] = []
  const plans: string[] = []
  let final: BetaMessage | null = null

  for (let step = 0; step < MAX_STEPS; step++) {
    const r = await create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['mcp-client-2025-11-20', 'server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low' },
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      mcp_servers: [{ type: 'url', url: cfg.mcpUrl, name: 'tasks', authorization_token: cfg.mcpToken }],
      tools: [
        { type: 'mcp_toolset', mcp_server_name: 'tasks' },
        {
          name: SHOW_PLAN_TOOL,
          description: 'Показать владельцу в чате короткую сводку того, что сейчас будет поставлено в трекер (задача или встреча: название, доска, срок/время). Вызывай прямо перед созданием.',
          input_schema: { type: 'object', properties: { text: { type: 'string', description: 'Сводка, например: «Ставлю: Отправить отчёт — доска Работа, срок пт 12.12»' } }, required: ['text'] },
        },
      ],
      messages,
    })
    responses.push(r)

    if (r.stop_reason === 'refusal') {
      return { reply: 'С этим запросом помочь не могу. Попробуйте переформулировать.', historyText: '[запрос отклонён]', refused: true }
    }
    if (r.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: r.content as any })
      continue
    }
    if (r.stop_reason === 'tool_use') {
      const calls = (r.content as any[]).filter((b) => b.type === 'tool_use')
      messages.push({ role: 'assistant', content: r.content as any })
      const results: any[] = []
      for (const c of calls) {
        if (c.name === SHOW_PLAN_TOOL) {
          const text = String(c.input?.text || '').trim()
          if (text) { plans.push(text); await showPlan(text) }
          results.push({ type: 'tool_result', tool_use_id: c.id, content: 'Показано владельцу. Теперь создай.' })
        } else results.push({ type: 'tool_result', tool_use_id: c.id, content: 'Неизвестный инструмент', is_error: true })
      }
      messages.push({ role: 'user', content: results })
      continue
    }
    final = r
    break
  }

  const last = final ?? responses[responses.length - 1]
  let reply = (last.content as any[]).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim()
  if (!final) reply = (reply ? reply + '\n\n' : '') + 'Не успел закончить — напишите «дальше», чтобы продолжить.'
  else if (final.stop_reason === 'max_tokens') reply = (reply ? reply + '\n\n' : '') + '(ответ обрезан)'
  if (!reply && !plans.length) reply = 'Готово.'

  const notes = actionNotes(responses)
  const historyText = [
    ...plans.map((p) => `[показал: ${p}]`),
    reply,
    ...(notes.length ? ['[действия в трекере: ' + notes.join('; ') + ']'] : []),
  ].filter(Boolean).join('\n')
  return { reply, historyText }
}
