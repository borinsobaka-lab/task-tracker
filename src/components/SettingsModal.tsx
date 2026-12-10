import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useBoard } from '../store'
import { getDataRepoConfig, getNotifyOn, getSession, getSoundOn, getToken, setDataRepoConfig, setNotifyOn, setSoundOn } from '../config'
import { playTaskChime } from '../sound'
import { iosNeedsHomeScreen, notifyPermission, notifyTest, requestNotifyPermission } from '../notify'
import type { NotifyPermission } from '../notify'
import { dropPushSubscription, ensurePushSubscription, isPushActive } from '../pushClient'
import { nativeCanNotify } from '../nativeBridge'
import { saveEncryptedToken } from '../auth'
import { imageFileToAvatar, imageFileToIcon, MEMBER_COLORS } from '../utils'
import { IcoCamera, IcoChevronRight, IcoClose, IcoPlus, IcoX } from '../icons'
import type { CustomBoard, Member } from '../types'
import { Avatar, BoardAvatar } from './Avatar'
import { Button, CloseButton, Modal, alertDialog, confirmDialog } from '../ui'
import './settings.css'

/** Модальное окно настроек: участники, идентификация, хранилище данных, аккаунт */
export function SettingsModal({ onClose, onLogout }: { onClose: () => void; onLogout: () => void }) {
  return (
    <Modal onClose={onClose} className="settings-modal" label="Настройки">
        <header className="settings-header">
          <h2>Настройки</h2>
          <CloseButton onClick={onClose} />
        </header>
        <div className="settings-body">
          <MembersSection />
          {!getSession() && <IdentitySection />}
          <NotificationsSection />
          <DataSection />
          <AccountSection onLogout={onLogout} />
        </div>
    </Modal>
  )
}

// ---------- Участники ----------

function MembersSection() {
  const store = useBoard()
  return (
    <section className="settings-section">
      <h3 className="field-label settings-section-title">Участники</h3>
      {store.members.length > 0 ? (
        <div className="settings-members">
          {store.members.map((m) => (
            <MemberRow key={m.id} member={m} />
          ))}
        </div>
      ) : (
        <p className="muted settings-hint" style={{ marginBottom: 12 }}>
          Пока нет ни одного участника — добавьте первого ниже.
        </p>
      )}
      <AddMemberForm />
    </section>
  )
}

