// Хранилище данных в GitHub-репозитории через REST Contents API.
// Данные (board.json + вложения) живут в отдельной ветке, которая создаётся
// «сиротой» (без истории кода), чтобы не смешиваться с исходниками.

import type { Attachment, BoardData } from '../types'
import type { DataRepoConfig } from '../config'
import { ConflictError, type RemoteState, type StorageAdapter } from './adapter'
import { normalizeBoard } from '../merge'
import { b64EncodeUtf8, fileToBase64, gitBlobSha, nowISO, sanitizeFileName, uid } from '../utils'
import { fetchWithTimeout, NetworkTimeout, timeoutForBody } from '../net'

const API = 'https://api.github.com'
const BOARD_FILE = 'board.json'
const RAW = 'application/vnd.github.raw+json'

export class GitHubApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
    this.name = 'GitHubApiError'
  }
}

interface GitHubAuth extends DataRepoConfig {
  token: string
  /** Адрес API: по умолчанию GitHub; при входе по почте — прокси воркера (…/gh) */
  apiBase?: string
}

/** Запрос к API; ошибки (кроме 304 — «не изменилось») бросаются как GitHubApiError. */
async function request(auth: GitHubAuth, path: string, init: RequestInit = {}, accept = 'application/vnd.github+json'): Promise<Response> {
  const res = await fetchWithTimeout(`${auth.apiBase ?? API}${path}`, {
    ...init,
    // GitHub присылает Cache-Control: max-age=60, из-за чего браузер отдавал бы
    // из кэша устаревший board.json при опросе/перезагрузке (свежесозданная
    // задача «пропадала»). no-store заставляет всегда читать с сервера.
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${auth.token}`,
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  }, timeoutForBody(init.body))
  if (!res.ok && res.status !== 304) {
    let msg = `GitHub API: ${res.status}`
    try {
      const body = await res.json()
      if (body?.message) msg = `${body.message} (${res.status})`
    } catch {
      /* тело не JSON */
    }
    throw new GitHubApiError(res.status, msg)
  }
  return res
}

async function api<T = any>(auth: GitHubAuth, path: string, init: RequestInit = {}, accept = 'application/vnd.github+json'): Promise<T> {
  const res = await request(auth, path, init, accept)
  if (res.status === 204) return undefined as T
  if (accept === RAW) {
    return (await res.blob()) as T
  }
  return (await res.json()) as T
}

function encPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

/** Проверка токена и прав доступа к репозиторию (для экрана входа) */
export async function validateAccess(auth: GitHubAuth): Promise<{ ok: boolean; canPush: boolean; error?: string }> {
  try {
    const repo = await api<any>(auth, `/repos/${auth.owner}/${auth.repo}`)
    const canPush = !!repo?.permissions?.push
    return { ok: true, canPush }
  } catch (e) {
    const err = e as GitHubApiError
    if (err.status === 401) return { ok: false, canPush: false, error: 'Токен не принят GitHub. Проверьте, что скопировали его целиком.' }
    if (err.status === 404) return { ok: false, canPush: false, error: 'Репозиторий недоступен этому токену. Убедитесь, что у токена есть доступ (scope «repo») и что вам выдан доступ к репозиторию.' }
    return { ok: false, canPush: false, error: err.message || 'Не удалось связаться с GitHub' }
  }
}

export class GitHubAdapter implements StorageAdapter {
  readonly kind = 'github' as const

  constructor(private auth: GitHubAuth) {}

  get cacheKey(): string {
    return `github:${this.auth.owner}/${this.auth.repo}@${this.auth.branch}`
  }

  private get repoPath(): string {
    return `/repos/${this.auth.owner}/${this.auth.repo}`
  }

  async load(): Promise<RemoteState | null> {
    const r = await this.fetchBoard()
    return r === 'unchanged' ? null : r
  }

  /** Условный запрос (If-None-Match): GitHub отвечает 304 без тела, если файл
   *  не менялся, — фоновый опрос и запуск не скачивают и не разбирают всю доску.
   *  ETag ответа совпадает с sha файла; если вдруг нет — просто всегда 200. */
  async loadIfChanged(knownRev: string, etag?: string): Promise<RemoteState | null | 'unchanged'> {
    if (!this.conditional) return this.load()
    try {
      return await this.fetchBoard(etag ?? `"${knownRev}"`)
    } catch (e) {
      // Сетевая ошибка (TypeError) на условном запросе: возможно, CORS не
      // пропустил заголовок. Если без него получается — больше его не шлём.
      // Тайм-аут — это медленная связь, а не CORS: условные запросы не выключаем
      if (!(e instanceof TypeError) || e instanceof NetworkTimeout) throw e
      const plain = await this.load()
      this.conditional = false
      return plain
    }
  }

  private conditional = true

  /** Все записи в ветку данных (board.json, загрузка и удаление вложений) идут
   *  по одной: каждая — отдельный коммит, и параллельные коммиты в одну ветку
   *  GitHub отвергает (409). Из-за этого падала загрузка нескольких файлов сразу. */
  private writeQueue: Promise<unknown> = Promise.resolve()
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(fn, fn)
    this.writeQueue = run.catch(() => {})
    return run
  }

  /** Коммит в ветку может столкнуться с чужим (другое устройство) — 409; повторяем. */
  private async retryOnConflict<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn()
      } catch (e) {
        if ((e as GitHubApiError).status !== 409 || attempt >= 4) throw e
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)))
      }
    }
  }

  private async fetchBoard(ifNoneMatch?: string): Promise<RemoteState | null | 'unchanged'> {
    let res: Response
    try {
      res = await request(
        this.auth,
        `${this.repoPath}/contents/${BOARD_FILE}?ref=${encodeURIComponent(this.auth.branch)}`,
        ifNoneMatch ? { headers: { 'If-None-Match': ifNoneMatch } } : {},
        RAW,
      )
    } catch (e) {
      if ((e as GitHubApiError).status === 404) return null // нет ветки или файла — нужна инициализация
      throw e
    }
    if (res.status === 304) return 'unchanged'
    // Файл приходит как есть (raw): одним запросом при любом размере (JSON-формат
    // после 1 МБ требовал второго запроса за blob), без base64 (+33% к объёму,
    // и сжимается он плохо). Ревизию (blob sha) считаем сами по содержимому.
    const bytes = new Uint8Array(await res.arrayBuffer())
    const data = JSON.parse(new TextDecoder().decode(bytes)) as BoardData
    return { data: normalizeBoard(data), rev: await gitBlobSha(bytes), etag: res.headers.get('ETag') ?? undefined }
  }

  async init(data: BoardData): Promise<RemoteState> {
    const existing = await this.load()
    if (existing) return existing

    const branchExists = await this.branchExists()
    const json = JSON.stringify(data, null, 2)

    if (branchExists) {
      // Ветка есть, файла нет — просто кладём файл
      await api(this.auth, `${this.repoPath}/contents/${BOARD_FILE}`, {
        method: 'PUT',
        body: JSON.stringify({
          message: 'Инициализация доски задач',
          content: b64EncodeUtf8(json),
          branch: this.auth.branch,
        }),
      })
    } else {
      // Создаём ветку-сироту: blob -> tree -> commit без родителей -> ref
      try {
        const blob = await api<any>(this.auth, `${this.repoPath}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({ content: b64EncodeUtf8(json), encoding: 'base64' }),
        })
        const tree = await api<any>(this.auth, `${this.repoPath}/git/trees`, {
          method: 'POST',
          body: JSON.stringify({ tree: [{ path: BOARD_FILE, mode: '100644', type: 'blob', sha: blob.sha }] }),
        })
        const commit = await api<any>(this.auth, `${this.repoPath}/git/commits`, {
          method: 'POST',
          body: JSON.stringify({ message: 'Инициализация доски задач', tree: tree.sha, parents: [] }),
        })
        await api(this.auth, `${this.repoPath}/git/refs`, {
          method: 'POST',
          body: JSON.stringify({ ref: `refs/heads/${this.auth.branch}`, sha: commit.sha }),
        })
      } catch (e) {
        // 422 — ветку успел создать кто-то другой; ниже просто перечитаем
        if ((e as GitHubApiError).status !== 422) throw e
      }
    }

    const loaded = await this.load()
    if (!loaded) throw new Error('Не удалось инициализировать хранилище данных')
    return loaded
  }

  save(data: BoardData, baseRev: string): Promise<{ rev: string }> {
    return this.exclusive(() => this.saveNow(data, baseRev))
  }

  private async saveNow(data: BoardData, baseRev: string): Promise<{ rev: string }> {
    // Без отступов: файл уходит целиком при каждом сохранении, а отступы — это
    // +15% к объёму запроса (и к загрузке на каждом устройстве)
    const json = JSON.stringify(data)
    try {
      const res = await api<any>(this.auth, `${this.repoPath}/contents/${BOARD_FILE}`, {
        method: 'PUT',
        body: JSON.stringify({
          message: `Обновление задач — ${nowISO()}`,
          content: b64EncodeUtf8(json),
          sha: baseRev,
          branch: this.auth.branch,
        }),
      })
      return { rev: res.content.sha }
    } catch (e) {
      const err = e as GitHubApiError
      // 409 (конфликт) или 422 (sha устарел) — данные менял кто-то другой
      if (err.status === 409 || err.status === 422) {
        const remote = await this.load()
        if (remote) throw new ConflictError(remote)
      }
      throw e
    }
  }

  async uploadAttachment(cardId: string, file: File, uploadedBy?: string, presetId?: string): Promise<Attachment> {
    const id = presetId ?? uid()
    const path = `attachments/${cardId}/${id.slice(0, 8)}_${sanitizeFileName(file.name)}`
    const content = await fileToBase64(file)
    const body = JSON.stringify({
      message: `Вложение: ${file.name}`,
      content,
      branch: this.auth.branch,
    })
    await this.exclusive(() =>
      this.retryOnConflict(() => api(this.auth, `${this.repoPath}/contents/${encPath(path)}`, { method: 'PUT', body })),
    )
    return {
      id,
      name: file.name,
      path,
      size: file.size,
      mime: file.type || 'application/octet-stream',
      uploadedAt: nowISO(),
      uploadedBy,
    }
  }

  deleteAttachment(att: Attachment): Promise<void> {
    return this.exclusive(() => this.retryOnConflict(() => this.deleteAttachmentNow(att)))
  }

  private async deleteAttachmentNow(att: Attachment): Promise<void> {
    try {
      // sha файла берём из списка папки: запрос самого файла вернул бы всё его
      // содержимое (до 1 МБ в base64) только ради одного поля
      const dir = att.path.slice(0, att.path.lastIndexOf('/'))
      const list = await api<any>(this.auth, `${this.repoPath}/contents/${encPath(dir)}?ref=${encodeURIComponent(this.auth.branch)}`)
      const meta = Array.isArray(list) ? list.find((f) => f.path === att.path) : null
      if (!meta) return // уже удалено
      await api(this.auth, `${this.repoPath}/contents/${encPath(att.path)}`, {
        method: 'DELETE',
        body: JSON.stringify({
          message: `Удаление вложения: ${att.name}`,
          sha: meta.sha,
          branch: this.auth.branch,
        }),
      })
    } catch (e) {
      if ((e as GitHubApiError).status === 404) return // уже удалено
      throw e
    }
  }

  async downloadAttachment(att: Attachment): Promise<Blob> {
    return api<Blob>(
      this.auth,
      `${this.repoPath}/contents/${encPath(att.path)}?ref=${encodeURIComponent(this.auth.branch)}`,
      {},
      RAW,
    )
  }

  private async branchExists(): Promise<boolean> {
    try {
      await api(this.auth, `${this.repoPath}/branches/${encodeURIComponent(this.auth.branch)}`)
      return true
    } catch (e) {
      if ((e as GitHubApiError).status === 404) return false
      throw e
    }
  }
}
