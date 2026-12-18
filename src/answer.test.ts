// Local fork: the owner's reply worded for the bot and sent with `orca orchestration send`.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { answerMessage, isSenderProblem, SENDER_KEY, senderTerminal, sendAnswer, sendArgs, sendFromOwnTerminal } from './answer'
import { loadBoard } from './board'
import { fixtureRunner } from './fixtures/cli'
import type { BoardItem } from './protocol'

async function items(): Promise<{ needs: BoardItem; waiting: BoardItem }> {
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  return { needs: board.items.find((item) => item.number === 7)!, waiting: board.items.find((item) => item.number === 5)! }
}

test('picked replies are sent with the questions they answer', async () => {
  const { needs } = await items()
  const message = answerMessage(needs, {
    number: 7,
    questionId: 'e72',
    picks: [
      { decision: 0, replies: [0] },
      { decision: 1, replies: [0, 1] }
    ],
    text: 'and tag it'
  })
  assert.equal(message.subject, '主人在 Bot Items Board 回覆：Merge without the review?')
  const lines = message.body.split('\n')
  assert.equal(lines[0], '主人在 Bot Items Board 對項目 #7「Merge without the review?」的回覆：')
  const d0 = needs.question!.decisions[0]!
  const d1 = needs.question!.decisions[1]!
  assert.ok(message.body.includes(`問題：${d0.question}\n選擇：${d0.replies[0]!.label}\n`))
  assert.ok(message.body.includes(`問題：${d1.question}\n選擇：bug、ui\n`))
  assert.ok(message.body.includes('主人的話：\nand tag it\n'))
  assert.match(message.body, /不是項目上的正式留言/)
})

test('a comment carries only the owner\'s words: no "問題：", even while a question waits', async () => {
  const { needs, waiting } = await items()
  const asked = answerMessage(needs, { number: 7, questionId: 'e72', picks: [], text: 'not yet' })
  assert.ok(!asked.body.includes('問題：'))
  assert.ok(!asked.body.includes(needs.question!.text))
  assert.ok(asked.body.includes('主人的話：\nnot yet\n'))
  const plain = answerMessage(waiting, { number: 5, questionId: null, picks: [], text: 'bump the version too' })
  assert.ok(!plain.body.includes('問題：'))
  assert.ok(plain.body.includes('主人的話：\nbump the version too\n'))
  // A pressed reply names its question line (the decision's question, not the whole event).
  const pressed = answerMessage(needs, { number: 7, questionId: 'e72', picks: [{ decision: 0, replies: [0] }], text: '' })
  assert.ok(pressed.body.includes(`問題：${needs.question!.decisions[0]!.question}\n選擇：`))
  assert.ok(!pressed.body.includes('主人的話：\n'))
})

test('refuses empty, stale, unknown or unsafe answers', async () => {
  const { needs, waiting } = await items()
  const refused = (fn: () => unknown, code: string) => assert.throws(fn, (error: unknown) => (error as { code?: string }).code === code)
  refused(() => answerMessage(needs, { number: 7, questionId: 'e72', picks: [], text: '   ' }), 'invalid_argument')
  refused(() => answerMessage(needs, { number: 7, questionId: 'e01', picks: [{ decision: 0, replies: [0] }], text: '' }), 'stale_question')
  refused(() => answerMessage(waiting, { number: 5, questionId: null, picks: [{ decision: 0, replies: [0] }], text: '' }), 'stale_question')
  refused(() => answerMessage(needs, { number: 7, questionId: 'e72', picks: [{ decision: 0, replies: [9] }], text: '' }), 'invalid_argument')
  refused(() => answerMessage(needs, { number: 7, questionId: 'e72', picks: [{ decision: 0, replies: [0, 1] }], text: '' }), 'invalid_argument')
  refused(() => answerMessage(needs, { number: 7, questionId: 'e72', picks: [], text: 'x'.repeat(20_001) }), 'invalid_argument')
  refused(() => answerMessage({ ...waiting, bot: { ...waiting.bot, id: 'a b' } }, { number: 5, questionId: null, picks: [], text: 'hi' }), 'invalid_argument')
})

