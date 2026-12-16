// Иконки приложения.
// - Разделы (шапка на десктопе и нижнее меню на телефоне) — залитые двутональные
//   (BoldDuotone) из набора Solar: IcoNav*. Больше нигде их не используем.
// - Все остальные иконки — линейные из Lucide (https://lucide.dev/icons/).
import { memo } from 'react'
import type { ComponentType } from 'react'
import {
  Archive,
  ArchiveRestore,
  Keyboard,
  CalendarDays,
  GalleryHorizontalEnd,
  Video,
  Phone,
  MapPin,
  Mail,
  RefreshCw,
  CalendarSync,
  AlignLeft,
  ArrowUpDown,
  ArrowUpRight,
  Ban,
  Bell,
  Bold,
  Code,
  SquareCode,
  Minus,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleX,
  ClipboardList,
  Ellipsis,
  Eye,
  FileText,
  Heading2,
  CalendarClock,
  Image,
  SquareKanban,
  Clock,
  Copy,
  Zap,
  UserPlus,
  Palette,
  Inbox,
  Info,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Lock,
  MessageSquare,
  SquareCheck,
  Play,
  Pause,
  SkipForward,
  Flame,
  Coffee,
  Timer,
  NotebookPen,
  Paperclip,
  Pin,
  Plus,
  Quote,
  RemoveFormatting,
  Repeat,
  Rocket,
  Search,
  Settings,
  Square,
  SquarePen,
  Pencil,
  Star,
  Strikethrough,
  Trash2,
  TriangleAlert,
  Underline,
  Users,
  Wrench,
  X,
  ListFilter,
  Tag,
  Reply,
  CreditCard,
  History,
  Maximize2,
  Unlink,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { SOLAR } from './solarIcons'

export interface IconProps {
  size?: number | string
  color?: string
  strokeWidth?: number
  className?: string
  /** Заливка (для «закрашенной» звёздочки) */
  fill?: string
  'aria-hidden'?: boolean | 'true' | 'false'
}

// ---------- Разделы: Solar BoldDuotone ----------

/** Иконка Solar: залитая двутональная (BoldDuotone), цвет наследуется (currentColor).
 *  Разметка путей — из src/solarIcons.ts (генерируется scripts/gen-icons.mjs). */
function duotone(name: keyof typeof SOLAR): ComponentType<IconProps> {
  const html = { __html: SOLAR[name] }
  return memo(function SolarIcon({ size = 18, color = 'currentColor' }: IconProps) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" color={color} aria-hidden="true" dangerouslySetInnerHTML={html} />
    )
  })
}

export const IcoNavBoard = duotone('SliderVertical')
export const IcoNavCalendar = duotone('Calendar')
export const IcoNavRecurring = duotone('RepeatOneMinimalistic')
export const IcoNavNotes = duotone('Notebook')
export const IcoNavFocus = duotone('Stopwatch')

// ---------- Всё остальное: Lucide ----------

/** Иконка Lucide с нашим размером по умолчанию; цвет наследуется (currentColor).
 *  memo: пропсы — простые значения, перерисовывать SVG с теми же нечего. */
function lucide(Icon: LucideIcon, defaultSize = 18, defaultStroke = 2): ComponentType<IconProps> {
  return memo(function LucideIco({ size = defaultSize, color = 'currentColor', strokeWidth = defaultStroke, className, fill }: IconProps) {
    return <Icon size={size} color={color} strokeWidth={strokeWidth} className={className} fill={fill ?? 'none'} aria-hidden="true" />
  })
}

