// Модель данных доски. Всё хранится одним JSON-файлом (board.json)
// в отдельной ветке репозитория GitHub.

export type ID = string

/** Промежуток дня: start/end — минуты от полуночи (end до 1440) */
export interface ActivityZone {
  start: number
  end: number
  /** focus — продуктивное время (рабочие задачи); low — непродуктивное (встречи) */
  kind: 'focus' | 'low'
}

export interface Member {
  id: ID
  name: string
  color: string // hex, например "#7c5cff"
  /** Почта для входа (письмо со ссылкой и кодом). Нет — участник войти не может. */
  email?: string
  /** Аватарка: сжатая картинка data-URL (квадрат ~96px). Нет — показываем инициалы. */
  avatar?: string
  /** Устарело: «спит до» (серая зона в календаре) убрано; поле осталось в старых данных */
  sleepUntil?: number
  /** Сохранённые фильтры этого участника (восстанавливаются при входе на любом устройстве).
   *  Пустой список / нет поля — «все». */
  filters?: { members?: ID[]; boards?: ID[] }
  /** Отмеченные звёздочкой доски (в окне выбора доски — сверху) */
  starredBoards?: ID[]
  /** Утренняя сводка в 9:00 (сегодня, просрочено, встречи): push — по умолчанию
   *  включён (если на устройстве включены системные уведомления), письмо — выключено. */
  digest?: { push?: boolean; email?: boolean }
  /** Настройки фокус-таймера (раздел «Фокус»); нет поля — значения по умолчанию */
  focus?: FocusSettings
  /** Зоны активности: когда продуктивен (рабочие задачи), а когда — для встреч.
   *  Полоска у шкалы времени в календаре. */
  activityZones?: ActivityZone[]
  archived?: boolean
  createdAt: string // ISO
  updatedAt: string
}

export interface ChecklistItem {
  id: ID
  text: string
  done: boolean
  /** Подзадача: ответственный за пункт (участник доски задачи) */
  assigneeId?: ID
  /** Подзадача: срок пункта YYYY-MM-DD — пункт виден в календаре и в утренней сводке */
  date?: string
  /** Для слияния правок двух участников на уровне пункта (LWW). Может
   *  отсутствовать у пунктов, созданных ранними версиями — тогда «самый старый». */
  updatedAt?: string
}

export interface Attachment {
  id: ID
  name: string
  path: string // путь файла в ветке данных
  size: number
  mime: string
  uploadedAt: string
  uploadedBy?: ID
  /** Крошечное превью картинки (data-URL JPEG ~96px) — для списка заметок, без скачивания файла. */
  thumb?: string
  /** Размеры картинки в пикселях — чтобы заранее занять место под неё в тексте заметки. */
  w?: number
  h?: number
}

/** Кто сделал действие за участника: 'claude' — ИИ-ассистент через MCP
 *  (actorId/authorId — участник, от имени которого он работает) */
export type Via = 'claude'

/** Комментарий к задаче. HTML из редактора (санитизируется при выводе). */
export interface Comment {
  id: ID
  /** Автор — id участника. Может отсутствовать, если участник неизвестен. */
  authorId?: ID
  /** Имя автора на момент написания (fallback, если участника удалили). */
  authorName: string
  /** Текст — Markdown. Упоминание: [@Имя](mention:<id>) */
  md?: string
  /** Текст старых версий (HTML) — переводится в md */
  html?: string
  createdAt: string
  updatedAt: string
  /** Проставляется, если комментарий редактировали после создания. */
  editedAt?: string
  /** Написал ИИ-ассистент от имени автора */
  via?: Via
  /** Ответ на комментарий: на чей и кусок его текста */
  replyTo?: { id: ID; authorId?: ID; authorName: string; excerpt: string }
  /** Надгробие для синхронизации удалений. */
  deleted?: boolean
}

/** Вид записи в истории задачи */
export type CardEventKind =
  | 'created'
  | 'stage'
  | 'done'
  | 'undone'
  | 'joined'
  | 'left'
  | 'assigned'
  | 'unassigned'
  | 'date'
  | 'title'
  | 'description'
  | 'board'
  | 'attachment'
  | 'labels'
  | 'kind'
  | 'archived'
  | 'unarchived'
  | 'restored'

