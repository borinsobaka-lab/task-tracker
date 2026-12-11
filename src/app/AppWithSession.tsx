// Приложение после входа: хранилище поверх выбранного адаптера данных.

import { useEffect, useMemo } from 'react'
import { BoardProvider } from '../store'
import type { StorageAdapter } from '../storage/adapter'
import { GitHubAdapter } from '../storage/github'
import { LocalAdapter } from '../storage/local'
import { DEFAULT_DATA_REPO, getDataRepoConfig } from '../config'
import { CommentsSeenProvider } from '../components/commentsSeen'
import { TimelinePublisher } from './TimelinePublisher'
import { IconSlimmer } from './IconSlimmer'
import { Shell } from './Shell'
import { reportSyncSourceToNative } from '../nativeBridge'

export function AppWithSession({
  adapterKind,
  token,
  apiBase,
  onLogout,
}: {
  adapterKind: 'demo' | 'github'
  token?: string
  /** Вход по почте: запросы к GitHub идут через воркер (…/gh) с сессией вместо ключа */
  apiBase?: string
  onLogout: () => void
}) {
  const adapter = useMemo<StorageAdapter>(() => {
    if (adapterKind === 'demo') return new LocalAdapter()
    return new GitHubAdapter({ ...(apiBase ? DEFAULT_DATA_REPO : getDataRepoConfig()), token: token!, apiBase })
  }, [adapterKind, token, apiBase])

  // Android-оболочка в фоне сама читает данные и показывает уведомления — сообщаем ей, откуда
  useEffect(() => {
    if (adapterKind !== 'github' || !token) return
    const repo = apiBase ? DEFAULT_DATA_REPO : getDataRepoConfig()
    reportSyncSourceToNative({ apiBase: apiBase ?? 'https://api.github.com', owner: repo.owner, repo: repo.repo, branch: repo.branch, token })
  }, [adapterKind, token, apiBase])

  return (
    <BoardProvider adapter={adapter}>
      {adapterKind === 'github' && token && <TimelinePublisher token={token} apiBase={apiBase} />}
      {adapterKind === 'github' && <IconSlimmer />}
      <CommentsSeenProvider>
        <Shell onLogout={onLogout} />
      </CommentsSeenProvider>
    </BoardProvider>
  )
}
