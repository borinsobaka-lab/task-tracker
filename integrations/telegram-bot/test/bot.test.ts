import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildMessages, runTurn, MODEL, type CreateFn } from '../src/assistant.ts'
import { batchDelay, composeUserText, nowLabel, trimHistory } from '../src/chat.ts'
import { messageText, splitText } from '../src/telegram.ts'

const cfg = { mcpUrl: 'https://w.dev/mcp', mcpToken: 'tok' }
const msg = (content: any[], stop_reason: string): any => ({ id: 'm', type: 'message', role: 'assistant', model: MODEL, content, stop_reason, usage: {} })

test('пересланное: отправитель и дата по Тбилиси', () => {
  const t = messageText({ message_id: 1, date: 0, chat: { id: 1, type: 'private' }, text: 'Скинь отчёт до пятницы', forward_origin: { type: 'user', date: Date.UTC(2026, 11, 10, 10, 5) / 1000, sender_user: { id: 2, first_name: 'Анна', last_name: 'К' } } }, 240)
  assert.equal(t, '[Пересланное сообщение от Анна К, 2026-12-10 14:05]\nСкинь отчёт до пятницы')
  assert.equal(messageText({ message_id: 1, date: 0, chat: { id: 1, type: 'private' }, photo: [{}] }, 240), '[фото без подписи — содержимое не видно]')
  assert.equal(messageText({ message_id: 1, date: 0, chat: { id: 1, type: 'private' } }, 240), '')
})

test('пачка: пересланные ждут дольше; время в шапке — тбилисское', () => {
  assert.equal(batchDelay([{ text: 'a', fwd: false }]), 2500)
  assert.equal(batchDelay([{ text: 'a', fwd: false }, { text: 'b', fwd: true }]), 5000)
  const now = Date.UTC(2026, 11, 11, 20, 30) // пт 20:30 UTC = сб 00:30 Тбилиси
  assert.equal(nowLabel(now, 240), '2026-12-12, сб, 00:30')
  assert.match(composeUserText([{ text: 'x', fwd: true }, { text: 'y', fwd: true }], now, 240), /^\[Сейчас в Тбилиси: 2026-12-12, сб, 00:30\]\n\nx\n\ny$/)
})

test('история: старое отбрасывается, начинается с реплики пользователя', () => {
  const now = 10 * 86400_000
  const h = trimHistory([
    { role: 'user', text: 'old', at: 0 },
    { role: 'assistant', text: 'a0', at: now - 1000 },
    { role: 'user', text: 'u1', at: now - 500 },
  ], now)
  assert.deepEqual(h.map((t) => t.text), ['u1'])
  const m = buildMessages([{ role: 'user', text: 'u1', at: 0 }, { role: 'assistant', text: 'a1', at: 0 }, { role: 'user', text: 'u2', at: 0 }], 'u3')
  assert.deepEqual(m.map((x) => [x.role, x.content]), [['user', 'u1'], ['assistant', 'a1'], ['user', 'u2\n\nu3']])
})

test('длинный ответ делится на части', () => {
  const parts = splitText(('строка '.repeat(50) + '\n').repeat(30), 1000)
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 1000))
})

test('ход: параметры запроса, show_plan до создания, pause_turn, запись действий', async () => {
  const calls: any[] = []
  const shown: string[] = []
  const script = [
    msg([{ type: 'mcp_tool_use', id: 'u1', name: 'get_overview', server_name: 'tasks', input: {} }, { type: 'mcp_tool_result', tool_use_id: 'u1', is_error: false, content: [{ type: 'text', text: '{"boards":[]}' }] }], 'pause_turn'),
    msg([{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 't1', name: 'show_plan', input: { text: 'Ставлю: Отчёт — Работа, пт 12.12' } }], 'tool_use'),
    msg([{ type: 'mcp_tool_use', id: 'u2', name: 'create_task', server_name: 'tasks', input: { title: 'Отчёт' } }, { type: 'mcp_tool_result', tool_use_id: 'u2', is_error: false, content: [{ type: 'text', text: '{"id":"c1","title":"Отчёт"}' }] }, { type: 'text', text: 'Поставил «Отчёт» на пт 12.12.' }], 'end_turn'),
  ]
  const create: CreateFn = async (p) => { calls.push(structuredClone(p)); return script[calls.length - 1] }
  const r = await runTurn(create, cfg, [], 'Отчёт до пятницы', async (t) => { shown.push(t) })

  const p = calls[0]
  assert.equal(p.model, 'claude-opus-5-5')
  assert.deepEqual(p.betas, ['mcp-client-2025-11-20', 'server-side-fallback-2026-07-01'])
  assert.equal(p.fallbacks, 'default')
  assert.deepEqual(p.output_config, { effort: 'low' })
  assert.notEqual(p.thinking?.type, 'disabled')
  assert.deepEqual(p.mcp_servers, [{ type: 'url', url: cfg.mcpUrl, name: 'tasks', authorization_token: 'tok' }])
  assert.deepEqual(p.tools[0], { type: 'mcp_toolset', mcp_server_name: 'tasks' })
  assert.equal(p.tool_choice, undefined)

  assert.equal(calls.length, 3)
  assert.equal(calls[1].messages.at(-1).role, 'assistant') // после pause_turn ответ передан как есть
  assert.equal(calls[2].messages.at(-1).content[0].type, 'tool_result')
  assert.deepEqual(shown, ['Ставлю: Отчёт — Работа, пт 12.12'])
  assert.equal(r.reply, 'Поставил «Отчёт» на пт 12.12.')
  assert.match(r.historyText, /\[показал: Ставлю/)
  assert.match(r.historyText, /create_task\(\{"title":"Отчёт"\}\) → \{"id":"c1"/)
  assert.doesNotMatch(r.historyText, /get_overview/)
})

test('ход: отказ (refusal) — вежливый ответ, без истории', async () => {
  const r = await runTurn(async () => msg([], 'refusal'), cfg, [], 'x', async () => {})
  assert.equal(r.refused, true)
  assert.match(r.reply, /не могу/)
})
