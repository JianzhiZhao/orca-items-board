// Local fork: the worker's outbox. A reply from the box is queued and answered at once; the worker
// sends the queue in order, in the background, so the owner never waits on the CLI (each call
// takes seconds on Windows). The queue lives in the plugin's storage: after a restart, replies not
// yet started are sent, and one that was under way is marked failed (it may have gone out), never
// sent again on its own. One request id is one send, whatever asks twice.
import { CliError } from './board'
import type { AnswerInput, OutboxEntry, OutboxState, PendingReply } from './protocol'

export const OUTBOX_KEY = 'replyQueue'
/** Where 0.3.0-local.2–4 kept the "sent, waiting for the bot to record it" cards. */
export const LEGACY_PENDING_KEY = 'pendingReplies'
/** Finished replies (sent, not sent) are kept this long, for their cards. */
const KEEP_DAYS = 7
/** At most this many replies are kept; the oldest finished ones go first. */
const KEEP_MAX = 60
const ID = /^[A-Za-z0-9-]{8,64}$/

export type OutboxStore = { get(key: string): Promise<unknown>; set(key: string, value: never): Promise<unknown> }

/** One reply as kept: its card, and (until it is sent) what to send. */
export type Stored = OutboxEntry & { input?: AnswerInput }

/** What sending one reply came to: sent (with the words the bot was asked to record), or not sent
 *  because the question it answered was answered meanwhile. A failure throws. */
export type SendOutcome = { sent: true; bot?: string; quote: string } | { sent: false; stale: string }

export type OutboxDeps = {
  store: OutboxStore
  send: (entry: Stored & { input: AnswerInput }) => Promise<SendOutcome>
  /** After a reply was sent or refused: e.g. drop its attachments. */
  settled?: (entry: Stored & { input: AnswerInput }, state: OutboxState) => void
  onChange?: (entries: OutboxEntry[]) => void
  log?: (line: string) => void
  now?: () => number
  /** The words for a reply that was under way when the plugin stopped. */
  interrupted?: string
}

const STATES: readonly OutboxState[] = ['queued', 'sending', 'sent', 'failed', 'stale']

function parseStored(value: unknown): Stored | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const entry = value as Record<string, unknown>
  if (
    typeof entry.id !== 'string' ||
    !ID.test(entry.id) ||
    !Number.isSafeInteger(entry.number) ||
    typeof entry.bot !== 'string' ||
    typeof entry.quote !== 'string' ||
    typeof entry.at !== 'number' ||
    !STATES.includes(entry.state as OutboxState)
  ) {
    return null
  }
  return entry as unknown as Stored
}

/** The card's part of a kept reply (what goes to the board). */
export function publicEntry(entry: Stored): OutboxEntry {
  const { input: _input, ...card } = entry
  return card
}

