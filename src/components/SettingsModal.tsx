import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useBoard } from '../store'
import { getDataRepoConfig, getNotifyOn, getSoundOn, getToken, setDataRepoConfig, setNotifyOn, setSoundOn } from '../config'
import { playTaskChime } from '../sound'
import { notifyPermission, notifyTest, requestNotifyPermission } from '../notify'
import type { NotifyPermission } from '../notify'
import { saveEncryptedToken } from '../auth'
import { imageFileToAvatar, imageFileToIcon, MEMBER_COLORS } from '../utils'
import { IcoCamera, IcoChevronRight, IcoClose, IcoPlus, IcoX } from '../icons'
import type { Member, Project } from '../types'
import { Avatar } from './Avatar'
import { SheetGrabber } from './SheetGrabber'
import './settings.css'

/** Модальное окно настроек: участники, идентификация, хранилище данных, аккаунт */
export function SettingsModal({ onClose, onLogout }: { onClose: () => void; onLogout: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-label="Настройки">
        <SheetGrabber onClose={onClose} />
        <header className="settings-header">
          <h2>Настройки</h2>
          <button className="cm-close" onClick={onClose} title="Закрыть" aria-label="Закрыть">
            <IcoX size={22} />
          </button>
        </header>

        <div className="settings-body">
          <MembersSection />
          <ProjectsSection />
          <IdentitySection />
          <NotificationsSection />
          <DataSection />
          <AccountSection onLogout={onLogout} />
        </div>
      </div>
    </div>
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
      alert('Не удалось загрузить изображение. Попробуйте другой файл.')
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

  const archive = () => {
    const extra = isYou ? '\n\nВы архивируете себя — после этого приложение снова спросит, кто вы.' : ''
    const ok = confirm(
      `Архивировать участника «${member.name}»?\n\n` +
        `Он скроется из списков и назначений, но история — карточки, чек-листы и вложения — останется.${extra}`
    )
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
          <button className="btn btn-ghost btn-sm settings-member-archive" onClick={archive}>
            Архивировать
          </button>
        </div>
        <div className="settings-member-row2">
          <label className="settings-nick" title="Ник в Telegram — бот подставит его в уведомления, чтобы упоминать участника">
            <span>Telegram</span>
            <input
              className="input settings-nick-input"
              value={member.tgUsername ?? ''}
              placeholder="@ник"
              onChange={(e) => {
                const v = e.target.value.trim()
                store.updateMember(member.id, { tgUsername: v || undefined })
              }}
            />
          </label>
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

function AddMemberForm() {
  const store = useBoard()
  const [name, setName] = useState('')
  const [color, setColor] = useState(MEMBER_COLORS[store.members.length % MEMBER_COLORS.length])

  const add = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    store.addMember(trimmed, color)
    setName('')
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
        <button className="btn btn-primary" onClick={add} disabled={!name.trim()}>
          Добавить
        </button>
      </div>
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

// ---------- Проекты ----------

function ProjectsSection() {
  const store = useBoard()
  const projects = store.allProjects
  return (
    <section className="settings-section">
      <h3 className="field-label settings-section-title">Проекты</h3>
      <p className="muted settings-hint" style={{ marginBottom: 12 }}>
        Проекты — это табы-логотипы в шапке для фильтра задач. У каждого загрузите иконку
        (можно SVG), задайте название и, при желании, ID Telegram-группы — бот шлёт туда
        отчёты по задачам этого проекта (задачи без проекта попадают во все группы). Таб
        «Все» есть всегда. Проектов можно добавить сколько нужно. В строке «Доступ»
        отметьте, кто входит в проект: если отмечен хотя бы один участник, таб проекта и
        его задачи видят только отмеченные; если никто не отмечен — видят все.
      </p>
      <div className="settings-projects">
        {projects.length === 0 ? (
          <p className="muted settings-hint" style={{ margin: 0 }}>
            Проектов пока нет — добавьте первый кнопкой ниже.
          </p>
        ) : (
          projects.map((p) => <ProjectRow key={p.id} project={p} />)
        )}
      </div>
      <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => store.addProject()}>
        <IcoPlus size={16} /> Добавить проект
      </button>
    </section>
  )
}

function ProjectRow({ project }: { project: Project }) {
  const store = useBoard()
  const fileRef = useRef<HTMLInputElement>(null)
  const placeholder = 'Название проекта'
  const name = project.name ?? ''

  const pickIcon = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = '' // позволяем выбрать тот же файл снова
    if (!f) return
    try {
      const icon = await imageFileToIcon(f)
      store.updateProject(project.id, { icon })
    } catch {
      alert('Не удалось загрузить иконку. Попробуйте другой файл (SVG или PNG).')
    }
  }

  const remove = () => {
    const nm = name.trim() || 'без названия'
    if (
      confirm(
        `Удалить проект «${nm}»?\n\nОн исчезнет из табов и фильтра, а задачи с этим проектом станут «без проекта».`
      )
    ) {
      store.deleteProject(project.id)
    }
  }

  return (
    <div className="settings-project">
      <span className="settings-avatar-wrap">
        <button
          type="button"
          className="settings-project-iconbtn"
          onClick={() => fileRef.current?.click()}
          title="Загрузить иконку проекта"
          aria-label={`Загрузить иконку для «${name || placeholder}»`}
        >
          {project.icon ? (
            <img className="settings-project-icon" src={project.icon} alt="" />
          ) : (
            <span className="settings-project-ph" aria-hidden>
              {name.trim() ? name.trim().charAt(0).toUpperCase() : 'П'}
            </span>
          )}
          <span className="settings-avatar-cam" aria-hidden>
            <IcoCamera size={16} />
          </span>
        </button>
        {project.icon && (
          <button
            type="button"
            className="settings-avatar-remove"
            onClick={() => store.updateProject(project.id, { icon: undefined })}
            title="Убрать иконку"
            aria-label="Убрать иконку"
          >
            <IcoClose size={13} color="currentColor" />
          </button>
        )}
        <input ref={fileRef} type="file" accept=".svg,image/svg+xml,image/*" hidden onChange={pickIcon} />
      </span>
      <div className="settings-project-fields">
        <input
          className="input settings-project-name"
          value={name}
          placeholder={placeholder}
          onChange={(e) => store.updateProject(project.id, { name: e.target.value })}
        />
        <label
          className="settings-project-tg"
          title="ID Telegram-группы проекта — туда бот шлёт отчёты по задачам этого проекта (и по задачам без проекта)"
        >
          <span>Telegram-группа</span>
          <input
            className="input settings-project-tg-input"
            value={project.tgGroupId ?? ''}
            placeholder="ID группы, например -1001234567890"
            inputMode="numeric"
            onChange={(e) => store.updateProject(project.id, { tgGroupId: e.target.value })}
          />
        </label>
        <div
          className="settings-project-access"
          title="Кто входит в проект. Отмечен хотя бы один — таб и задачи проекта видят только отмеченные участники. Никто не отмечен — видят все."
        >
          <span>Доступ</span>
          <div className="settings-project-access-list">
            {store.members.map((m) => {
              const on = (project.memberIds ?? []).includes(m.id)
              return (
                <button
                  key={m.id}
                  type="button"
                  className={'settings-project-member' + (on ? ' on' : '')}
                  onClick={() => {
                    const cur = project.memberIds ?? []
                    const next = on ? cur.filter((x) => x !== m.id) : [...cur, m.id]
                    store.updateProject(project.id, { memberIds: next })
                  }}
                  title={`${m.name} — ${on ? 'входит в проект (нажмите, чтобы убрать)' : 'не входит (нажмите, чтобы добавить)'}`}
                  aria-pressed={on}
                >
                  <Avatar member={m} size="sm" />
                </button>
              )
            })}
            <span className="muted settings-project-access-hint">
              {(project.memberIds ?? []).length ? 'видят только отмеченные' : 'видят все'}
            </span>
          </div>
        </div>
      </div>
      <button
        type="button"
        className="icon-btn settings-project-del"
        onClick={remove}
        title="Удалить проект"
        aria-label={`Удалить проект «${name || placeholder}»`}
      >
        <IcoClose size={16} />
      </button>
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
    if (!on) return
    const p = await requestNotifyPermission() // клик — жест: браузер покажет запрос разрешения
    setPermission(p)
    if (p === 'granted') notifyTest()
  }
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
        <span>Всплывающие уведомления</span>
      </label>
      <p className="settings-hint">
        Пока приложение открыто в браузере (можно в фоновой вкладке), в момент начала вашей задачи или
        встречи со временем прозвучит сигнал и появится уведомление.
        {permission === 'denied' &&
          ' Браузер запретил уведомления для этого сайта — разрешите их в настройках сайта (значок слева от адреса) и обновите страницу.'}
        {permission === 'unsupported' && ' Этот браузер не поддерживает всплывающие уведомления.'}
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
      <button className="btn btn-sm" onClick={() => void refresh()} disabled={refreshing}>
        {refreshing && <span className="spinner settings-btn-spinner" />}
        {refreshing ? 'Обновляем…' : 'Обновить с сервера'}
      </button>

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
              <button className="btn btn-primary btn-sm" onClick={() => void saveAndReload()} disabled={!canSave}>
                Сохранить и перезагрузить
              </button>
              <button className="btn btn-sm" onClick={() => void resetAndReload()}>
                Вернуть по умолчанию
              </button>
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

  const changePassword = async () => {
    if (!token) return
    if (p1.length < 8) return setErr('Пароль слишком короткий — минимум 8 символов.')
    if (p1 !== p2) return setErr('Пароли не совпадают.')
    setBusy(true)
    setErr(null)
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

  const logout = () => {
    const ok = confirm('Выйти?\n\nНа этом устройстве потребуется снова ввести пароль. Данные останутся на месте.')
    if (ok) onLogout()
  }

  return (
    <section className="settings-section">
      <h3 className="field-label settings-section-title">Пароль и вход</h3>
      {token ? (
        <>
          <p className="settings-hint" style={{ marginTop: 0 }}>
            Сменить пароль для входа (например, если ушёл кто-то из команды):
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input className="input" style={{ flex: 1, minWidth: 140 }} type="password" placeholder="новый пароль" value={p1} onChange={(e) => setP1(e.target.value)} />
            <input className="input" style={{ flex: 1, minWidth: 140 }} type="password" placeholder="повторите" value={p2} onChange={(e) => setP2(e.target.value)} />
            <button className="btn" onClick={() => void changePassword()} disabled={busy || !p1 || !p2}>
              {busy && <span className="spinner settings-btn-spinner" />}
              {busy ? 'Сохраняем…' : 'Сменить пароль'}
            </button>
          </div>
          {msg && <p className="settings-hint" style={{ color: 'var(--ok)' }}>{msg}</p>}
          {err && <p className="settings-hint" style={{ color: 'var(--danger)' }}>{err}</p>}
        </>
      ) : (
        <p className="settings-hint" style={{ marginTop: 0 }}>Смена пароля недоступна в этом режиме.</p>
      )}
      <button className="btn btn-danger" style={{ marginTop: 12 }} onClick={logout}>
        Выйти с этого устройства
      </button>
    </section>
  )
}