/** Запись истории задачи: кто, что и когда сделал (показывается рядом с комментариями) */
export interface CardEvent {
  id: ID
  kind: CardEventKind
  actorId?: ID
  /** Кого касается (назначили/сняли участника) */
  memberId?: ID
  /** Подробность: «Запланировано → Нужно сделать», новый срок, имя файла… */
  text?: string
  /** Сделал ИИ-ассистент от имени actorId */
  via?: Via
  at: string
}

/** Метка доски (как в Trello): цвет и необязательное название */
export interface BoardLabel {
  id: ID
  name: string
  /** Ключ цвета из LABEL_COLORS */
  color: string
}

/** Тип карточки: обычная задача, встреча (со ссылкой на созвон) или блок —
 *  личное занятое время в календаре (сон, спорт…): только название и описание. */
export type CardKind = 'task' | 'meeting' | 'block'

// ---------- Повторяющиеся (регулярные) задачи ----------

export type RecurFreq = 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface RecurrenceRule {
  freq: RecurFreq
  /** для weekly: дни недели по Date.getDay() — 0=Вс … 6=Сб */
  weekdays?: number[]
  /** для monthly: числа месяца 1..31 */
  monthdays?: number[]
  /** для yearly: месяц 1..12 */
  month?: number
  /** для yearly: число месяца 1..31 (если такого дня в месяце нет — последний день) */
  day?: number
}

/** Шаблон повторяющейся задачи или встречи. Экземпляры — обычные Card со seriesId. */
export interface Series {
  id: ID
  title: string
  description: string
  assigneeIds: ID[]
  rule: RecurrenceRule
  /** Доска серии (наследуется экземплярами) */
  boardId: ID
  /** Автор серии (наследуется экземплярами) */
  createdBy?: ID
  /** 'meeting' — повторяющаяся встреча; отсутствует/'task' — регулярная задача */
  kind?: CardKind
  /** Ссылка на созвон (только у встреч) */
  meetingUrl?: string
  /** Цвет в календаре (наследуется экземплярами) — ключ из CAL_COLORS */
  color?: string
  /** время 'HH:MM' (необязательно). Если задано — экземпляры попадают в сетку календаря */
  start?: string
  durationMin?: number
  /** Даты-исключения (YYYY-MM-DD): удалённые по одному экземпляры не пересоздаём */
  exdates?: string[]
  /** Чек-лист регулярной задачи (шаблон, отметки всегда сняты). Пункты общие у серии
   *  и её экземпляров, а галочки у каждого повторения свои. Нет поля — старая серия,
   *  чек-лист ещё не перенесён из экземпляра. */
  checklist?: ChecklistItem[]
  deleted?: boolean
  createdAt: string
  updatedAt: string
}