function MemberRow({ member }: { member: Member }) {
  const store = useBoard()
  const isYou = store.identity?.id === member.id
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(member.name)
  const [colorsOpen, setColorsOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const pickAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = '' // позволяем выбрать тот же файл снова
    if (!f) return
    try {
      const avatar = await imageFileToAvatar(f)
      store.updateMember(member.id, { avatar })
    } catch {
      void alertDialog('Не удалось загрузить изображение. Попробуйте другой файл.')
    }
  }

  const startEdit = () => {
    setDraft(member.name)
    setEditing(true)
  }

  const commit = () => {
    const name = draft.trim()
    if (name && name !== member.name) store.updateMember(member.id, { name })
    setEditing(false)
  }

  const archive = async () => {
    const extra = isYou ? '\n\nВы архивируете себя — после этого приложение снова спросит, кто вы.' : ''
    const ok = await confirmDialog({
      title: `Архивировать участника «${member.name}»?`,
      text: `Он скроется из списков и назначений, но история — карточки, чек-листы и вложения — останется.${extra}`,
      confirmLabel: 'Архивировать',
      danger: true,
    })
    if (ok) store.archiveMember(member.id)
  }

  return (
    <div>
      <div className="settings-member">
        <div className="settings-member-row1">
          <span className="settings-avatar-wrap">
            <button
              type="button"
              className="settings-avatar-btn"
              onClick={() => fileRef.current?.click()}
              title="Загрузить аватарку"
              aria-label={`Загрузить аватарку для ${member.name}`}
            >
              <Avatar member={member} size="lg" />
              <span className="settings-avatar-cam" aria-hidden>
                <IcoCamera size={16} />
              </span>
            </button>
            {member.avatar && (
              <button
                type="button"
                className="settings-avatar-remove"
                onClick={() => store.updateMember(member.id, { avatar: undefined })}
                title="Убрать аватарку"
                aria-label="Убрать аватарку"
              >
                <IcoClose size={13} color="currentColor" />
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickAvatar} />
          </span>
          {editing ? (
            <input
              className="input settings-name-input"
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commit()
                } else if (e.key === 'Escape') {
                  e.stopPropagation() // не закрывать модалку — только отменить редактирование
                  setEditing(false)
                }
              }}
            />
          ) : (
            <button className="settings-member-name" onClick={startEdit} title="Нажмите, чтобы переименовать">
              <span className="settings-name-text">{member.name}</span>
              {isYou && <span className="settings-you">вы</span>}
            </button>
          )}
          <button
            className="settings-color-btn"
            style={{ background: member.color }}
            onClick={() => setColorsOpen((v) => !v)}
            title="Сменить цвет"
            aria-label={`Сменить цвет участника ${member.name}`}
          />
          <Button variant="ghost" size="sm" className="settings-member-archive" onClick={archive}>
            Архивировать
          </Button>
        </div>
        <MemberEmail member={member} />
        <MemberBoards member={member} />
        <div className="settings-member-row2">
          <label className="settings-sleep" title="До скольки часов спит — в календаре это время будет серым">
            <span>спит до</span>
            <select
              className="input settings-sleep-select"
              value={member.sleepUntil ?? ''}
              onChange={(e) => {
                const v = e.target.value
                store.updateMember(member.id, { sleepUntil: v === '' ? undefined : Number(v) })
              }}
            >
              <option value="">—</option>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {colorsOpen && (
        <div className="color-row settings-swatch-row">
          {MEMBER_COLORS.map((c) => (
            <button
              key={c}
              className={`color-swatch${c === member.color ? ' active' : ''}`}
              style={{ background: c }}
              onClick={() => {
                store.updateMember(member.id, { color: c })
                setColorsOpen(false)
              }}
              aria-label={`Цвет ${c}`}
            />
          ))}
        </div>
      )}
    </div>
  )
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Почта участника — по ней он входит (письмо со ссылкой и кодом). */
function MemberEmail({ member }: { member: Member }) {
  const store = useBoard()
  const [draft, setDraft] = useState(member.email ?? '')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => setDraft(member.email ?? ''), [member.email])
  const commit = () => {
    const v = draft.trim().toLowerCase()
    if (v === (member.email ?? '')) return setErr(null)
    if (v && !EMAIL_RE.test(v)) return setErr('Похоже, в адресе ошибка')
    if (v && store.members.some((m) => m.id !== member.id && m.email === v)) return setErr('Эта почта уже у другого участника')
    setErr(null)
    store.updateMember(member.id, { email: v || undefined })
  }
  return (
    <label className="settings-member-email">
      <span>почта для входа</span>
      <input
        className="input"
        type="email"
        placeholder="name@company.ru"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        aria-label={`Почта для входа: ${member.name}`}
      />
      {err ? <em className="settings-member-email-err">{err}</em> : !member.email && <em>без почты войти нельзя</em>}
    </label>
  )
}

/**
 * Доступ участника к доскам. Доска без списка участников открыта всем; если у
 * всех открытой доски снять одного — она становится закрытой для него, остальные
 * остаются.
 */