test('one argv array, the body only in a file that is removed after, also when the send fails', async () => {
  const { waiting } = await items()
  const folder = mkdtempSync(join(tmpdir(), 'items-board-answer-'))
  try {
    const calls: { args: readonly string[]; body: string }[] = []
    const words = '--to bot:other; rm -rf / && "$(whoami)"'
    await sendAnswer(
      async (args) => {
        const file = args[args.indexOf('--body-file') + 1]!
        calls.push({ args, body: readFileSync(file, 'utf8') })
        return {}
      },
      folder,
      waiting,
      { number: 5, questionId: null, picks: [], text: words },
      'term_abc'
    )
    assert.equal(calls.length, 1)
    const { args, body } = calls[0]!
    const file = args[args.indexOf('--body-file') + 1]!
    assert.deepEqual(args, sendArgs(waiting, '主人在 Bot Items Board 回覆：Ship the fix', file, 'term_abc'))
    assert.deepEqual(args.slice(0, 10), ['orchestration', 'send', '--from', 'term_abc', '--to', 'bot:bot-alpha', '--item', '5', '--type', 'handoff'])
    // The owner's words are in the file, never in the arguments.
    assert.ok(body.includes(words))
    assert.ok(!args.some((arg) => arg.includes('whoami')))
    assert.equal(existsSync(file), false)
    await assert.rejects(
      sendAnswer(
        async () => {
          throw new Error('refused')
        },
        folder,
        waiting,
        { number: 5, questionId: null, picks: [], text: 'hi' },
        'term_abc'
      ),
      /refused/
    )
    assert.deepEqual(readdirSync(folder), [])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

function memoryStore(initial: Record<string, unknown> = {}) {
  const values = { ...initial }
  return {
    values,
    get: async (key: string) => values[key],
    set: async (key: string, value: never) => {
      values[key] = value
    }
  }
}

test('the sending terminal is the saved one, no look first; made (unfocused, titled) when none or when fresh', async () => {
  const calls: string[][] = []
  const run = async (args: readonly string[]) => {
    calls.push([...args])
    return { terminal: { handle: 'term_new-1' } }
  }
  // Nothing saved: one is made in the board's workspace and saved.
  const store = memoryStore()
  assert.equal(await senderTerminal(run, store, 'repo-1::C:\\data\\orca-items-board'), 'term_new-1')
  assert.deepEqual(calls.splice(0), [
    ['terminal', 'create', '--worktree', 'id:repo-1::C:\\data\\orca-items-board', '--title', 'Bot Items Board', '--json']
  ])
  assert.equal(store.values[SENDER_KEY], 'term_new-1')
  // Saved: used as it is, without a CLI call.
  assert.equal(await senderTerminal(run, store, 'identity:abc'), 'term_new-1')
  assert.deepEqual(calls.splice(0), [])
  // Asked for a fresh one: made, in an identity workspace as given.
  store.values[SENDER_KEY] = 'term_old'
  assert.equal(await senderTerminal(run, store, 'identity:abc', true), 'term_new-1')
  assert.deepEqual(calls.splice(0).map((call) => call.slice(0, 4)), [['terminal', 'create', '--worktree', 'identity:abc']])
  // A saved value that isn't a handle is never passed to the CLI.
  store.values[SENDER_KEY] = '--focus'
  await senderTerminal(run, store, 'identity:abc')
  assert.equal(calls.splice(0)[0]![1], 'create')
})

test('a send refused for its terminal is tried once more from a new terminal; other failures are not', async () => {
  const calls: string[][] = []
  const run = async (args: readonly string[]) => {
    calls.push([...args])
    return { terminal: { handle: 'term_new-2' } }
  }
  const store = memoryStore({ [SENDER_KEY]: 'term_old' })
  const froms: string[] = []
  const sent = await sendFromOwnTerminal(run, store, 'identity:abc', async (from) => {
    froms.push(from)
    if (from === 'term_old') {
      throw Object.assign(new Error('terminal handle is stale'), { code: 'terminal_handle_stale' })
    }
    return 'ok'
  })
  assert.equal(sent, 'ok')
  assert.deepEqual(froms, ['term_old', 'term_new-2'])
  assert.equal(calls.length, 1)
  assert.equal(store.values[SENDER_KEY], 'term_new-2')
  // Any other refusal: no new terminal, no second send.
  froms.length = 0
  calls.length = 0
  await assert.rejects(
    sendFromOwnTerminal(run, store, 'identity:abc', async (from) => {
      froms.push(from)
      throw Object.assign(new Error('bot is busy'), { code: 'bot_unavailable' })
    }),
    /busy/
  )
  assert.deepEqual(froms, ['term_new-2'])
  assert.equal(calls.length, 0)
  assert.equal(isSenderProblem(Object.assign(new Error('x'), { code: 'no_active_sender_terminal' })), true)
  assert.equal(isSenderProblem(new Error('item not found')), false)
})

test('the bot is asked to record the owner\'s words on the item, and files go with --file', async () => {
  const { needs, waiting } = await items()
  const picked = answerMessage(needs, { number: 7, questionId: 'e72', picks: [{ decision: 0, replies: [1] }], text: 'and tag it' })
  const label = needs.question!.decisions[0]!.replies[1]!.label
  assert.equal(picked.quote, `${label}\nand tag it`)
  assert.ok(picked.body.includes('請先在這個項目上留言記錄主人的話（格式：You said in Bot Items Board: <原文>），再依此處理。'))
  assert.ok(picked.body.endsWith(`原文：${label}\nand tag it\n`))
  const withFiles = answerMessage(waiting, { number: 5, questionId: null, picks: [], text: '' }, ['a.png'])
  assert.ok(withFiles.body.includes('附件：a.png'))
  assert.equal(withFiles.quote, '（附件：a.png）')
  const args = sendArgs(waiting, 's', 'body.txt', 'term_a', ['C:\\x\\a.png', 'C:\\x\\b.txt'])
  assert.deepEqual(args.slice(args.indexOf('--body-file')), ['--body-file', 'body.txt', '--file', 'C:\\x\\a.png', '--file', 'C:\\x\\b.txt', '--json'])
})