export interface Card {
  id: ID
  title: string
  /** 'meeting' — встреча; 'block' — событие (пробуждение, обед…: личное, без выполнения; раньше «блок времени»); отсутствует/'task' — обычная задача */
  kind?: CardKind
  /** Ссылка на созвон (только у встреч) */
  meetingUrl?: string
  /** Цвет в календаре: ключ из CAL_COLORS (src/calendarColors.ts). Нет — цвет по умолчанию */
  color?: string
  /** Доска (id из BoardData.boards), на которой лежит задача. Видимость задачи — как у доски. */
  boardId: ID
  /** Если задан — это экземпляр повторяющейся задачи (серии) */
  seriesId?: ID
  /** Кто создал задачу (id участника) */
  createdBy?: ID
  /** Зависимости (Гант): id задач, которые должны быть выполнены ДО этой —
   *  её «предшественники». Пока они не готовы, задача считается заблокированной.
   *  Кого блокирует сама эта задача — вычисляется перебором (обратные ссылки). */
  blockedBy?: ID[]
  /** HTML из редактора (санитизируется при выводе) */
  description: string
  columnId: ID
  assigneeIds: ID[]
  checklist: ChecklistItem[]
  attachments: Attachment[]
  /** id удалённых вложений — «надгробия» для слияния версий: без них вложение,
   *  ещё лежащее в чужой (или серверной) версии, возвращалось бы после удаления. */
  removedAttachmentIds?: ID[]
  /** Комментарии к задаче (может отсутствовать в старых данных) */
  comments?: Comment[]
  /** История действий с задачей (новые — в конце) */
  history?: CardEvent[]
  /** Метки доски задачи (id из CustomBoard.labels) */
  labelIds?: ID[]
  /** Дата в формате YYYY-MM-DD (локальная). Если нет — карточка не видна в календаре.
   *  Для многодневной задачи — дата НАЧАЛА диапазона. */
  date?: string
  /** Дата окончания YYYY-MM-DD (только для многодневных задач; > date). Если задана —
   *  задача «тянется» с date по endDate (без конкретного времени). */
  endDate?: string
  /** Время начала HH:MM. Если нет при заданной дате — задача «на весь день» (в шапке календаря) */
  start?: string
  /** Длительность в минутах (по умолчанию 60, когда задано start) */
  durationMin?: number
  done?: boolean
  /** Оценка: сколько помидоров (отрезков фокуса) нужно на задачу */
  estPomos?: number
  /** В архиве с этого момента (ISO): задача снята с доски и из календаря, но
   *  открывается из окна «Архив» и поиска; вернуть можно в любой момент. */
  archivedAt?: string
  /** Надгробие для синхронизации удалений */
  deleted?: boolean
  /** Удалена в корзину (ISO): содержимое надгробия хранится TRASH_TTL дней —
   *  всё это время задачу можно восстановить. Нет поля — удалена насовсем. */
  trashedAt?: string
  /** Кто удалил в корзину */
  trashedBy?: ID
  createdAt: string
  updatedAt: string
}

export interface Column {
  id: ID
  title: string
  /** Порядок карточек в колонке — источник истины для расположения */
  cardIds: ID[]
  /** Цвет колонки (hex) — тонирует подложку списка. Нет — серая. */
  color?: string
  /** Доска колонки: у каждой доски свой набор этапов. Порядок — как в BoardData.columns. */
  boardId: ID
  deleted?: boolean
  createdAt: string
  updatedAt: string
}

/**
 * Доска: свои этапы (колонки) и задачи. Создать может любой участник; видят доску
 * и её задачи создатель и отмеченные участники (memberIds). Пусто/нет — видят все.
 */
export interface CustomBoard {
  id: ID
  name: string
  /** Аватарка доски: data-URL. Нет — заглушка с буквой. */
  icon?: string
  /** Кто видит доску и её задачи. Пусто/нет — все. */
  memberIds?: ID[]
  /** Кто создал доску */
  createdBy?: ID
  /** Правила автоматизации: какие задачи других досок показывать здесь зеркалами */
  automations?: AutomationRule[]
  /** Правила по сроку: задача получила срок — переезжает в нужный этап */
  dueRules?: DueRule[]
  /** Метки задач этой доски */
  labels?: BoardLabel[]
  /** Через сколько дней выполненные задачи из «Готово» уходят в архив.
   *  Нет поля — 30 дней; 0 — не архивировать. */
  autoArchiveDays?: number
  deleted?: boolean
  createdAt: string
  updatedAt: string
}

/**
 * Правило по сроку: задаче этой доски поставили срок (или изменили его), а она лежит
 * в одном из этапов `fromColumnIds` — задача переезжает в этап `to`. Задачи из других
 * этапов (дальше по воронке) не двигаются.
 */
export interface DueRule {
  id: ID
  enabled: boolean
  fromColumnIds: ID[]
  to: ID
  /** Срабатывать, только если у срока указано время */
  requireTime?: boolean
}

/** Особый «этап» источника в правиле: задача отмечена выполненной (галочка) */
export const DONE_STAGE = '__done__'

