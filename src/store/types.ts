// Публичный интерфейс хранилища, разбитый по сущностям.

import type { AppNotification, Attachment, AutomationRule, DueRule, BoardData, BoardLabel, Card, CardKind, ChecklistItem, Column, CustomBoard, FocusLive, FocusSession, ID, Member, Mirror, Note, RecurrenceRule, Series } from '../types'
import type { SyncStatus } from './syncEngine'

export interface SeriesInput {
  title: string
  description?: string
  assigneeIds: ID[]
  rule: RecurrenceRule
  kind?: CardKind
  meetingUrl?: string
  /** Цвет в календаре (ключ CAL_COLORS); не передан — без цвета */
  color?: string
  /** Доска серии. Не передан при создании — первая видимая доска. */
  boardId?: ID
  start?: string
  durationMin?: number
  /** Пункты чек-листа (без отметок). Не передан — чек-лист серии не меняется. */
  checklist?: { id: ID; text: string }[]
}

/** Элемент этапа доски: задача или её зеркало (id элемента — id зеркала) */
export interface BoardItem {
  id: ID
  card: Card
  mirror?: Mirror
}

/** Данные и служебное состояние: снимок, участники, видимые карточки */
export interface StoreCore {
  data: BoardData
  /** false — пока показана копия с устройства и сервер ещё не ответил */
  fresh: boolean
  status: SyncStatus
  lastSyncAt: number | null
  lastError: string | null
  members: Member[] // без архивных
  /** Участники с доступом к доске (у открытой доски — все); только их можно ставить ответственными */
  membersOfBoard(boardId: ID | undefined): Member[]
  /** Участники видимых текущему участнику досок */
  visibleMembers: Member[]
  /** Колонки всех видимых досок (без удалённых) */
  columns: Column[]
  /** Карточка по id; карточки закрытых для текущего участника досок не возвращаются */
  card(id: ID): Card | undefined
  cardsInColumn(columnId: ID): Card[]
  /** Содержимое этапа на доске: свои задачи и зеркала задач других досок, по порядку */
  boardItems(columnId: ID): BoardItem[]
  /** Живые карточки, ВИДИМЫЕ текущему участнику (задачи закрытых досок скрыты) */
  liveCards(): Card[]
  /** Все живые карточки без фильтра доступа — для системных вещей (публикация таймлайна) */
  allLiveCards(): Card[]
  /** Задачи в архиве (видимые текущему участнику), свежие сверху */
  archivedCards(): Card[]
  /** Корзина: удалённые задачи, которые ещё можно восстановить; свежие сверху */
  trashedCards(): Card[]
  identity: Member | null
  setIdentity(id: ID | null): void
  flush(): Promise<void>
  refresh(): Promise<void>
}

/** Участники */
export interface MemberActions {
  addMember(name: string, color: string, email?: string): Member
  updateMember(id: ID, patch: Partial<Pick<Member, 'name' | 'color' | 'sleepUntil' | 'avatar' | 'filters' | 'email' | 'starredBoards' | 'digest' | 'focus' | 'activityZones'>>): void
  archiveMember(id: ID): void
}

/** Доски: у каждой свои этапы (колонки) и задачи; доступ — создатель и отмеченные участники */
export interface BoardActions {
  /** Доски, видимые текущему участнику (пустой memberIds — видна всем) */
  boards: CustomBoard[]
  /** Все доски без фильтра доступа — для настроек владельца */
  allBoards: CustomBoard[]
  /** Создать или изменить метку доски */
  saveBoardLabel(boardId: ID, label: BoardLabel): void
  /** Удалить метку доски (и снять её с задач) */
  removeBoardLabel(boardId: ID, labelId: ID): void
  /** Поставить/снять метку задаче */
  toggleCardLabel(cardId: ID, labelId: ID): void
  /** Создать доску с этапами по умолчанию (создатель — текущий участник); возвращает её id */
  addBoard(init: { name: string; icon?: string; memberIds: ID[] }): ID
  updateBoard(id: ID, patch: { name?: string; icon?: string | undefined; memberIds?: ID[]; automations?: AutomationRule[]; dueRules?: DueRule[]; labels?: BoardLabel[]; autoArchiveDays?: number }): void
  /** Копия доски: этапы, фон, иконка и участники; название с припиской «копия»; без задач. Возвращает id */
  duplicateBoard(id: ID): ID | undefined
  /** Удалить доску вместе с её колонками и задачами */
  deleteBoard(id: ID): void
  /** Фон доски (id пресета) по ключу доски (см. boardBgKey) */
  boardBackground(key: string): string | undefined
  setBoardBackground(key: string, bg: string): void
  /** Доска задачи (для аватарки на карточке в календаре, матрице…) */
  tagOf(card: Card): CustomBoard | undefined
}

