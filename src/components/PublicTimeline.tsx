import { useEffect, useState } from 'react'
import type { TLItem } from '../timelineShare'
import { timelineApiUrl } from '../timelineShare'
import { getIdentity, getSession, getToken } from '../config'
import { TimelineView } from './TimelineView'
import './calendar/calendar.css'
import { fetchWithTimeout } from '../net'

const REFRESH_MS = 60_000 // как часто перечитывать таймлайн

/**
 * Страница таймлайна: только просмотр, без возможности нажимать/редактировать.
 * Два режима:
 *  - live: сама подтягивает задачи у воркера и обновляется — только после входа
 *    в приложение на этом устройстве и только с досок вошедшего;
 *  - снимок: показывает переданный items (старые одноразовые ссылки).
 */
export function PublicTimeline({ items, live }: { items?: TLItem[]; live?: boolean }) {
  const [data, setData] = useState<TLItem[] | null>(items ?? null)
  const [status, setStatus] = useState<'loading' | 'ok' | 'error' | 'login'>(items ? 'ok' : 'loading')

  useEffect(() => {
    if (!live) return
    let stopped = false
    const load = async () => {
      try {
        // Вход по почте — сессия; вход владельца ключом — ключ (воркер проверит его сам)
        const session = getSession()
        const token = session?.token ?? getToken()
        const url = session ? timelineApiUrl() : timelineApiUrl(null, getIdentity())
        if (!token || !url) {
          if (!stopped) setStatus('login')
          return
        }
        const res = await fetchWithTimeout(url, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } })
        if (res.status === 401) {
          if (!stopped) setStatus('login')
          return
        }
        if (!res.ok) throw new Error(String(res.status))
        const json = await res.json()
        if (stopped) return
        const arr: TLItem[] = Array.isArray(json?.items) ? json.items : Array.isArray(json) ? json : []
        setData(arr)
        setStatus('ok')
      } catch {
        // не затираем уже показанные данные при временной ошибке сети
        if (!stopped) setStatus((s) => (s === 'ok' ? 'ok' : 'error'))
      }
    }
    void load()
    const t = setInterval(load, REFRESH_MS)
    return () => {
      stopped = true
      clearInterval(t)
    }
  }, [live])

  return (
    <div className="public-tl public-tl-widget">
      {data ? (
        <TimelineView items={data} interactive={false} variant="widget" />
      ) : status === 'login' ? (
        <div className="tl-empty muted">Таймлайн виден только после входа. Откройте приложение на этом устройстве и войдите.</div>
      ) : status === 'error' ? (
        <div className="tl-empty muted">Не удалось загрузить таймлайн. Проверьте интернет.</div>
      ) : (
        <div className="tl-empty muted">Загрузка…</div>
      )}
    </div>
  )
}