function MemberBoards({ member }: { member: Member }) {
  const store = useBoard()
  const boards = store.allBoards
  if (boards.length === 0) return null
  const has = (b: CustomBoard) => !b.memberIds?.length || b.memberIds.includes(member.id) || b.createdBy === member.id
  const toggle = (b: CustomBoard) => {
    if (b.createdBy === member.id) return // создатель видит доску всегда
    const cur = b.memberIds?.length ? b.memberIds : store.members.map((m) => m.id)
    const next = has(b) ? cur.filter((id) => id !== member.id) : [...cur, member.id]
    // Снова отмечены все — доска опять открыта всем
    const all = store.members.every((m) => next.includes(m.id) || b.createdBy === m.id)
    store.updateBoard(b.id, { memberIds: all ? [] : next })
  }
  return (
    <div className="settings-member-boards">
      <span>доски</span>
      <div className="settings-member-boards-list">
        {boards.map((b) => {
          const on = has(b)
          return (
            <button
              key={b.id}
              type="button"
              className={'settings-board-chip' + (on ? ' on' : '')}
              aria-pressed={on}
              onClick={() => toggle(b)}
              title={b.createdBy === member.id ? 'Создатель доски — видит её всегда' : on ? 'Есть доступ — нажмите, чтобы закрыть' : 'Нет доступа — нажмите, чтобы открыть'}
            >
              <BoardAvatar board={b} size="xs" />
              {b.name}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function AddMemberForm() {
  const store = useBoard()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [color, setColor] = useState(MEMBER_COLORS[store.members.length % MEMBER_COLORS.length])

  const add = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    const mail = email.trim().toLowerCase()
    if (mail && !EMAIL_RE.test(mail)) return setErr('Похоже, в адресе ошибка')
    if (mail && store.members.some((m) => m.email === mail)) return setErr('Эта почта уже у другого участника')
    setErr(null)
    store.addMember(trimmed, color, mail || undefined)
    setName('')
    setEmail('')
    setColor(MEMBER_COLORS[(store.members.length + 1) % MEMBER_COLORS.length])
  }

  return (
    <div>
      <label className="field-label" htmlFor="settings-new-member">
        Новый участник
      </label>
      <div className="settings-add">
        <input
          id="settings-new-member"
          className="input"
          placeholder="Имя, например: Анна"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add()
          }}
        />
        <input
          className="input"
          type="email"
          placeholder="Почта для входа"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add()
          }}
          aria-label="Почта нового участника"
        />
        <Button variant="primary" onClick={add} disabled={!name.trim()}>
          Добавить
        </Button>
      </div>
      {err && <p className="settings-hint" style={{ color: 'var(--danger)' }}>{err}</p>}
      <div className="color-row settings-add-colors">
        {MEMBER_COLORS.map((c) => (
          <button
            key={c}
            className={`color-swatch${c === color ? ' active' : ''}`}
            style={{ background: c }}
            onClick={() => setColor(c)}
            aria-label={`Цвет ${c}`}
          />
        ))}
      </div>
    </div>
  )
}

// ---------- Вы работаете как ----------

function IdentitySection() {
  const store = useBoard()
  return (
    <section className="settings-section">
      <h3 className="field-label settings-section-title">Вы работаете как</h3>
      <select
        className="input"
        value={store.identity?.id ?? ''}
        onChange={(e) => store.setIdentity(e.target.value || null)}
        aria-label="Вы работаете как"
      >
        {!store.identity && (
          <option value="" disabled>
            Выберите участника…
          </option>
        )}
        {store.members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      <p className="settings-hint">От этого зависит метка «вы» и авторство вложений.</p>
    </section>
  )
}

// ---------- Уведомления ----------

function NotificationsSection() {
  const [soundOn, setSoundOnState] = useState<boolean>(() => getSoundOn())
  const toggle = (on: boolean) => {
    setSoundOn(on)
    setSoundOnState(on)
    if (on) playTaskChime() // клик — это жест: заодно разблокируем звук и даём послушать сигнал
  }
  const [notifyOn, setNotifyOnState] = useState<boolean>(() => getNotifyOn())
  const [permission, setPermission] = useState<NotifyPermission>(() => notifyPermission())
  const toggleNotify = async (on: boolean) => {
    setNotifyOn(on)
    setNotifyOnState(on)
    if (!on) {
      void dropPushSubscription()
      setPushOn(false)
      return
    }
    const p = await requestNotifyPermission() // клик — жест: браузер покажет запрос разрешения
    setPermission(p)
    if (p === 'granted') {
      notifyTest()
      setPushOn(await ensurePushSubscription())
    }
  }
  const [pushOn, setPushOn] = useState(() => isPushActive())
  const android = nativeCanNotify()
  return (
    <section className="settings-section">
      <h3 className="field-label settings-section-title">Уведомления</h3>
      <label className="settings-check">
        <input type="checkbox" checked={soundOn} onChange={(e) => toggle(e.target.checked)} />
        <span>Звук в начале задачи</span>
      </label>
      <label className="settings-check" style={{ marginTop: 10 }}>
        <input
          type="checkbox"
          checked={notifyOn && permission === 'granted'}
          disabled={permission === 'unsupported' || permission === 'denied'}
          onChange={(e) => void toggleNotify(e.target.checked)}
        />
        <span>Системные уведомления</span>
      </label>
      <p className="settings-hint">
        Уведомления о задачах, где вы ответственный (назначение, смена этапа, комментарии, правка описания,
        названия и срока), об упоминаниях @ в комментариях и о встречах. Внутри приложения они всегда видны
        под колокольчиком в шапке.
        {android
          ? ' В приложении для Android они приходят и когда оно закрыто — проверка раз в ~15 минут, напоминание о встрече — за 10 минут.'
          : pushOn
            ? ' Это устройство подписано на push: уведомления приходят, даже когда приложение закрыто.'
            : ' Пока приложение открыто (можно в фоновой вкладке), появится системное уведомление. Push при закрытом приложении работает после включения входа по почте.'}
        {permission === 'denied' &&
          ' Браузер запретил уведомления для этого сайта — разрешите их в настройках сайта (значок слева от адреса) и обновите страницу.'}
        {permission === 'unsupported' &&
          (iosNeedsHomeScreen()
            ? ' На iPhone и iPad уведомления приходят только в приложении на экране «Домой»: в Safari «Поделиться» → «На экран „Домой“», откройте его оттуда и войдите по почте (вход в нём отдельный).'
            : ' Этот браузер не поддерживает всплывающие уведомления.')}
      </p>
    </section>
  )
}

// ---------- Данные ----------

function DataSection() {
  const store = useBoard()
  const cfg = getDataRepoConfig()
  const [refreshing, setRefreshing] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [owner, setOwner] = useState(cfg.owner)
  const [repo, setRepo] = useState(cfg.repo)
  const [branch, setBranch] = useState(cfg.branch)

  const refresh = async () => {
    setRefreshing(true)
    try {
      await store.refresh()
    } finally {
      setRefreshing(false)
    }
  }

  const canSave = owner.trim() !== '' && repo.trim() !== '' && branch.trim() !== ''

  const saveAndReload = async () => {
    if (!canSave) return
    try {
      await store.flush() // досохраняем текущие изменения перед перезагрузкой
    } catch {
      /* не блокируем смену хранилища */
    }
    setDataRepoConfig({ owner: owner.trim(), repo: repo.trim(), branch: branch.trim() })
    location.reload()
  }

  const resetAndReload = async () => {
    try {
      await store.flush()
    } catch {
      /* не блокируем сброс */
    }
    setDataRepoConfig(null)
    location.reload()
  }

  return (
    <section className="settings-section">
      <h3 className="field-label settings-section-title">Данные</h3>
      <div className="settings-storage-line">
        <span>Хранилище:</span>
        <span className="settings-mono">
          {cfg.owner}/{cfg.repo}
        </span>
        <span>
          , ветка <span className="settings-mono">{cfg.branch}</span>
        </span>
      </div>
      <Button size="sm" onClick={() => void refresh()} disabled={refreshing}>
        {refreshing && <span className="spinner settings-btn-spinner" />}
        {refreshing ? 'Обновляем…' : 'Обновить с сервера'}
      </Button>

      <div>
        <button
          className="settings-collapse-toggle"
          onClick={() => setAdvancedOpen((v) => !v)}
          aria-expanded={advancedOpen}
        >
          <span className={`settings-chevron${advancedOpen ? ' open' : ''}`}><IcoChevronRight size={14} /></span>
          Сменить хранилище (для продвинутых)
        </button>
        {advancedOpen && (
          <div className="settings-advanced">
            <p className="settings-warning">
              Меняйте эти параметры только осознанно. После перезагрузки приложение будет читать и сохранять
              данные в указанном репозитории и ветке. Если репозиторий не существует или токен не имеет к нему
              доступа, доска перестанет загружаться.
            </p>
            <div className="settings-repo-grid">
              <div>
                <label className="field-label" htmlFor="settings-repo-owner">
                  Владелец (owner)
                </label>
                <input
                  id="settings-repo-owner"
                  className="input"
                  value={owner}
                  onChange={(e) => setOwner(e.target.value)}
                  placeholder="например, octocat"
                />
              </div>
              <div>
                <label className="field-label" htmlFor="settings-repo-name">
                  Репозиторий (repo)
                </label>
                <input
                  id="settings-repo-name"
                  className="input"
                  value={repo}
                  onChange={(e) => setRepo(e.target.value)}
                  placeholder="например, task-tracker"
                />
              </div>
              <div>
                <label className="field-label" htmlFor="settings-repo-branch">
                  Ветка (branch)
                </label>
                <input
                  id="settings-repo-branch"
                  className="input"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="например, tasks-data"
                />
              </div>
            </div>
            <div className="settings-actions">
              <Button variant="primary" size="sm" onClick={() => void saveAndReload()} disabled={!canSave}>
                Сохранить и перезагрузить
              </Button>
              <Button size="sm" onClick={() => void resetAndReload()}>
                Вернуть по умолчанию
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

// ---------- Пароль и аккаунт ----------

function AccountSection({ onLogout }: { onLogout: () => void }) {
  const token = getToken()
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  /** Поле с ошибкой — красная рамка у него */
  const [errField, setErrField] = useState<1 | 2 | null>(null)

  const changePassword = async () => {
    if (!token || busy) return
    if (p1.length < 8) {
      setErrField(1)
      return setErr('Пароль слишком короткий — минимум 8 символов.')
    }
    if (p1 !== p2) {
      setErrField(2)
      return setErr('Пароли не совпадают.')
    }
    setBusy(true)
    setErr(null)
    setErrField(null)
    setMsg(null)
    try {
      await saveEncryptedToken(token, p1)
      setMsg('Пароль обновлён. Сообщите новый пароль коллегам — старый больше не подойдёт.')
      setP1('')
      setP2('')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const emailMode = !!getSession()
  const logout = async () => {
    const how = emailMode ? 'снова войти по почте' : 'снова ввести пароль'
    const ok = await confirmDialog({ title: 'Выйти?', text: `На этом устройстве потребуется ${how}. Данные останутся на месте.`, confirmLabel: 'Выйти' })
    if (ok) onLogout()
  }

  return (
    <section className="settings-section">
      <h3 className="field-label settings-section-title">{emailMode ? 'Вход' : 'Пароль и вход'}</h3>
      {emailMode ? (
        <p className="settings-hint" style={{ marginTop: 0 }}>
          Вход по почте: войти могут участники, у которых указана почта. Убрали почту или
          архивировали участника — доступ закрывается в течение минуты.
        </p>
      ) : token ? (
        <>
          <p className="settings-hint" style={{ marginTop: 0 }}>
            Сменить пароль для входа (например, если ушёл кто-то из команды):
          </p>
          <form
            style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            onSubmit={(e) => {
              e.preventDefault()
              void changePassword()
            }}
          >
            {/* Невидимое имя — менеджер паролей поймёт, от чего этот пароль */}
            <input type="text" name="username" autoComplete="username" value="task-tracker" readOnly hidden />
            <input
              className="input"
              style={{ flex: 1, minWidth: 140 }}
              type="password"
              autoComplete="new-password"
              aria-label="Новый пароль"
              placeholder="новый пароль"
              value={p1}
              onChange={(e) => {
                setP1(e.target.value)
                if (errField === 1) (setErrField(null), setErr(null))
              }}
              aria-invalid={errField === 1 || undefined}
              aria-describedby={errField === 1 ? 'pw-error' : undefined}
            />
            <input
              className="input"
              style={{ flex: 1, minWidth: 140 }}
              type="password"
              autoComplete="new-password"
              aria-label="Повторите новый пароль"
              placeholder="повторите"
              value={p2}
              onChange={(e) => {
                setP2(e.target.value)
                if (errField === 2) (setErrField(null), setErr(null))
              }}
              aria-invalid={errField === 2 || undefined}
              aria-describedby={errField === 2 ? 'pw-error' : undefined}
            />
            <Button type="submit" busy={busy} disabled={!p1 || !p2}>
              {busy ? 'Сохраняем…' : 'Сменить пароль'}
            </Button>
          </form>
          {msg && (
            <p className="field-ok" role="status">
              {msg}
            </p>
          )}
          {err && (
            <p className="field-error" id="pw-error" role="alert">
              {err}
            </p>
          )}
        </>
      ) : (
        <p className="settings-hint" style={{ marginTop: 0 }}>Смена пароля недоступна в этом режиме.</p>
      )}
      <Button variant="danger" style={{ marginTop: 12 }} onClick={() => void logout()}>
        Выйти с этого устройства
      </Button>
    </section>
  )
}