/** Этапы (колонки) доски */
export interface ColumnActions {
  /** Этапы доски по порядку */
  columnsOf(boardId: ID): Column[]
  /** Новый этап — перед крайним правым («Готово»); возвращает его id */
  addColumn(boardId: ID, title: string): ID
  renameColumn(id: ID, title: string): void
  /** Сдвинуть этап влево (-1) или вправо (+1) среди этапов своей доски */
  moveColumn(id: ID, dir: -1 | 1): void
  /** Удалить этап вместе с его задачами */
  deleteColumn(id: ID): void
  setColumnColor(id: ID, color: string | undefined): void
  /** Разовая сортировка карточек колонки (порядок сохраняется в cardIds) */
  sortColumn(id: ID, by: 'due' | 'created'): void
}

/** Карточки: поля, чек-лист, комментарии, календарь, зависимости, вложения */
export interface CardActions {
  /** Новая карточка в колонке (доска — доска колонки) */
  addCard(columnId: ID, title: string): ID
  /** Копия задачи рядом с исходной (без комментариев, вложений и истории). Возвращает id копии. */
  copyCard(id: ID): ID | undefined
  updateCard(id: ID, patch: Partial<Omit<Card, 'id' | 'createdAt' | 'updatedAt' | 'attachments'>>): void
  /** Удалить в корзину: 30 дней задачу можно восстановить (пустой черновик — сразу насовсем) */
  deleteCard(id: ID): void
  /** Вернуть задачу из корзины на её доску */
  restoreCard(id: ID): void
  /** Удалить из корзины насовсем; 'all' — очистить корзину (то, что видно участнику) */
  purgeTrash(ids: ID[] | 'all'): void
  /** Убрать задачу в архив (с доски и из календаря) / вернуть из архива */
  archiveCard(id: ID): void
  unarchiveCard(id: ID): void
  /** Все выполненные задачи этапа — в архив; возвращает, сколько убрано */
  archiveDoneInColumn(columnId: ID): number
  /** Автоархив: выполненные задачи, пролежавшие в «Готово» дольше срока доски (вызывается при загрузке) */
  autoArchive(): void
  moveCard(id: ID, toColumnId: ID, toIndex: number): void
  /** Перенести задачу на другую доску: в этап с тем же названием, иначе в первый */
  moveCardToBoard(id: ID, boardId: ID): void
  /** Отметить выполненной/невыполненной (колонка не меняется) */
  setCardDone(id: ID, done: boolean): void
  addChecklistItem(cardId: ID, text: string): void
  /** assigneeId / date: null — снять ответственного / срок подзадачи */
  updateChecklistItem(cardId: ID, itemId: ID, patch: { text?: string; done?: boolean; assigneeId?: ID | null; date?: string | null }): void
  removeChecklistItem(cardId: ID, itemId: ID): void
  /** replyToId — ответ на комментарий: автору придёт уведомление */
  addComment(cardId: ID, html: string, replyToId?: ID): void
  updateComment(cardId: ID, commentId: ID, html: string): void
  removeComment(cardId: ID, commentId: ID): void
  scheduleCard(id: ID, date: string | null, start?: string | null, durationMin?: number): void
  /** Многодневная задача: диапазон [startKey, endKey]. Если endKey > startKey — тянется
   *  на несколько дней (без времени); иначе — обычный однодневный «весь день». */
  setCardSpan(id: ID, startKey: string, endKey: string): void
  /** Добавить зависимость: blockerId блокирует blockedId (blockedId ждёт blockerId).
   *  Игнорирует дубли, само-ссылку и рёбра, образующие цикл. */
  addDependency(blockerId: ID, blockedId: ID): void
  /** Убрать зависимость blockerId → blockedId. */
  removeDependency(blockerId: ID, blockedId: ID): void
  /** meta — для картинки в тексте: заранее выданный id, миниатюра и размеры */
  uploadAttachment(cardId: ID, file: File, meta?: { id: string; thumb?: string; w?: number; h?: number }): Promise<void>
  removeAttachment(cardId: ID, attId: ID): Promise<void>
  downloadAttachment(att: Attachment): Promise<void>
  /** Содержимое вложения (для показа картинок) */
  attachmentBlob(att: Attachment): Promise<Blob>
}

