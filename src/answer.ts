// Local fork: the owner's reply from the board's box, sent to the item's bot as an orchestration
// message (`orca orchestration send --to bot:<id> --item <n> --from <handle>`). The CLI needs a
// sending terminal, and a plugin worker runs in none: the plugin keeps one terminal of its own in
// the board's folder workspace, titled "Bot Items Board", and sends from it. Orca refuses the owner's comment
// RPC (`bots.items.owner.comment`) to the CLI and to plugins, so this is a message to the bot, not
// a comment recorded on the item: the item changes only once the bot acts on it.
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CliError, type OrcaRunner } from './board'
import { botItemUrl } from './links'
import { RECORD_PREFIX, type AnswerInput, type BoardItem } from './protocol'

export { RECORD_PREFIX }

/** Free text longer than this is refused (a reply, not a document). */
export const ANSWER_TEXT_MAX = 20_000
/** Item titles in the subject are cut to this many characters. */
const SUBJECT_TITLE_MAX = 80

/** `quote`: the owner's words as the bot is asked to record them ("You said in Bot Items Board: …"),
 *  the picked replies' labels and/or the free text. */
export type AnswerMessage = { subject: string; body: string; quote: string }


/** What the owner said, as one line per part: the picked labels, then the free text. */
export function answerQuote(labels: readonly string[], text: string): string {
  return [labels.join('、'), text].filter((part) => part.trim() !== '').join('\n')
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * Checks the box's input against the item as the worker last read it, and words the message.
 * Throws a CliError (`invalid_argument` or `stale_question`) on anything that doesn't fit.
 */
export function answerMessage(item: BoardItem, input: AnswerInput, fileNames: readonly string[] = []): AnswerMessage {
  if (!botItemUrl(item.bot.id, item.number)) {
    throw new CliError(`item #${item.number} has no usable bot id`, 'invalid_argument')
  }
  const text = typeof input.text === 'string' ? input.text.trim() : ''
  if (text.length > ANSWER_TEXT_MAX) {
    throw new CliError(`the reply is longer than ${ANSWER_TEXT_MAX} characters`, 'invalid_argument')
  }
  const picks = Array.isArray(input.picks) ? input.picks : []
  // Replies are offered only while the item needs the owner, for the question shown.
  const question = item.status === 'needs_you' ? item.question : null
  if (picks.length > 0) {
    if (!question) {
      throw new CliError(`item #${item.number} has no question to pick replies for`, 'stale_question')
    }
    if ((input.questionId ?? null) !== (question.eventId ?? null)) {
      throw new CliError(`item #${item.number}'s question changed; read it again before replying`, 'stale_question')
    }
  }
  const lines: string[] = []
  const picked: string[] = []
  for (const pick of picks) {
    const decision = question?.decisions.find((entry) => entry.index === pick?.decision)
    const replies = Array.isArray(pick?.replies) ? pick.replies : []
    const labels = replies.map((index) => decision?.replies.find((reply) => reply.index === index)?.label)
    if (!decision || labels.length === 0 || labels.some((label) => label === undefined) || (!decision.multi && labels.length > 1)) {
      throw new CliError('a picked reply is not one the question offers', 'invalid_argument')
    }
    lines.push(`問題：${decision.question}`, `選擇：${labels.join('、')}`, '')
    picked.push(...(labels as string[]))
  }
  if (lines.length === 0 && text === '' && fileNames.length === 0) {
    throw new CliError('nothing to send', 'invalid_argument')
  }
  if (text !== '') {
    // A comment is the owner's words only: "問題：" goes with a pressed reply, never with a comment.
    lines.push('主人的話：', text, '')
  }
  if (fileNames.length > 0) {
    lines.push(`附件：${fileNames.join('、')}`, '')
  }
  const quote = answerQuote(picked, text) || `（附件：${fileNames.join('、')}）`
  const title = oneLine(item.title)
  const shortTitle = title.length > SUBJECT_TITLE_MAX ? `${title.slice(0, SUBJECT_TITLE_MAX - 1)}…` : title
  const body = [
    `主人在 Bot Items Board 對項目 #${item.number}「${title}」的回覆：`,
    '',
    ...lines,
    '（這是主人從 Bot Items Board 傳給你的訊息，不是項目上的正式留言。）',
    `請先在這個項目上留言記錄主人的話（格式：${RECORD_PREFIX} <原文>），再依此處理。`,
    `原文：${quote}`
  ].join('\n')
  // The fixed prefix keeps the subject from ever starting with "-".
  return { subject: `主人在 Bot Items Board 回覆：${shortTitle}`, body: `${body}\n`, quote }
}

/**
 * The CLI call that sends it: one argv array, run without a shell. The body is only ever in the
 * file `--body-file` names, so nothing the owner wrote is read as a flag.
 */
export function sendArgs(item: BoardItem, subject: string, bodyFile: string, from: string, files: readonly string[] = []): string[] {
  return [
    'orchestration',
    'send',
    '--from',
    from,
    '--to',
    `bot:${item.bot.id}`,
    '--item',
    String(item.number),
    '--type',
    'handoff',
    '--subject',
    subject,
    '--body-file',
    bodyFile,
    // Sent with the message, copied to the bot's computer (`--file`, with `--to bot:` and `--item`).
    ...files.flatMap((file) => ['--file', file]),
    '--json'
  ]
}

/** Where the sending terminal's handle is kept (the plugin's own storage). */
export const SENDER_KEY = 'senderTerminal'
export const SENDER_TITLE = 'Bot Items Board'
const HANDLE = /^term_[A-Za-z0-9-]{1,128}$/

export type HandleStore = { get(key: string): Promise<unknown>; set(key: string, value: never): Promise<unknown> }

/** The `--worktree` selector for a workspace id from `orca worktree list` (see pluginWorkspaceId). */
export function workspaceSelector(workspaceId: string): string {
  return workspaceId.startsWith('identity:') ? workspaceId : `id:${workspaceId}`
}

/**
 * The plugin's own terminal to send from: the saved one (no check: a look costs a CLI call per
 * send), else, or when `fresh`, a new one in the board's folder workspace (`orca terminal create`,
 * without focus), whose handle is saved.
 */
export async function senderTerminal(run: OrcaRunner, store: HandleStore, workspaceId: string, fresh = false): Promise<string> {
  if (!fresh) {
    const saved = await store.get(SENDER_KEY).catch(() => undefined)
    if (typeof saved === 'string' && HANDLE.test(saved)) {
      return saved
    }
  }
  const created = (await run([
    'terminal',
    'create',
    '--worktree',
    workspaceSelector(workspaceId),
    '--title',
    SENDER_TITLE,
    '--json'
  ])) as { terminal?: { handle?: string } } | null
  const handle = created?.terminal?.handle
  if (typeof handle !== 'string' || !HANDLE.test(handle)) {
    throw new CliError('orca terminal create gave no terminal handle', 'no_sender_terminal')
  }
  await store.set(SENDER_KEY, handle as never)
  return handle
}

/** A send refused for its sending terminal (closed, stale, not a terminal any more): nothing went
 *  out, so it can be tried once more from a new terminal. */
export function isSenderProblem(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  const code = String((error as { code?: unknown }).code ?? '')
  return /terminal|sender/i.test(code) || /\b(terminal|sender)\b.*\b(stale|not found|unknown|closed|gone|orphan)/i.test(error.message)
}

/**
 * Sends from the saved terminal straight away; only when the send is refused for that terminal is
 * a new one made, and the send tried once more from it.
 */
export async function sendFromOwnTerminal<T>(
  run: OrcaRunner,
  store: HandleStore,
  workspaceId: string,
  send: (from: string) => Promise<T>,
  log: (line: string) => void = () => undefined
): Promise<T> {
  const from = await senderTerminal(run, store, workspaceId)
  try {
    return await send(from)
  } catch (error) {
    if (!isSenderProblem(error)) {
      throw error
    }
    log(`the sending terminal ${from} is gone (${error instanceof Error ? error.message : String(error)}); making a new one`)
    return send(await senderTerminal(run, store, workspaceId, true))
  }
}

/** Writes the body to a file of its own under `folder`, sends from `from`, and removes the file
 *  whatever happens. */
export async function sendAnswer(
  run: OrcaRunner,
  folder: string,
  item: BoardItem,
  input: AnswerInput,
  from: string,
  files: readonly { path: string; name: string }[] = []
): Promise<AnswerMessage> {
  const message = answerMessage(
    item,
    input,
    files.map((file) => file.name)
  )
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `reply-${randomUUID()}.txt`)
  writeFileSync(file, message.body, { encoding: 'utf8', flag: 'wx' })
  try {
    await run(
      sendArgs(
        item,
        message.subject,
        file,
        from,
        files.map((entry) => entry.path)
      )
    )
  } finally {
    rmSync(file, { force: true })
  }
  return message
}