/**
 * Правило автоматизации доски: задачи других досок, где исполнитель — assigneeId,
 * появляются на этой доске зеркалами. Этап зеркала задают соответствия этапов:
 * задача попала в этап источника `from` (по названию, без учёта регистра; DONE_STAGE —
 * отмечена выполненной) → зеркало переносится в этап этой доски `to`.
 */
export interface AutomationRule {
  id: ID
  /** Выключенное правило ничего не делает (уже созданные зеркала остаются) */
  enabled: boolean
  /** Доски-источники. Пусто — все доски, кроме этой. */
  sourceBoardIds: ID[]
  /** Чьи задачи: исполнитель */
  assigneeId: ID
  stages: { from: string; to: ID }[]
  /**
   * Обратные соответствия: зеркало перенесли в этап этой доски `from` → исходная
   * задача переезжает в этап своей доски с названием `to` (без учёта регистра).
   * Нет соответствия — исходная задача не двигается (кроме «Готово»: перенос зеркала
   * туда отмечает задачу выполненной и ставит её в «Готово» исходной доски).
   */
  back?: { from: ID; to: string }[]
  /** Условие перестало выполняться (сняли исполнителя или этап без соответствия):
   *  'remove' — убрать зеркало, 'keep' — оставить, где лежит */
  onUnmatch: 'remove' | 'keep'
}

/**
 * Зеркало задачи на другой доске (как в Trello): та же карточка, но лежит ещё и в
 * этапе этой доски. Положение зеркала в этапе — его id в Column.cardIds.
 * id детерминирован: `m:<доска>:<задача>` — у одной задачи на доске одно зеркало.
 */
export interface Mirror {
  id: ID
  cardId: ID
  boardId: ID
  columnId: ID
  /** Правило, создавшее зеркало */
  ruleId?: ID
  /** Ключ этапа источника при последней проверке — чтобы ловить переходы */
  srcKey?: string
  deleted?: boolean
  createdAt: string
  updatedAt: string
}

/**
 * Заметка (раздел «Заметки»): название + текст с форматированием. Файлы и
 * картинки вставляются прямо в текст (узел <div data-note-att="id">), а их
 * метаданные лежат в attachments.
 */
export interface Note {
  id: ID
  title: string
  /** Текст заметки — только Markdown. Вложение в тексте: ![имя](att:<id>) */
  md: string
  /** Текст старых версий (HTML) — при открытии раздела переводится в md и удаляется */
  html?: string
  attachments: Attachment[]
  /** id удалённых вложений — «надгробия» для слияния (как у карточек) */
  removedAttachmentIds?: ID[]
  /** Закреплена — показывается в самом верху списка */
  pinned?: boolean
  /** Доска заметки. Нет — личная заметка (видит только автор); есть — кому видна доска. */
  boardId?: ID
  /** Кто создал заметку */
  authorId?: ID
  /** Теги заметки (названия). Список всех тегов — объединение тегов видимых заметок. */
  tags?: string[]
  /** К каким задачам и встречам прикреплена заметка. Каждая связь — со своей
   *  отметкой времени (LWW по задаче), откреплённая — removed: надгробие для слияния. */
  cardLinks?: NoteCardLink[]
  /** Надгробие для синхронизации удалений */
  deleted?: boolean
  createdAt: string
  updatedAt: string
}

/** Связь заметки с задачей (встречей) */
export interface NoteCardLink {
  cardId: ID
  at: string
  removed?: boolean
}

/** Вид события в уведомлении */
export type NotifKind = 'reply' | 'assigned' | 'stage' | 'done' | 'comment' | 'mention' | 'description' | 'title' | 'date' | 'reminder' | 'subtask'

/**
 * Уведомление о событии в задаче. Создаёт его устройство того, кто сделал
 * изменение (SyncEngine.update), получатели — ответственные задачи и упомянутые
 * в комментарии (кроме автора изменения). Push по нему рассылает воркер.
 */