export class Outbox {
  private entries: Stored[] = []
  private readonly ready: Promise<void>
  private running = false
  private saving: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: OutboxDeps) {
    this.ready = this.load()
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private async load(): Promise<void> {
    const kept = await this.deps.store.get(OUTBOX_KEY).catch(() => undefined)
    let changed = false
    this.entries = (Array.isArray(kept) ? kept : []).map(parseStored).filter((entry): entry is Stored => entry !== null)
    for (const entry of this.entries) {
      if (entry.state === 'sending') {
        // Stopped mid-send: it may have gone out. Never sent again on its own; the owner decides.
        entry.state = 'failed'
        entry.error = this.deps.interrupted ?? 'Orca stopped while this was being sent; it may or may not have gone out.'
        entry.doneAt = this.now()
        changed = true
      } else if (entry.state === 'queued' && !entry.input) {
        entry.state = 'failed'
        entry.error = 'lost before it was sent'
        changed = true
      }
    }
    // Cards from the earlier versions' "pending" list come along once, as sent.
    const legacy = await this.deps.store.get(LEGACY_PENDING_KEY).catch(() => undefined)
    if (Array.isArray(legacy) && legacy.length > 0) {
      for (const old of legacy as PendingReply[]) {
        if (old && typeof old.id === 'string' && ID.test(old.id) && !this.entries.some((entry) => entry.id === old.id)) {
          const entry = parseStored({ ...old, state: 'sent', doneAt: old.at })
          if (entry) {
            this.entries.push(entry)
          }
        }
      }
      await this.deps.store.set(LEGACY_PENDING_KEY, [] as never).catch(() => undefined)
      changed = true
    }
    if (changed) {
      await this.save()
    }
    if (this.entries.some((entry) => entry.state === 'queued')) {
      this.deps.log?.(`outbox: ${this.entries.filter((entry) => entry.state === 'queued').length} reply(ies) left to send after a restart`)
      void this.run()
    }
  }

  /** Every kept reply, oldest first. */
  async list(): Promise<OutboxEntry[]> {
    await this.ready
    return this.entries.map(publicEntry)
  }

  /** Puts a reply in the queue (or answers the one already there with its id) and starts sending. */
  async enqueue(input: AnswerInput, card: { bot: string; quote: string; files?: string[] }): Promise<OutboxEntry> {
    await this.ready
    const id = input.requestId
    if (typeof id !== 'string' || !ID.test(id)) {
      throw new CliError('a reply needs a request id', 'invalid_argument')
    }
    const earlier = this.entries.find((entry) => entry.id === id)
    if (earlier) {
      this.deps.log?.(`outbox: reply ${id} is already in the outbox (${earlier.state}); not adding it again`)
      return publicEntry(earlier)
    }
    const entry: Stored = {
      id,
      number: input.number,
      bot: card.bot,
      quote: card.quote,
      at: this.now(),
      state: 'queued',
      ...(card.files?.length ? { files: card.files } : {}),
      input
    }
    this.entries.push(entry)
    this.prune()
    await this.changed()
    const answer = publicEntry(entry)
    void this.run()
    return answer
  }

  /** A failed reply back in the queue, same id. */
  async retry(id: string): Promise<OutboxEntry> {
    await this.ready
    const entry = this.entries.find((candidate) => candidate.id === id)
    if (!entry) {
      throw new CliError('that reply is no longer in the outbox', 'not_found')
    }
    if (entry.state !== 'failed') {
      return publicEntry(entry)
    }
    if (!entry.input) {
      throw new CliError('that reply can no longer be sent again; write it again', 'invalid_argument')
    }
    entry.state = 'queued'
    delete entry.error
    delete entry.doneAt
    await this.changed()
    const answer = publicEntry(entry)
    void this.run()
    return answer
  }

  /** Sends the queue in order, one at a time; resolves when it is empty. */
  async run(): Promise<void> {
    if (this.running) {
      return
    }
    this.running = true
    try {
      for (;;) {
        const entry = this.entries.find((candidate) => candidate.state === 'queued' && candidate.input)
        if (!entry) {
          return
        }
        entry.state = 'sending'
        await this.changed()
        const job = entry as Stored & { input: AnswerInput }
        try {
          const outcome = await this.deps.send(job)
          if (outcome.sent) {
            entry.state = 'sent'
            entry.quote = outcome.quote || entry.quote
            if (outcome.bot) {
              entry.bot = outcome.bot
            }
          } else {
            entry.state = 'stale'
            entry.error = outcome.stale
          }
          this.deps.settled?.(job, entry.state)
          // Sent or refused for good: nothing to send again.
          delete entry.input
        } catch (error) {
          entry.state = 'failed'
          entry.error = error instanceof Error ? error.message : String(error)
        }
        entry.doneAt = this.now()
        await this.changed()
      }
    } finally {
      this.running = false
    }
  }

  private prune(): void {
    const cutoff = this.now() - KEEP_DAYS * 86_400_000
    const finished = (entry: Stored): boolean => entry.state === 'sent' || entry.state === 'stale' || entry.state === 'failed'
    this.entries = this.entries.filter((entry) => !finished(entry) || (entry.doneAt ?? entry.at) >= cutoff)
    while (this.entries.length > KEEP_MAX) {
      const oldest = this.entries.findIndex(finished)
      if (oldest < 0) {
        break
      }
      this.entries.splice(oldest, 1)
    }
  }

  private save(): Promise<unknown> {
    const snapshot = this.entries.map((entry) => ({ ...entry }))
    this.saving = this.saving
      .then(() => this.deps.store.set(OUTBOX_KEY, snapshot as never))
      .catch((error: unknown) => this.deps.log?.(`outbox: could not save: ${error instanceof Error ? error.message : String(error)}`))
    return this.saving
  }

  private async changed(): Promise<void> {
    await this.save()
    this.deps.onChange?.(this.entries.map(publicEntry))
  }
}
