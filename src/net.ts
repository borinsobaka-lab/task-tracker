// fetch с тайм-аутом. Повисший запрос браузер сам не обрывает, и кнопка
// «Отправляем…» / «Сохраняем…» крутилась до перезагрузки страницы (правило
// EVENTBASE «не ждать ответ вечно»). По тайм-ауту запрос обрывается и
// бросается NetworkTimeout — наследник TypeError, то есть для остального кода
// это та же «нет связи»: синхронизация уходит в «офлайн» и повторяет позже.

export class NetworkTimeout extends TypeError {
  constructor(ms: number) {
    super(`Сервер не ответил за ${Math.round(ms / 1000)} с. Проверьте интернет и попробуйте ещё раз.`)
    this.name = 'NetworkTimeout'
  }
}

/** Обычный запрос — 20 с, как в EVENTBASE */
export const DEFAULT_TIMEOUT_MS = 20_000

export async function fetchWithTimeout(input: string, init: RequestInit = {}, ms = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController()
  let timedOut = false
  const timer = window.setTimeout(() => {
    timedOut = true
    ctrl.abort()
  }, ms)
  const outer = init.signal
  const onOuterAbort = () => ctrl.abort()
  if (outer) {
    if (outer.aborted) ctrl.abort()
    else outer.addEventListener('abort', onOuterAbort, { once: true })
  }
  try {
    return await fetch(input, { ...init, signal: ctrl.signal })
  } catch (e) {
    if (timedOut) throw new NetworkTimeout(ms)
    throw e
  } finally {
    window.clearTimeout(timer)
    outer?.removeEventListener('abort', onOuterAbort)
  }
}

/** Тайм-аут с поправкой на объём: большой файл по медленной связи едет долго */
export function timeoutForBody(body: BodyInit | null | undefined): number {
  const size = typeof body === 'string' ? body.length : body instanceof Blob ? body.size : 0
  // 30 с на сам запрос + 1 с на каждые 50 КБ (≈ 400 кбит/с — медленный мобильный)
  return 30_000 + Math.ceil(size / 50_000) * 1000
}
