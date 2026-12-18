import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEGACY_PENDING_KEY, Outbox, OUTBOX_KEY, type OutboxStore, type SendOutcome, type Stored } from './outbox'
import type { AnswerInput, OutboxEntry } from './protocol'

function memoryStore(initial: Record<string, unknown> = {}): OutboxStore & { values: Record<string, unknown> } {
  const values: Record<string, unknown> = JSON.parse(JSON.stringify(initial))
  return {
    values,
    get: async (key) => (values[key] === undefined ? undefined : JSON.parse(JSON.stringify(values[key]))),
    set: async (key, value) => {
      values[key] = JSON.parse(JSON.stringify(value))
    }
  }
}

const input = (id: string, text = 'hello', number = 21): AnswerInput => ({ number, questionId: null, picks: [], text, requestId: id })
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const drain = async () => {
  for (let i = 0; i < 30; i++) {
    await tick()
  }
}
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) {
    await tick()
  }
  assert.ok(check())
}

test('a reply is answered at once as queued, then sent in the background, in order, one at a time', async () => {
  const store = memoryStore()
  const order: string[] = []
  let active = 0
  let most = 0
  const releases: (() => void)[] = []
  const seen: OutboxEntry[][] = []
  const outbox = new Outbox({
    store,
    now: () => 1_000,
    send: async (entry) => {
      active++
      most = Math.max(most, active)
      order.push(entry.id)
      await new Promise<void>((resolve) => releases.push(resolve))
      active--
      return { sent: true, quote: entry.input.text }
    },
    onChange: (entries) => seen.push(entries)
  })
  const first = await outbox.enqueue(input('req-00001', 'one'), { bot: 'alpha', quote: 'one' })
  assert.equal(first.state, 'queued')
  await outbox.enqueue(input('req-00002', 'two'), { bot: 'alpha', quote: 'two' })
  await until(() => releases.length === 1)
  // Kept in storage as under way before the CLI is called.
  assert.equal((store.values[OUTBOX_KEY] as Stored[])[0]!.state, 'sending')
  releases.shift()!()
  await until(() => releases.length === 1)
  releases.shift()!()
  await until(() => (store.values[OUTBOX_KEY] as Stored[]).every((entry) => entry.state === 'sent'))
  assert.deepEqual(order, ['req-00001', 'req-00002'])
  assert.equal(most, 1)
  // Sent: what to send is no longer kept; the card is.
  assert.equal((store.values[OUTBOX_KEY] as Stored[])[0]!.input, undefined)
  assert.ok(seen.length >= 4)
})

test('one request id is one send: asked twice, the second answers the first', async () => {
  let sends = 0
  const outbox = new Outbox({
    store: memoryStore(),
    send: async () => {
      sends++
      return { sent: true, quote: 'x' }
    }
  })
  await outbox.enqueue(input('req-00001'), { bot: 'alpha', quote: 'hello' })
  await outbox.enqueue(input('req-00001'), { bot: 'alpha', quote: 'hello' })
  await until(() => sends === 1)
  await tick()
  assert.equal(sends, 1)
  assert.equal((await outbox.list()).length, 1)
})

test('a failure keeps the reply for Retry (same id); a stale question is not sent and not retried', async () => {
  let fail = true
  const outcomes: SendOutcome[] = [{ sent: false, stale: 'answered meanwhile' }]
  const settled: string[] = []
  const outbox = new Outbox({
    store: memoryStore(),
    send: async (entry) => {
      if (entry.input.picks.length) {
        return outcomes.shift()!
      }
      if (fail) {
        throw new Error('orca refused')
      }
      return { sent: true, quote: entry.input.text }
    },
    settled: (entry, state) => settled.push(`${entry.id}:${state}`)
  })
  await outbox.enqueue(input('req-00001'), { bot: 'alpha', quote: 'hello' })
  await drain()
  let [entry] = await outbox.list()
  assert.equal(entry!.state, 'failed')
  assert.equal(entry!.error, 'orca refused')
  fail = false
  await outbox.retry('req-00001')
  await drain()
  ;[entry] = await outbox.list()
  assert.equal(entry!.state, 'sent')
  await outbox.enqueue({ ...input('req-00002'), picks: [{ decision: 0, replies: [1] }] }, { bot: 'alpha', quote: 'Wait' })
  await drain()
  const stale = (await outbox.list())[1]!
  assert.equal(stale.state, 'stale')
  assert.deepEqual(settled, ['req-00001:sent', 'req-00002:stale'])
  // Only a failed reply goes back in the queue.
  assert.equal((await outbox.retry('req-00002')).state, 'stale')
})

test('after a restart: queued replies are sent, one under way is marked failed (never sent again on its own)', async () => {
  const store = memoryStore({
    [OUTBOX_KEY]: [
      { id: 'req-00001', number: 21, bot: 'alpha', quote: 'was going', at: 1, state: 'sending', input: input('req-00001') },
      { id: 'req-00002', number: 21, bot: 'alpha', quote: 'waiting', at: 2, state: 'queued', input: input('req-00002', 'waiting') },
      { id: 'bad id!', number: 21, bot: 'alpha', quote: 'x', at: 3, state: 'queued' }
    ]
  })
  const sent: string[] = []
  const outbox = new Outbox({
    store,
    send: async (entry) => {
      sent.push(entry.id)
      return { sent: true, quote: entry.input.text }
    },
    interrupted: 'interrupted'
  })
  await drain()
  const list = await outbox.list()
  assert.deepEqual(sent, ['req-00002'])
  assert.deepEqual(
    list.map((entry) => [entry.id, entry.state, entry.error]),
    [
      ['req-00001', 'failed', 'interrupted'],
      ['req-00002', 'sent', undefined]
    ]
  )
})

test('the earlier versions\' pending cards come along once, as sent', async () => {
  const store = memoryStore({ [LEGACY_PENDING_KEY]: [{ id: 'req-old-1', number: 25, bot: 'alpha', quote: 'old words', at: 5 }] })
  const outbox = new Outbox({ store, now: () => 10, send: async () => ({ sent: true, quote: '' }) })
  const list = await outbox.list()
  assert.deepEqual(list.map((entry) => [entry.id, entry.state, entry.quote]), [['req-old-1', 'sent', 'old words']])
  assert.deepEqual(store.values[LEGACY_PENDING_KEY], [])
})
