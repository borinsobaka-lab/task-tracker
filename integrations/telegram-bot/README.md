# Telegram-бот для «Задач»

Отдельный Cloudflare Worker (TypeScript). Принимает ваши текстовые и пересланные
сообщения и через MCP таск-трекера ставит задачи и встречи с помощью Claude.

- Несколько сообщений подряд (например, пачка пересланных) собираются в один запрос:
  бот ждёт ~5 с после последнего пересланного (~2,5 с после обычного текста).
- Не хватает доски, срока или времени — бот спрашивает и создаёт только после ответа.
  Перед созданием коротко пишет, что поставит («Ставлю: …»), затем подтверждает.
- Голосовые пока не обрабатывает — отвечает, что голос не поддерживается.
- Отвечает только пользователю из `ALLOWED_USER_ID`. Пока он не задан, бот в ответ
  на любое сообщение присылает ваш Telegram id.
- `/new` — забыть историю разговора, `/help` — подсказка.
- Время: вы в Тбилиси (UTC+4). Трекер сейчас тоже считает время в UTC+4; бот
  сверяет часовой пояс трекера (`timezoneOffsetMin` в `get_overview`) и переводит
  время, если он когда-нибудь станет другим.

## Как устроено

- `POST /telegram/webhook` — вебхук; проверяется заголовок
  `X-Telegram-Bot-Api-Secret-Token` (= `TELEGRAM_WEBHOOK_SECRET`).
- На каждый чат — Durable Object `ChatSession` (хранилище SQLite): пачка сообщений,
  таймер ответа (alarm) и история диалога (последние ходы за 3 дня). Durable Object
  вместо KV потому, что KV не гарантирует, что только что записанное сразу
  прочитается, и склейка пересланных за 5 секунд в нём ненадёжна.
- Claude: `claude-opus-5-5`, `output_config.effort = "low"`, адаптивное мышление
  (отключить нельзя — API вернёт 400), серверные запасные модели
  (`server-side-fallback-2026-07-01`, `fallbacks: "default"`), проверка
  `stop_reason === "refusal"`. Трекер подключён через MCP connector
  (`mcp-client-2025-11-20`: `mcp_servers` + `mcp_toolset`) — инструменты трекера
  вызывает сам API. Свой инструмент `show_plan` нужен, чтобы «Ставлю: …» ушло
  в чат до создания: текст модели между вызовами инструментов у Opus 5.5 не виден.

## Развёртывание

Через GitHub Actions (`.github/workflows/telegram-bot.yml`) — добавьте секреты
репозитория и запустите workflow «Telegram-бот» (или сделайте push в эту папку):

| Секрет | Где взять |
|---|---|
| `TELEGRAM_BOT_TOKEN` | @BotFather → /newbot |
| `ANTHROPIC_API_KEY` | platform.claude.com → API Keys |
| `MCP_TOKEN` | `https://task-tracker-auth.borin-sobaka.workers.dev/oauth/personal-token` — вход по почте, токен на год |
| `ALLOWED_USER_ID` | ваш Telegram id (бот пришлёт его сам) |

`CLOUDFLARE_API_TOKEN` и `CLOUDFLARE_ACCOUNT_ID` уже есть. `MCP_URL` workflow берёт
из адреса воркера входа, `TELEGRAM_WEBHOOK_SECRET` генерирует сам и регистрирует
вебхук.

Вручную:

```sh
cd integrations/telegram-bot
npm ci
npx wrangler deploy
for s in TELEGRAM_BOT_TOKEN TELEGRAM_WEBHOOK_SECRET ANTHROPIC_API_KEY MCP_URL MCP_TOKEN ALLOWED_USER_ID; do
  npx wrangler secret put $s
done
curl "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d url=https://<адрес-воркера>/telegram/webhook \
  -d secret_token=<TELEGRAM_WEBHOOK_SECRET> \
  --data-urlencode 'allowed_updates=["message"]'
```

## Проверки

```sh
npm run typecheck
npm test
```
