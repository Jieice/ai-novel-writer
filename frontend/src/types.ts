export type ThemeMode = 'day' | 'night' | 'sage'

export interface ChapterItem {
  n: number
  id: number
  size: number
  heading: string
}

export interface VolumeItem {
  first: number
  title: string
}

export interface ModelProfile {
  name: string
  url: string
  model: string
  temperature: number
  tokens: number
  needs_key: boolean
  ready: boolean
  revision: string
}

export interface HistoryItem {
  id: number
  created?: string
  time?: string
  size?: number
  summary?: string
  [key: string]: unknown
}

export interface ClueReminder {
  name?: string
  clue?: string
  chapter?: number
  deadline?: number
  stage?: string
  status?: string
  message?: string
  [key: string]: unknown
}

export interface BookState {
  defaultChatModel?: string
  bookId: string
  title: string
  year: number | null
  theme: ThemeMode
  number: number
  revision: number
  body: string
  facts: Record<string, unknown>
  volumes: VolumeItem[]
  chapters: ChapterItem[]
  history: HistoryItem[]
  models: string[]
  profiles: ModelProfile[]
  storyline?: string
  perspectiveRevision?: number
  perspectives?: Record<string, Array<{ topic: string; chapter?: number }>>
  state?: {
    人物?: Record<string, Record<string, unknown>>
    关系?: Record<string, string>
    伏笔?: Record<string, string>
    期限?: Record<string, number>
    状态?: Record<string, string>
    认知?: Record<string, string>
    规则?: Record<string, string>
    余额?: Record<string, number>
    [key: string]: unknown
  }
  issues?: Array<string | { message?: string; text?: string; detail?: string; level?: string }>
  reminders?: Array<string | ClueReminder>
  clues?: Record<string, unknown>
  timeline?: Array<Record<string, unknown>>
  [key: string]: unknown
}

export interface PendingDiff {
  kind: 'continue' | 'polish' | 'humanize' | 'rewrite'
  title: string
  subtitle?: string
  original: string
  proposed: string
  selectionStart?: number
  selectionEnd?: number
  isSelection: boolean
  startedAt?: number
}

export interface CheckResult {
  errors?: string[]
  notes?: string[]
  era?: {
    year: number | null
    hits: Array<{ title?: string; term?: string; word?: string; reason?: string; note?: string; message?: string; excerpt?: string; line?: number }>
    truncated?: boolean
  }
  issues?: Array<string | { message?: string; text?: string; detail?: string }>
  [key: string]: unknown
}

export interface SuggestRow {
  path: string[]
  value: unknown
  evidence?: string
  valid?: boolean
  warning?: string
}

export interface SearchHit {
  n: number
  chapter?: number
  excerpt?: string
  snippet?: string
  text?: string
  match?: string
  [key: string]: unknown
}

export interface LocalSlot {
  id: string
  name: string
  role: 'write' | 'wash' | 'chat'
  port: number
  modelId: string
  profileName: string
  executable: string
  args: string[]
  cwd: string
  temperature: number
  tokens: number
  listening?: boolean
  ready?: boolean
  managed?: boolean
  installed?: boolean
}

export interface LocalStatus {
  slots: LocalSlot[]
  activeSlotId: string | null
  startingSlotId?: string | null
  switching: boolean
  phase?: string
  elapsed?: number
  task?: string | null
  queued?: number
  minFreeMiB?: Record<string, number>
  lastError: string
  gpu: {
    name: string
    usedMiB: number
    totalMiB: number
    freeMiB: number
  } | null
  monitor?: {
    url: string
    running: boolean
    configured: boolean
  } | null
  profiles?: ModelProfile[]
  models?: string[]
}

export interface ShelfBook {
  path: string
  title: string
  genre: string
  chapters: number
  words: number
  opened: number
  exists: boolean
  active: boolean
}

export interface ShelfPayload {
  libraryDir: string
  currentRoot: string
  genres: string[]
  books: ShelfBook[]
}

export interface BibleWorld {
  era: string
  geography: string
  powerSystem: string
  coreConflict: string
  notes: string
}

export interface BibleCharacter {
  id: string
  name: string
  role: string
  identity: string
  age: string
  appearance: string
  personality: string
  background: string
  goal: string
  ability: string
  status: string
  notes: string
}

export interface BibleOrganization {
  id: string
  name: string
  kind: string
  leader: string
  territory: string
  stance: string
  description: string
}

export interface BibleRankSystem {
  id: string
  system: string
  levels: string[]
  notes: string
}

export interface BibleRelationship {
  id: string
  from: string
  to: string
  relation: string
  tension: string
}

export interface BibleForeshadow {
  id: string
  title: string
  plantedChapter: number | null
  dueChapter: number | null
  status: '未回收' | '已回收' | '已废弃'
  detail: string
  payoff: string
}

export interface StoryBible {
  world: BibleWorld
  characters: BibleCharacter[]
  organizations: BibleOrganization[]
  ranks: BibleRankSystem[]
  relationships: BibleRelationship[]
  foreshadows: BibleForeshadow[]
}