export const IcoBrand = lucide(ClipboardList)
export const IcoCalendar = lucide(Calendar)
export const IcoRecurring = lucide(Repeat)
export const IcoMeeting = lucide(Users)
export const IcoEvent = lucide(CalendarClock)
export const IcoCamera = lucide(Camera)
export const IcoClose = lucide(CircleX)
export const IcoCheck = lucide(Check)
export const IcoCheckCircle = lucide(CircleCheck)
export const IcoMenu = lucide(Ellipsis)
export const IcoChevronDown = lucide(ChevronDown)
export const IcoChevronLeft = lucide(ChevronLeft)
export const IcoChevronRight = lucide(ChevronRight)
export const IcoOpen = lucide(ArrowUpRight)
export const IcoTrash = lucide(Trash2)
export const IcoArchive = lucide(Archive)
export const IcoRestore = lucide(ArchiveRestore)
export const IcoKeyboard = lucide(Keyboard)
export const IcoCalendarDays = lucide(CalendarDays)
export const IcoSort = lucide(ArrowUpDown)
export const IcoSettings = lucide(Settings)
export const IcoPaperclip = lucide(Paperclip)
export const IcoDescription = lucide(AlignLeft)
export const IcoNone = lucide(Ban)
export const IcoSearch = lucide(Search)
export const IcoLaunch = lucide(Rocket)
export const IcoLink = lucide(Link)
export const IcoMirror = lucide(Copy)
export const IcoZap = lucide(Zap)
export const IcoComment = lucide(MessageSquare)
export const IcoNotes = lucide(NotebookPen)
export const IcoExpand = lucide(Maximize2)
export const IcoUnlink = lucide(Unlink)
export const IcoCompose = lucide(SquarePen)
export const IcoPencil = lucide(Pencil)
export const IcoPin = lucide(Pin)
export const IcoChecklist = lucide(ListChecks)
export const IcoCheckSquare = lucide(SquareCheck)
export const IcoGallery = lucide(Image)
export const IcoFile = lucide(FileText)
export const IcoPlus = lucide(Plus)
export const IcoBoards = lucide(SquareKanban)
export const IcoSwitchBoard = lucide(GalleryHorizontalEnd)
export const IcoClock = lucide(Clock)
export const IcoUserPlus = lucide(UserPlus)
export const IcoPalette = lucide(Palette)
export const IcoStar = lucide(Star)
export const IcoLock = lucide(Lock)
export const IcoBell = lucide(Bell)
export const IcoFilter = lucide(ListFilter)
export const IcoLabel = lucide(Tag)
export const IcoReply = lucide(Reply)
export const IcoCard = lucide(CreditCard)
export const IcoHistory = lucide(History)
export const IcoCopy = lucide(Copy)
export const IcoWarning = lucide(TriangleAlert)
export const IcoAlert = lucide(CircleAlert)
export const IcoX = lucide(X, 22)
export const IcoInfo = lucide(Info, 16)
export const IcoVideo = lucide(Video)
export const IcoPhone = lucide(Phone)
export const IcoMapPin = lucide(MapPin)
export const IcoMail = lucide(Mail)
export const IcoRefresh = lucide(RefreshCw)
export const IcoCalendarSync = lucide(CalendarSync)
export const IcoArrowLeft = lucide(ChevronLeft, 22, 2.5)
export const IcoArrowRight = lucide(ChevronRight, 22, 2.5)

// Панель форматирования текста
export const IcoBold = lucide(Bold, 16)
export const IcoItalic = lucide(Italic, 16)
export const IcoUnderline = lucide(Underline, 16)
export const IcoStrike = lucide(Strikethrough, 16)
export const IcoHeading = lucide(Heading2, 16)
export const IcoBullets = lucide(List, 16)
export const IcoNumbers = lucide(ListOrdered, 16)
export const IcoQuote = lucide(Quote, 16)
export const IcoCode = lucide(Code, 16)
export const IcoCodeBlock = lucide(SquareCode, 16)
export const IcoHr = lucide(Minus, 16)
export const IcoClearFormat = lucide(RemoveFormatting, 16)


// ---------- Фокус-таймер ----------
export const IcoPlay = lucide(Play)
export const IcoPause = lucide(Pause)
export const IcoStop = lucide(Square)
export const IcoSkip = lucide(SkipForward)
export const IcoMinus = lucide(Minus)
export const IcoFlame = lucide(Flame)
export const IcoCoffee = lucide(Coffee)
export const IcoTimer = lucide(Timer)

/** Помидор — счётчик отрезков фокуса. Цветной (не currentColor): узнаётся с первого взгляда;
 *  muted — серый контур для «ещё не сделанных». */
export const IcoTomato = memo(function IcoTomato({ size = 16, className, muted }: IconProps & { muted?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M12 6.2c-5 0-8.6 3.2-8.6 7.6 0 4.300 3.700 7.700 8.600 7.700s8.600-3.400 8.600-7.700c0-4.400-3.600-7.600-8.600-7.600Z" fill={muted ? 'none' : '#e5484d'} stroke={muted ? 'currentColor' : 'none'} strokeWidth="1.6" />
      <path d="M12 7.400c-.4-1.700.2-3.300 1.700-4.600M12 7.400c-1.500-1.300-3.400-1.600-5.200-1M12 7.400c1.500-1.300 3.400-1.600 5.200-1" fill="none" stroke={muted ? 'currentColor' : '#2f9e5b'} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
})
