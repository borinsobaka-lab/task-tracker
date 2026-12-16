// MCP-сервер «Задач» (Streamable HTTP, JSON-RPC 2.0 без потоков: ответ — обычный JSON).
// Подключается в Claude как пользовательский коннектор по адресу <воркер>/mcp;
// вход — OAuth 2.1 (oauth.ts), участник подтверждает его кодом из письма.

import { TOOLS, ToolError, type ToolCtx } from './tools'
import type { Env } from './engine'

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
const INSTRUCTIONS = `Это таск-трекер «Задачи» (доски с этапами, задачи, встречи, события (личные, тип block), календарь, повторы, заметки).
Начинай с get_overview: там текущий участник, сегодняшняя дата, доски и этапы.
Последний этап каждой доски — «Готово»: перенос туда = выполнено. Событие календаря — задача/встреча с датой и временем.
Тексты — Markdown. Удалённые задачи попадают в корзину на 30 дней (восстановить можно в приложении: «Архив и корзина» на доске); заметки, доски и повторы удаляются насовсем. Перед удалением переспроси пользователя, если он не попросил об этом явно.`

export interface McpDeps {
  /** Проверка токена доступа: участник или null */
  authenticate(request: Request, env: Env): Promise<{ m: string; e: string } | null>
  external(env: Env, memberId: string): ToolCtx['external']
}

type RpcMessage = { jsonrpc: '2.0'; id?: string | number | null; method?: string; params?: any }

const json = (obj: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } })

const rpcError = (id: RpcMessage['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

export async function handleMcp(request: Request, env: Env, deps: McpDeps): Promise<Response> {
  const origin = new URL(request.url).origin
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' })

  const who = await deps.authenticate(request, env)
  if (!who) {
    return json({ error: 'unauthorized', error_description: 'Нужен вход' }, 401, {
      'WWW-Authenticate': `Bearer realm="tasks", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
    })
  }

  let body: RpcMessage | RpcMessage[]
  try {
    body = await request.json()
  } catch {
    return json(rpcError(null, -32700, 'Parse error'), 400)
  }
  const ctx: ToolCtx = { env, memberId: who.m, external: deps.external(env, who.m) }
  const list = Array.isArray(body) ? body : [body]
  const out: unknown[] = []
  for (const msg of list) {
    const res = await dispatch(msg, ctx)
    if (res) out.push(res)
  }
  if (!out.length) return new Response(null, { status: 202 })
  return json(Array.isArray(body) ? out : out[0])
}

async function dispatch(msg: RpcMessage, ctx: ToolCtx): Promise<unknown | null> {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id, -32600, 'Invalid Request')
  const isNotification = msg.id === undefined || msg.id === null
  if (isNotification) return null
  const id = msg.id
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'task-tracker', title: 'Задачи', version: '1.0.0' },
          instructions: INSTRUCTIONS,
        },
      }
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} }
    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: TOOLS.map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive, openWorldHint: false },
          })),
        },
      }
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } }
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } }
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === msg.params?.name)
      if (!tool) return rpcError(id, -32602, `Неизвестный инструмент: ${msg.params?.name}`)
      try {
        const result = await tool.run(msg.params?.arguments ?? {}, ctx)
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result) }] } }
      } catch (e) {
        const message = e instanceof ToolError ? e.message : `Ошибка: ${(e as Error)?.message || e}`
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: message }], isError: true } }
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${msg.method}`)
  }
}