/** Повторяющиеся задачи и встречи */
export interface SeriesActions {
  series: Series[]
  seriesById(id: ID): Series | undefined
  /** Живые экземпляры повторяющихся задач (карточки со seriesId) */
  recurringCards(): Card[]
  addSeries(input: SeriesInput): void
  updateSeries(id: ID, input: SeriesInput): void
  deleteSeries(id: ID): void
  /** Сделать встречу повторяющейся (или изменить правило) — генерирует будущие экземпляры */
  applyMeetingRecurrence(cardId: ID, rule: RecurrenceRule): void
  /** Отключить повторение у встречи: убрать серию и будущие экземпляры, текущую оставить */
  stopMeetingRecurrence(cardId: ID): void
  /** Пополнить будущие экземпляры повторяющихся встреч (вызывается при загрузке) */
  topUpMeetings(): void
}

/** Заметки */
export interface NoteActions {
  /** Живые заметки, ВИДИМЫЕ текущему участнику (заметки закрытых для него досок
   *  скрыты): закреплённые сверху, дальше — по дате изменения (новые выше) */
  notes: Note[]
  note(id: ID): Note | undefined
  /** Новая заметка; boardId — сразу отнести к доске */
  addNote(boardId?: ID): ID
  /** boardId: null — снять доску (заметка становится личной) */
  updateNote(id: ID, patch: { title?: string; md?: string; boardId?: ID | null; tags?: string[] }): void
  /** Перевести старые HTML-заметки в Markdown (конвертер передаёт раздел «Заметки») */
  migrateNotesToMarkdown(convert: (html: string) => string): void
  /** Перевести старые HTML-описания задач, серий и комментарии в Markdown */
  migrateTextToMarkdown(convert: (html: string) => string): void
  setNotePinned(id: ID, pinned: boolean): void
  /** Удалить заметку (надгробие) вместе с файлами вложений */
  deleteNote(id: ID): void
  /** Загрузить файл и добавить в заметку. meta.id — заранее выбранный id (узел в тексте уже вставлен). */
  uploadNoteAttachment(noteId: ID, file: File, meta: { id: ID; thumb?: string; w?: number; h?: number }): Promise<void>
  /** Уход из заметки: пустую удаляем, а вложения, убранные из текста, стираем вместе с файлами */
  cleanupNote(id: ID): void
  /** Видимые заметки, прикреплённые к задаче (встрече), — в порядке прикрепления */
  notesForCard(cardId: ID): Note[]
  /** Задачи (видимые), к которым прикреплена заметка */
  cardsForNote(noteId: ID): Card[]
  /** Прикрепить заметку к задаче / открепить (сама заметка остаётся в «Заметках») */
  linkNote(noteId: ID, cardId: ID): void
  unlinkNote(noteId: ID, cardId: ID): void
}

/** Уведомления текущего участника */
export interface NotificationActions {
  /** Уведомления мне, новые сверху */
  notifications: AppNotification[]
  unreadCount: number
  isRead(n: AppNotification): boolean
  markNotificationsRead(ids: ID[] | 'all'): void
  /** Сколько непрочитанных уведомлений по задаче (красная метка на карточке) */
  unreadForCard(cardId: ID): number
  /** Открыли задачу — её уведомления прочитаны */
  markCardNotificationsRead(cardId: ID): void
}

/** Фокус-таймер: записанные отрезки работы текущего участника */
export interface FocusActions {
  /** Мои отрезки фокуса, новые сверху */
  focusSessions: FocusSession[]
  /** Записать отрезок (id задаёт таймер — повтор с тем же id не создаёт дубль) */
  addFocusSession(s: Omit<FocusSession, 'memberId' | 'updatedAt' | 'title'>): void
  deleteFocusSession(id: ID): void
  /** Мой идущий таймер из общих данных (его могло изменить другое моё устройство) */
  focusLive: FocusLive | undefined
  /** Сохранить состояние моего таймера для других устройств */
  setFocusLive(live: Omit<FocusLive, 'updatedAt'>): void
  /** Сколько времени и помидоров ушло на задачу (у всех участников) */
  focusOfCard(cardId: ID): { minutes: number; pomos: number }
}

export interface BoardStore
  extends StoreCore,
    FocusActions,
    MemberActions,
    BoardActions,
    ColumnActions,
    CardActions,
    SeriesActions,
    NoteActions,
    NotificationActions {}
