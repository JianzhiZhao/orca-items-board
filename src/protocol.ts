// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
// Shapes are normalised in the worker (src/board.ts) from `orca bot … --json`, so the panel never
// sees the CLI's two spellings of a question (list rows vs. events).

export type ItemStatus = 'needs_you' | 'in_progress' | 'waiting' | 'planned' | 'done' | 'canceled'

export const ITEM_STATUSES: readonly ItemStatus[] = [
  'needs_you',
  'in_progress',
  'waiting',
  'planned',
  'done',
  'canceled'
]

/** Local fork: the line a bot is asked to put on the item for a reply from the board, so the board
 *  and Orca show the owner's words: `You said in Bot Items Board: <the words>`. */
export const RECORD_PREFIX = 'You said in Bot Items Board:'

/** Local fork: a reply sent from the board that the bot hasn't recorded on the item yet (0.3.0-local.2–4;
 *  read once to carry them over into the outbox). */
export type PendingReply = { id: string; number: number; bot: string; quote: string; at: number }

/** Local fork: where a reply from the box is. `queued`: waiting its turn; `sending`: under way;
 *  `sent`: the bot has it; `failed`: not sent (or, after a restart mid-send, maybe sent); `stale`:
 *  a pressed reply whose question was answered meanwhile, so it was not sent. */
export type OutboxState = 'queued' | 'sending' | 'sent' | 'failed' | 'stale'

/** Local fork: one reply in the worker's outbox, as the board shows it. */
export type OutboxEntry = {
  /** The send's request id: the same id is never sent twice. */
  id: string
  number: number
  /** The bot's name, for the card. */
  bot: string
  /** The owner's words (picked labels and/or text), or the attachments' names. */
  quote: string
  /** When the owner pressed Send. */
  at: number
  state: OutboxState
  error?: string
  /** Attachments' names. */
  files?: string[]
  /** When it was sent (or refused). */
  doneAt?: number
}

export type BotRef = { id: string; name: string }

export type ItemLink = {
  /** pr | dispatch | url | file | … as the CLI names it. */
  kind: string
  ref: string
  title?: string
  /** A worker's state (working, completed, …). */
  state?: string
  /** Where it opens: a PR's or URL link's address. */
  url?: string
  pr?: { number?: number; state?: string; checks?: string; review?: string; title?: string }
}

export type QuickReply = {
  /** Its position in the decision, as the owner answer RPC's `skipped`/picks count it. */
  index: number
  label: string
  detail?: string
  recommended: boolean
}

export type Decision = {
  /** Its position in the ask (0-based). Each decision is answered on its own. */
  index: number
  question: string
  replies: QuickReply[]
  /** The owner may pick several replies. */
  multi: boolean
}

export type ItemQuestion = {
  /** The event that asked it, e.g. "e169": the `questionId` an owner answer names. */
  eventId: string | null
  /** The context the bot wrote above its questions. */
  gist: string
  /** The whole question as plain text, for readers without decisions. */
  text: string
  decisions: Decision[]
}

export type BoardItem = {
  uid: string
  /** Unique on this computer: `orca bot item show <number>`. */
  number: number
  bot: BotRef
  title: string
  description: string
  doneMeans: string
  status: ItemStatus
  chat: { id: string; kind: string; title: string } | null
  /** Another bot that made this item for `bot`, if any. */
  madeBy: BotRef | null
  links: ItemLink[]
  /** Waiting: what it waits on. */
  wait: { text: string; at: number | null } | null
  question: ItemQuestion | null
  closeNote: string | null
  snoozedUntil: number | null
  createdAt: number | null
  updatedAt: number | null
  lastActivityAt: number
  closedAt: number | null
  version: number | null
  /** The newest event; a detail read is cached against it. */
  lastEventId: string | null
  othersLastEventId: string | null
}

export type BoardBot = BotRef & {
  agent: string | null
  paused: boolean
  specialty: string
  itemCount: number
  /** Set when this bot's items could not be read; the rest of the board still loads. */
  error?: string
}

/** One of a bot's chats, as `orca bot chats --json` lists it: what makes a request's name and
 *  last ask. */
export type ChatInfo = {
  id: string
  bot: BotRef
  title: string
  home: boolean
  /** What the chat was last asked, as Orca shortens it; null when Orca gives none. */
  lastAsked: string | null
  lastActivityAt: number
}

export type BoardSnapshot = {
  fetchedAt: number
  bots: BoardBot[]
  /** Newest activity first. */
  items: BoardItem[]
  counts: Record<ItemStatus, number>
  /** Changes whenever any item or bot changes: the panel skips a redraw when it is the same. */
  signature: string
  /** Every bot's chats, for the request list; empty when they could not be read. */
  chats: ChatInfo[]
  /** Whole-board failures (the bot list itself, the CLI not found). */
  errors: string[]
  /** Whether this plugin can post an owner answer. False on every Orca so far: see README. */
  answer: { available: boolean; reason: string }
}

export type EventActor =
  | { kind: 'owner'; device?: string }
  | { kind: 'bot'; botId: string; botName: string | null; chatId: string | null }
  | { kind: 'other'; raw: string }

