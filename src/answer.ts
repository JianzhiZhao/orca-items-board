// Local fork: the owner's reply from the board's box, sent to the item's bot as an orchestration
// message (`orca orchestration send --to bot:<id> --item <n>`). Orca refuses the owner's comment
// RPC (`bots.items.owner.comment`) to the CLI and to plugins, so this is a message to the bot, not
// a comment recorded on the item: the item changes only once the bot acts on it.
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CliError, type OrcaRunner } from './board'
import { botItemUrl } from './links'
import type { AnswerInput, BoardItem } from './protocol'

/** Free text longer than this is refused (a reply, not a document). */
export const ANSWER_TEXT_MAX = 20_000
/** Item titles in the subject are cut to this many characters. */
const SUBJECT_TITLE_MAX = 80

export type AnswerMessage = { subject: string; body: string }

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * Checks the box's input against the item as the worker last read it, and words the message.
 * Throws a CliError (`invalid_argument` or `stale_question`) on anything that doesn't fit.
 */
export function answerMessage(item: BoardItem, input: AnswerInput): AnswerMessage {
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
  for (const pick of picks) {
    const decision = question?.decisions.find((entry) => entry.index === pick?.decision)
    const replies = Array.isArray(pick?.replies) ? pick.replies : []
    const labels = replies.map((index) => decision?.replies.find((reply) => reply.index === index)?.label)
    if (!decision || labels.length === 0 || labels.some((label) => label === undefined) || (!decision.multi && labels.length > 1)) {
      throw new CliError('a picked reply is not one the question offers', 'invalid_argument')
    }
    lines.push(`問題：${decision.question}`, `選擇：${labels.join('、')}`, '')
  }
  if (lines.length === 0 && text === '') {
    throw new CliError('nothing to send', 'invalid_argument')
  }
  if (text !== '') {
    if (lines.length === 0 && question) {
      // Free text alone, while a question waits: say which question it answers.
      lines.push(`問題：${question.text || question.decisions.map((decision) => decision.question).join(' / ')}`, '')
    }
    lines.push('主人的話：', text, '')
  }
  const title = oneLine(item.title)
  const shortTitle = title.length > SUBJECT_TITLE_MAX ? `${title.slice(0, SUBJECT_TITLE_MAX - 1)}…` : title
  const body = [
    `主人在 Bot Items Board 對項目 #${item.number}「${title}」的回覆：`,
    '',
    ...lines,
    '（這是主人從 Bot Items Board 傳給你的訊息，不是項目上的正式留言。請依此處理這個項目。）'
  ].join('\n')
  // The fixed prefix keeps the subject from ever starting with "-".
  return { subject: `主人在 Bot Items Board 回覆：${shortTitle}`, body: `${body}\n` }
}

/**
 * The CLI call that sends it: one argv array, run without a shell. The body is only ever in the
 * file `--body-file` names, so nothing the owner wrote is read as a flag.
 */
export function sendArgs(item: BoardItem, subject: string, bodyFile: string): string[] {
  return [
    'orchestration',
    'send',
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
    '--json'
  ]
}

/** Writes the body to a file of its own under `folder`, sends, and removes the file whatever happens. */
export async function sendAnswer(run: OrcaRunner, folder: string, item: BoardItem, input: AnswerInput): Promise<void> {
  const message = answerMessage(item, input)
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `reply-${randomUUID()}.txt`)
  writeFileSync(file, message.body, { encoding: 'utf8', flag: 'wx' })
  try {
    await run(sendArgs(item, message.subject, file))
  } finally {
    rmSync(file, { force: true })
  }
}