export interface AppNotification {
  id: ID
  cardId: ID
  kind: NotifKind
  /** Кто сделал изменение */
  actorId?: ID
  /** Сделал ИИ-ассистент от имени actorId */
  via?: Via
  recipientIds: ID[]
  /** Подробность: «В работе → Готово», текст комментария и т.п. */
  text?: string
  /** Как было до изменения (название, срок) — для «было … стало …» */
  from?: string
  /** Название задачи на момент события (если задачу потом удалят) */
  cardTitle: string
  /** Кто уже прочитал */
  readBy?: ID[]
  createdAt: string
  updatedAt: string
}

export interface BoardData {
  schemaVersion: 1
  members: Member[]
  columns: Column[]
  cards: Record<ID, Card>
  /** Шаблоны повторяющихся задач (может отсутствовать в старых данных) */
  series?: Record<ID, Series>
  /** Доски (может отсутствовать только в очень старых данных) */
  boards?: CustomBoard[]
  /** Фон доски (id пресета из boardBackgrounds.ts) по ключу 'b:<id доски>'. Общий для всех участников. */
  boardBackgrounds?: Record<string, { bg: string; updatedAt: string }>
  /** Заметки (может отсутствовать в старых данных) */
  notes?: Record<ID, Note>
  /** Зеркала задач на других досках (автоматизация) */
  mirrors?: Record<ID, Mirror>
  /** Уведомления о событиях в задачах (лента колокольчика и push) */
  notifications?: Record<ID, AppNotification>
  /** Отрезки фокуса (раздел «Фокус»): кто, над какой задачей и сколько работал */
  focus?: Record<ID, FocusSession>
  /** Идущий таймер каждого участника (ключ — id участника): чтобы его видели все
   *  устройства и воркер мог прислать сигнал, когда приложение закрыто */
  focusLive?: Record<ID, FocusLive>
  updatedAt: string
}

/** Идущий отрезок таймера */
export interface FocusRun {
  id: string
  phase: 'work' | 'break'
  mode: 'pomo' | 'free'
  /** Длинный перерыв */
  long?: boolean
  cardId?: ID
  /** Начало, мс */
  startedAt: number
  /** Плановая длина, мс (0 — секундомер) */
  duration: number
  pausedAt?: number
  /** Сколько суммарно простояли на паузе */
  pausedMs: number
  distractions: number
}

/** Состояние таймера участника, общее для его устройств */
export interface FocusLive {
  run: FocusRun | null
  /** Выбранная задача (когда таймер не идёт) */
  cardId?: ID
  mode: 'pomo' | 'free'
  /** Помидоров подряд в текущем круге (до длинного перерыва) и день круга */
  round: number
  roundDay: string
  /** Что предложить дальше, когда отрезок закончился без автозапуска */
  next?: 'work' | 'break'
  /** Когда состояние менялось последний раз, мс — побеждает более позднее */
  at: number
  updatedAt: string
}

/** Настройки фокус-таймера участника (минуты) */
export interface FocusSettings {
  /** Длина помидора (25) */
  work?: number
  /** Короткий перерыв (5) */
  short?: number
  /** Длинный перерыв (15) */
  long?: number
  /** Длинный перерыв — после каждого N-го помидора (4) */
  every?: number
  /** Цель: помидоров в день (8) */
  goal?: number
  /** Перерыв начинается сам после помидора (да) */
  autoBreak?: boolean
  /** Следующий помидор начинается сам после перерыва (нет) */
  autoWork?: boolean
  /** Звук в конце отрезка (да) */
  sound?: boolean
}

/** Один отрезок фокуса: завершённый помидор или остановленный раньше / секундомер */
export interface FocusSession {
  id: ID
  memberId: ID
  /** Задача, над которой работали (нет — фокус без задачи) */
  cardId?: ID
  /** Название задачи на момент записи — на случай, если её потом удалят */
  title?: string
  /** Начало и конец, ISO */
  start: string
  end: string
  /** Чистое время работы в минутах (паузы не считаются) */
  minutes: number
  /** 'pomo' — обратный отсчёт, 'free' — секундомер */
  mode: 'pomo' | 'free'
  /** Помидор доведён до конца (идёт в счёт помидоров) */
  full?: boolean
  /** Сколько раз отвлеклись (записали мысль «на потом») */
  distractions?: number
  updatedAt: string
  deleted?: boolean
}