export type ItemEvent = {
  id: string
  kind: string
  at: number
  actor: EventActor
  /** Comment text, a made item's description, or a link list in words. */
  text?: string
  /** `status` events. */
  status?: { from: string | null; to: string; cause?: string; note?: string }
  /** A comment that asked the owner (Needs you). */
  ask?: { context: string; decisions: Decision[] }
  /** An owner comment answering the question asked at this event id. */
  answers?: string
  /** `made` events. */
  made?: { title: string; status?: string; doneMeans?: string }
  links?: ItemLink[]
  images?: number
  /** Local fork: files attached to the comment, as the CLI lists them (`data.images`). */
  attachments?: ItemAttachment[]
}

/** Local fork: one file attached to an item's comment. `path` is under Orca's attachments folder. */
export type ItemAttachment = { name: string; path: string; bytes: number | null }

/**
 * An owner's answer from the box, as the answer-in-place UI would send it once Orca has an API for
 * it (stablyai/orca#48010). It maps onto Orca's own `bots.items.owner.comment`: `questionId`, the
 * picked replies (their labels make the comment) and `text`. Not sent by this version.
 */
export type AnswerInput = {
  number: number
  /** The event that asked (`question.eventId`), so a stale answer is refused. */
  questionId: string | null
  /** Per decision (by index), the reply indexes picked. Decisions left out are unanswered. */
  picks: { decision: number; replies: number[] }[]
  text: string
  /** Local fork: one id per send attempt; a repeat of the same id is not sent again. */
  requestId?: string
  /** Local fork: attachments uploaded with `reply.attach`, sent with `--file`. */
  files?: string[]
}

/** Local fork: a file from the box's "+", uploaded to the worker in pieces. */
export type AttachInput =
  | { op: 'begin'; name: string; size: number }
  | { op: 'chunk'; id: string; data: string }
  | { op: 'end'; id: string }
  | { op: 'drop'; id: string }

export type ItemDetail = {
  item: BoardItem
  /** Oldest first, every page read. */
  events: ItemEvent[]
}

declare module 'orca' {
  interface PluginRequests {
    /** Every bot's items. `force` skips the few-second cache shared by open panels; `locale` is
     *  the caller's Orca display language, which the worker then uses for the status bar. */
    'board.get': { input: { force?: boolean; locale?: string }; output: BoardSnapshot }
    /** One item and its whole history, cached by its newest event. */
    'item.detail': { input: { number: number }; output: ItemDetail }
    /** Brings the bot's screen (its Home, where its Items pane is) to the front: `workspace.open`
     *  on the folder workspace of the item's chat, else `orca://bot/<id>` through the OS. */
    'bot.open': {
      input: { botId: string; botName?: string; chatId?: string }
      output: { via: 'workspace' | 'link'; workspaceId?: string; url?: string }
    }
    /** Local fork: shows one item in Orca's right-hand panel through `orca://bot/<botId>?botItem=<n>`
     *  (handed to the OS). Refused when the id or number isn't safe for the URL. */
    'item.open': { input: { botId: string; number: number }; output: { url: string } }
    /** Local fork: one base64 piece of an image attached to an item's comment, from `offset`. Only
     *  files in Orca's attachments folder, only images, at most 5 MB. */
    'attachment.read': {
      input: { path: string; offset?: number }
      output: { type: string; size: number; offset: number; data: string; done: boolean }
    }
    /** Local fork: an attachment opened with the system (documents and pictures), or else shown in
     *  its folder. Only files in Orca's attachments folder. */
    'attachment.open': { input: { path: string }; output: { via: 'open' | 'folder' } }
    /** Local fork: puts a reply from the box in the worker's outbox and answers at once; the
     *  worker sends the outbox in order, in the background. `bot` and `quote` are for the card. */
    'reply.enqueue': { input: AnswerInput & { bot?: string; quote?: string; fileNames?: string[] }; output: OutboxEntry }
    /** Local fork: the outbox as it is now. */
    'reply.list': { input: Record<string, never>; output: { entries: OutboxEntry[] } }
    /** Local fork: a failed reply goes back in the queue (same id). */
    'reply.retry': { input: { id: string }; output: OutboxEntry }
    /** Local fork: uploads an attachment (base64 pieces) into the board folder's `.replies/files`. */
    'reply.attach': { input: AttachInput; output: { id: string } }
    /** Opens the board in Orca's main area. `needsYou`: on All with the Needs you column shown and
     *  its first card focused (no box). `next`: with the oldest Needs you item's box open. */
    'board.open': { input: { next?: boolean; needsYou?: boolean }; output: { file: string; number: number | null } }
    /** What a command asked the board to show, once: an item's box (`number`), the Needs you
     *  column (`needsYou`), or nothing. */
    'board.takeFocus': { input: { via?: 'load' | 'event' }; output: { number: number | null; needsYou?: boolean } }
  }
  interface PluginPanelEvents {
    /** Posted to open panels when a board read finds something changed. */
    'board.changed': { signature: string; fetchedAt: number }
    /** Local fork: the outbox changed (a reply queued, sent, failed). */
    'replies.changed': { entries: OutboxEntry[] }
    /** A command asked the board to show something; an open board takes it with `board.takeFocus`. */
    'board.focus': { number: number | null; needsYou?: boolean }
  }
}
