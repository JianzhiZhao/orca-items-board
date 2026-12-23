// The wide board and its floating box in a real DOM (happy-dom): open, close, focus, keys.
import { Window } from 'happy-dom'
import { afterEach, assert, test } from 'orca/testing'
import { loadBoard, loadItemDetail } from '../src/board'
import { fixtureRunner } from '../src/fixtures/cli'
import type { BoardSnapshot, ItemEvent } from '../src/protocol'
import { mountBoardView, type BoardView } from './view'
import { editsSize, parseEdits, serializeEdits, type RequestEdits } from '../src/requests'

let window: Window | undefined
let view: BoardView | undefined
const opened: string[] = []
const botsOpened: number[] = []

afterEach(async () => {
  view?.dispose()
  view = undefined
  await window?.happyDOM.close()
  window = undefined
})

async function setup(): Promise<{ doc: Document; board: BoardSnapshot; details: number[] }> {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const details: number[] = []
  view = mountBoardView(doc, {
    now: () => 10_000,
    openExternal: (url) => opened.push(url),
    openBot: async (item) => {
      botsOpened.push(item.number)
      return { via: 'workspace' as const }
    },
    detail: async (number) => {
      details.push(number)
      return loadItemDetail(fixtureRunner(), number)
    }
  })
  view.update(board)
  return { doc, board, details }
}

function key(doc: Document, name: string, options: { shiftKey?: boolean; target?: Element } = {}): void {
  const event = new (doc.defaultView as unknown as typeof globalThis).KeyboardEvent('keydown', {
    key: name,
    shiftKey: options.shiftKey ?? false,
    bubbles: true,
    cancelable: true
  })
  ;(options.target ?? doc.activeElement ?? doc.body).dispatchEvent(event)
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const card = (doc: Document, n: number) => doc.querySelector<HTMLElement>(`.card[data-n="${n}"]`)!
const scrim = (doc: Document) => doc.querySelector<HTMLElement>('.scrim')!

test('draws a column per status with counts, waits and question hints', async () => {
  const { doc } = await setup()
  const headings = Array.from(doc.querySelectorAll('.col-h')).map((h) => h.textContent)
  // Planned is left out while it has no items.
  assert.deepEqual(headings, ['Needs you1', 'In progress1', 'Waiting1', 'Done1', 'Canceled1'])
  assert.match(card(doc, 7).textContent ?? '', /2 questions · replies/)
  assert.match(card(doc, 5).querySelector('.w')?.textContent ?? '', /CI on #12/)
  assert.match(doc.querySelector('.toolbar')?.textContent ?? '', /Needs you 1/)
})

test('a card opens the box; Esc closes it and focus returns to the card', async () => {
  const { doc, details } = await setup()
  card(doc, 7).focus()
  card(doc, 7).click()
  await settle()
  assert.equal(scrim(doc).hidden, false)
  assert.equal(view!.openNumber, 7)
  assert.equal(doc.querySelector('#f-title')?.textContent, 'Merge without the review?')
  // Focus moved into the box (its close button).
  assert.ok(doc.querySelector('.float')!.contains(doc.activeElement))
  assert.equal(doc.activeElement?.getAttribute('aria-label'), 'Close')
  // Needs you: the summary first, then the history once loaded.
  assert.equal(doc.querySelector('.f-main .blk-h')?.textContent, 'Question summary')
  assert.deepEqual(details, [7])
  assert.equal(doc.querySelectorAll('.ev').length, 5)
  key(doc, 'Escape')
  assert.equal(scrim(doc).hidden, true)
  assert.equal(doc.activeElement, card(doc, 7))
})

test('the close button and a press outside the box close it', async () => {
  const { doc } = await setup()
  card(doc, 7).click()
  doc.querySelector<HTMLElement>('[aria-label="Close"]')!.click()
  assert.equal(scrim(doc).hidden, true)
  card(doc, 5).click()
  assert.equal(view!.openNumber, 5)
  const outside = new (doc.defaultView as unknown as typeof globalThis).MouseEvent('mousedown', { bubbles: true })
  scrim(doc).dispatchEvent(outside)
  assert.equal(scrim(doc).hidden, true)
  assert.equal(doc.activeElement, card(doc, 5))
  // A press inside the box keeps it open.
  card(doc, 5).click()
  doc.querySelector('.float')!.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).MouseEvent('mousedown', { bubbles: true }))
  assert.equal(scrim(doc).hidden, false)
})

test('until Orca allows answers: replies to read, one "Answer in Orca ↗" button', async () => {
  const { doc } = await setup()
  card(doc, 7).click()
  const foot = doc.querySelector<HTMLElement>('.f-foot')!
  assert.equal(foot.hidden, false)
  assert.deepEqual(
    Array.from(foot.querySelectorAll('.q')).map((q) => q.textContent),
    ['Merge now?', 'Which labels?']
  )
  // Replies are a list, not buttons; the recommended one carries a badge.
  assert.deepEqual(
    Array.from(foot.querySelectorAll('.choices li')).map((li) => li.textContent),
    ['Merge now', 'Wait for MondayTwo daysRecommended', 'bug', 'ui']
  )
  assert.equal(foot.querySelectorAll('.opt').length, 0)
  assert.equal(foot.querySelector('.free'), null)
  // The only button in the answer area.
  const buttons = Array.from(foot.querySelectorAll<HTMLButtonElement>('button'))
  assert.deepEqual(
    buttons.map((button) => button.textContent),
    ['Answer in Orca ↗']
  )
  assert.match(foot.textContent ?? '', /Orca does not let plugins send answers yet, so you answer on the bot’s screen\./)
  // Digits do nothing here.
  key(doc, '1')
  assert.equal(foot.querySelector('[aria-pressed="true"]'), null)
  buttons[0]!.click()
  await settle()
  assert.deepEqual(botsOpened.splice(0), [7])
  // The box closes and the board says what to do on the bot's screen.
  assert.equal(scrim(doc).hidden, true)
  const notice = doc.querySelector<HTMLElement>('.notice.guide')!
  assert.equal(notice.hidden, false)
  assert.match(notice.textContent ?? '', /Opened alpha in Orca\. In the panel on the right, under Needs you, open #7 and answer there\./)
  notice.querySelector<HTMLButtonElement>('button')!.click()
  assert.equal(notice.hidden, true)
  // Other statuses have no answer area.
  card(doc, 5).click()
  assert.equal(foot.hidden, true)
  assert.equal(doc.querySelector('.waitbox')?.textContent, 'CI on #12; a wait wakes me')
})

test('the deep-link fallback says how to get there by hand', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  view = mountBoardView(doc, { now: () => 10_000, detail: () => new Promise(() => undefined), openBot: async () => ({ via: 'link' as const }) })
  view.update(board)
  card(doc, 7).click()
  doc.querySelector<HTMLButtonElement>('.f-foot .send')!.click()
  await settle()
  assert.match(doc.querySelector('.notice.guide')?.textContent ?? '', /If nothing changed, choose alpha under Bots on the left, then open #7/)
})

test('answering on: replies are buttons on the question card; a press (or its digit) sends it', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const sent: unknown[] = []
  let ids = 0
  view = mountBoardView(doc, {
    now: () => 10_000,
    newId: () => `req-${++ids}`,
    detail: (number) => loadItemDetail(fixtureRunner(), number),
    answerPreview: true,
    answer: async (_item, input) => {
      sent.push(input)
    }
  })
  view.update(board)
  card(doc, 7).click()
  await settle()
  // The asking event's card holds the replies, the recommended one marked.
  const ask = doc.querySelector<HTMLElement>('.tl .ev.ask')!
  const options = () => Array.from(doc.querySelectorAll<HTMLButtonElement>('.tl .ev.ask .opt'))
  assert.equal(options().length, 4)
  assert.equal(doc.querySelectorAll('.f-foot .opt').length, 0)
  assert.ok(options()[1]!.classList.contains('rec'))
  assert.match(options()[1]!.textContent ?? '', /Recommended/)
  assert.ok(ask)
  // 2 sends "Wait for Monday" at once; the card says so under the buttons.
  key(doc, '2')
  await settle()
  assert.deepEqual(sent.splice(0), [{ number: 7, questionId: 'e72', picks: [{ decision: 0, replies: [1] }], text: '', requestId: 'req-1', bot: 'alpha', quote: 'Wait for Monday' }])
  assert.equal(doc.querySelector('.tl .opt[data-ordinal="2"]')?.getAttribute('aria-pressed'), 'true')
  assert.match(doc.querySelector('.tl .qa-status')?.textContent ?? '', /Sent to alpha: Wait for Monday/)
  // Sent: the replies stay, pressed one marked, and take no more presses.
  assert.ok(options().every((option) => option.disabled))
  options()[3]!.click()
  await settle()
  assert.deepEqual(sent, [])
  // The comment box: Send waits for text; Ctrl+Enter (and Enter) sends it.
  const foot = doc.querySelector<HTMLElement>('.f-foot')!
  const send = () => foot.querySelector<HTMLButtonElement>('.send.round')!
  assert.equal(send().getAttribute('aria-label'), 'Send to alpha')
  assert.equal(send().disabled, true)
  const free = foot.querySelector<HTMLTextAreaElement>('.free')!
  assert.equal(free.placeholder, 'Add a comment…')
  free.value = 'and tag it'
  free.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('input', { bubbles: true }))
  assert.equal(send().disabled, false)
  free.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
  await settle()
  assert.deepEqual(sent.splice(0), [{ number: 7, questionId: 'e72', picks: [], text: 'and tag it', requestId: 'req-2', bot: 'alpha', quote: 'and tag it' }])
  assert.equal(foot.querySelector<HTMLTextAreaElement>('.free')!.value, '')
})

test('a press is taken at once; one the outbox refuses, or whose question was answered meanwhile, frees the buttons', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  let refreshed = 0
  let ids = 0
  let fail = true
  view = mountBoardView(doc, {
    now: () => 10_000,
    newId: () => `req-${++ids}`,
    detail: (number) => loadItemDetail(fixtureRunner(), number),
    answerPreview: true,
    afterSend: () => refreshed++,
    answer: async (_item, input) => {
      if (fail) {
        throw new Error('the outbox is not there')
      }
      return { id: input.requestId!, number: 7, bot: 'alpha', quote: input.quote ?? '', at: 10_000, state: 'queued' as const }
    }
  })
  view.update(board)
  card(doc, 7).click()
  await settle()
  doc.querySelector<HTMLButtonElement>('.tl .opt[data-ordinal="1"]')!.click()
  // At once: every button waits, the card says it is on its way, a card for the reply is there.
  assert.ok(Array.from(doc.querySelectorAll<HTMLButtonElement>('.tl .opt')).every((option) => option.disabled))
  assert.match(doc.querySelector('.tl .qa-status')?.textContent ?? '', /Sending…/)
  assert.match(doc.querySelector('.tl .ev.outbox.queued .ob-status')?.textContent ?? '', /Sending…/)
  await settle()
  await settle()
  // Refused: the card turns red with Retry; the buttons work again.
  assert.match(doc.querySelector('.tl .ev.outbox.failed .ob-status')?.textContent ?? '', /Not sent: the outbox is not there/)
  assert.ok(doc.querySelector('.tl .ev.outbox.failed .retry'))
  assert.ok(Array.from(doc.querySelectorAll<HTMLButtonElement>('.tl .ev.ask .opt')).every((option) => !option.disabled))
  assert.equal(refreshed, 1)
  // Pressed again, queued; then the outbox finds the question answered: not sent, said on the card.
  fail = false
  doc.querySelector<HTMLButtonElement>('.tl .opt[data-ordinal="2"]')!.click()
  await settle()
  view.setOutbox([{ id: 'req-2', number: 7, bot: 'alpha', quote: 'Wait for Monday', at: 10_000, state: 'stale', error: 'answered' }])
  assert.match(doc.querySelector('.tl .ev.outbox.stale .ob-status')?.textContent ?? '', /already answered; not sent/)
  assert.ok(Array.from(doc.querySelectorAll<HTMLButtonElement>('.tl .ev.ask .opt')).every((option) => !option.disabled))
})


test('replies stand one per row as in Orca: number, label, "Recommended", detail on its own line', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  view = mountBoardView(doc, { now: () => 10_000, detail: (number) => loadItemDetail(fixtureRunner(), number), answerPreview: true, answer: async () => undefined })
  view.update(board)
  card(doc, 7).click()
  await settle()
  const rows = Array.from(doc.querySelectorAll<HTMLButtonElement>('.tl .opts > .opt'))
  assert.equal(rows.length, 4)
  // Each row: its number first, then the words; the whole row is the button.
  assert.deepEqual(rows.map((row) => (row.children[0]!.classList.contains('n') ? row.children[0]!.textContent : null)), ['1', '2', '3', '4'])
  assert.ok(rows.every((row) => row.children.length === 2 && row.children[1]!.classList.contains('body')))
  const rec = rows[1]!
  assert.ok(rec.classList.contains('rec'))
  assert.equal(rec.querySelector('.label .tag')?.textContent, 'Recommended')
  assert.equal(rec.querySelector('.label .text')?.textContent, 'Wait for Monday')
  // A detail is below the label, not beside it.
  const withDetail = rows.find((row) => row.querySelector('.detail'))
  if (withDetail) {
    assert.equal(withDetail.querySelector('.body .detail')?.previousElementSibling?.className, 'label')
  }
  // Rows stack down the card, full width.
  const css = doc.querySelector('style')?.textContent ?? ''
  assert.match(css, /\.opts \{ display: flex; flex-direction: column;[^}]*width: 100%/)
  assert.match(css, /\.opt \{[^}]*width: 100%/)
})

test('the box opens at the newest activity, and a send brings the new card into view', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  view = mountBoardView(doc, { now: () => 10_000, newId: () => 'req-s1', detail: (number) => loadItemDetail(fixtureRunner(), number), answerPreview: true, answer: () => new Promise(() => undefined) })
  view.update(board)
  const body = doc.querySelector<HTMLElement>('.f-body')!
  let top = 0
  Object.defineProperty(body, 'scrollHeight', { get: () => 1_000, configurable: true })
  Object.defineProperty(body, 'clientHeight', { get: () => 300, configurable: true })
  Object.defineProperty(body, 'scrollTop', { get: () => top, set: (value: number) => (top = Math.min(value, 700)), configurable: true })
  card(doc, 7).click()
  await settle()
  assert.equal(top, 700)
  // Scrolled up to read older activity: a background change leaves it there.
  top = 100
  view.setOutbox([{ id: 'other-0001', number: 7, bot: 'alpha', quote: 'earlier', at: 9_000, state: 'sent' }])
  assert.equal(top, 100)
  // A send: down to the new card.
  const free = doc.querySelector<HTMLTextAreaElement>('.f-foot .free')!
  free.value = 'go'
  free.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('input'))
  doc.querySelector<HTMLButtonElement>('.f-foot .send.round')!.click()
  assert.equal(top, 700)
  // At the end: a card that moves on keeps it at the end.
  top = 690
  view.setOutbox([{ id: 'req-s1', number: 7, bot: 'alpha', quote: 'go', at: 10_000, state: 'sent' }])
  assert.equal(top, 700)
})

test('a comment\'s attachments: images as thumbnails (press: full size, Esc closes it, not the box), other files as tags', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const detail = await loadItemDetail(fixtureRunner(), 7)
  const events = [
    ...detail.events,
    {
      id: 'e80',
      kind: 'commented',
      at: 9_500,
      actor: { kind: 'bot' as const, botId: 'bot-alpha', botName: 'alpha', chatId: null },
      text: 'Screens attached',
      images: 3,
      attachments: [
        { name: 'shot.png', path: 'C:\\att\\u1\\shot.png', bytes: 1000 },
        { name: 'huge.png', path: 'C:\\att\\u1\\huge.png', bytes: 6 * 1024 * 1024 },
        { name: 'notes.pdf', path: 'C:\\att\\u1\\notes.pdf', bytes: 2048 }
      ]
    }
  ]
  const read: string[] = []
  const openedFiles: string[] = []
  view = mountBoardView(doc, {
    now: () => 10_000,
    detail: async () => ({ ...detail, events }),
    answerPreview: true,
    answer: async () => undefined,
    readAttachment: async (path) => {
      read.push(path)
      return 'data:image/png;base64,iVBORw0KGgo='
    },
    openAttachment: async (path) => {
      openedFiles.push(path)
    }
  })
  view.update(board)
  card(doc, 7).click()
  await settle()
  await settle()
  const files = doc.querySelector<HTMLElement>('.tl .files')!
  // One thumbnail (the big image is a tag), read once through the worker.
  assert.equal(files.querySelectorAll('.thumb img').length, 1)
  assert.equal(files.querySelector<HTMLImageElement>('.thumb img')!.getAttribute('src'), 'data:image/png;base64,iVBORw0KGgo=')
  assert.deepEqual(read, ['C:\\att\\u1\\shot.png'])
  assert.deepEqual(Array.from(files.querySelectorAll('.file-chip')).map((chip) => chip.textContent), ['📄 huge.png · 6.0 MB', '📄 notes.pdf · 2 KB'])
  // Press: full size over the board; Esc closes it and leaves the box open.
  files.querySelector<HTMLButtonElement>('.thumb')!.click()
  const lightbox = doc.querySelector<HTMLElement>('.lightbox')!
  assert.equal(lightbox.hidden, false)
  assert.equal(lightbox.querySelector('img')?.getAttribute('src'), 'data:image/png;base64,iVBORw0KGgo=')
  key(doc, 'Escape')
  assert.equal(lightbox.hidden, true)
  assert.equal(scrim(doc).hidden, false)
  // A file tag opens the file (the worker decides how).
  ;(files.querySelectorAll<HTMLButtonElement>('.file-chip')[1])!.click()
  await settle()
  assert.deepEqual(openedFiles, ['C:\\att\\u1\\notes.pdf'])
})

test('the shown columns: unchecked ones hide, the choice is saved, one always stays, Show Needs You brings it back', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const saved: string[][] = []
  view = mountBoardView(doc, {
    now: () => 10_000,
    detail: () => new Promise(() => undefined),
    shownStatuses: ['needs_you', 'in_progress', 'waiting'],
    onShownStatusesChange: (statuses) => {
      saved.push(statuses)
    }
  })
  view.update(board)
  const shownCols = () => Array.from(doc.querySelectorAll<HTMLElement>('.col')).map((col) => col.dataset.status)
  assert.deepEqual(shownCols(), ['needs_you', 'in_progress', 'waiting'])
  const box = (status: string) => doc.querySelector<HTMLInputElement>(`.cols-menu input[value="${status}"]`)!
  const W = doc.defaultView as unknown as typeof globalThis
  const toggle = (status: string) => {
    const input = box(status)
    input.checked = !input.checked
    input.dispatchEvent(new W.Event('change'))
  }
  assert.equal(box('done').checked, false)
  assert.match(doc.querySelector('.cols-pick summary')?.textContent ?? '', /Columns 3\/6/)
  toggle('done')
  assert.deepEqual(shownCols(), ['needs_you', 'in_progress', 'waiting', 'done'])
  assert.deepEqual(saved.at(-1), ['needs_you', 'in_progress', 'waiting', 'done'])
  toggle('in_progress')
  toggle('waiting')
  toggle('done')
  assert.deepEqual(shownCols(), ['needs_you'])
  // The last one can't go.
  assert.equal(box('needs_you').disabled, true)
  toggle('needs_you')
  assert.deepEqual(shownCols(), ['needs_you'])
  // Needs you hidden, then Show Needs You: it comes back.
  toggle('canceled')
  toggle('needs_you')
  assert.deepEqual(shownCols(), ['canceled'])
  view.showNeedsYou()
  assert.deepEqual(shownCols(), ['needs_you', 'canceled'])
  assert.deepEqual(saved.at(-1), ['needs_you', 'canceled'])
  // The request list still counts every item.
  assert.match(doc.querySelector('.req[data-req="all"]')?.textContent ?? '', /5/)
})

test('a checked Planned gets its column even with no planned item; unchecked it stays away', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  assert.equal(board.counts.planned, 0)
  view = mountBoardView(doc, {
    now: () => 10_000,
    detail: () => new Promise(() => undefined),
    shownStatuses: ['planned', 'needs_you', 'in_progress', 'waiting', 'done', 'canceled']
  })
  view.update(board)
  const shownCols = () => Array.from(doc.querySelectorAll<HTMLElement>('.col')).map((col) => col.dataset.status)
  assert.deepEqual(shownCols(), ['planned', 'needs_you', 'in_progress', 'waiting', 'done', 'canceled'])
  const W = doc.defaultView as unknown as typeof globalThis
  const box = doc.querySelector<HTMLInputElement>('.cols-menu input[value="planned"]')!
  box.checked = false
  box.dispatchEvent(new W.Event('change'))
  assert.deepEqual(shownCols(), ['needs_you', 'in_progress', 'waiting', 'done', 'canceled'])
  box.checked = true
  box.dispatchEvent(new W.Event('change'))
  assert.equal(shownCols()[0], 'planned')
})

test('a board narrowed to one request says so, counts what hidden columns hold, and goes back to All', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  view = mountBoardView(doc, { now: () => 10_000, detail: () => new Promise(() => undefined), selectedRequest: 'g:Launch', shownStatuses: ['needs_you'] })
  view.update(board)
  const toolbar = () => doc.querySelector('.toolbar')?.textContent ?? ''
  assert.match(toolbar(), /Only “/)
  assert.match(toolbar(), /in hidden columns/)
  doc.querySelector<HTMLButtonElement>('.toolbar .scope-all')!.click()
  assert.doesNotMatch(toolbar(), /Only “/)
  assert.ok(doc.querySelector('.req[data-req="all"]')?.classList.contains('on'))
})

test('a question no longer waiting (answered in Orca, or the item moved on) has no buttons', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const detail = await loadItemDetail(fixtureRunner(), 7)
  // The owner answered e72 in Orca; the board still says Needs you.
  const answered = [...detail.events, { id: 'e90', kind: 'commented', at: 9_990, actor: { kind: 'owner' as const }, text: 'Wait', answers: 'e72' }]
  view = mountBoardView(doc, { now: () => 10_000, detail: async () => ({ ...detail, events: answered }), answerPreview: true, answer: async () => undefined })
  view.update(board)
  card(doc, 7).click()
  await settle()
  assert.equal(doc.querySelectorAll('.tl .opt').length, 0)
  assert.match(doc.querySelector('.tl .ev.ask')?.textContent ?? '', /Answered/)
  // In progress now: no buttons either.
  view.close()
  view.update({ ...board, items: board.items.map((item) => (item.number === 7 ? { ...item, status: 'in_progress' as const, lastEventId: 'e91' } : item)) })
  card(doc, 7).click()
  await settle()
  assert.equal(doc.querySelectorAll('.tl .opt').length, 0)
})

test('Send empties the box at once: the next words can go while the first are on their way; a repeat is refused', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const sent: { text: string; requestId?: string }[] = []
  let ids = 0
  view = mountBoardView(doc, {
    now: () => 10_000,
    newId: () => `req-${++ids}`,
    detail: () => new Promise(() => undefined),
    answerPreview: true,
    // The outbox takes it and answers "queued"; sending goes on in the worker.
    answer: async (_item, input) => {
      sent.push(input)
      return { id: input.requestId!, number: 5, bot: 'alpha', quote: input.quote ?? '', at: 10_000, state: 'queued' as const }
    }
  })
  view.update(board)
  card(doc, 5).click()
  const foot = doc.querySelector<HTMLElement>('.f-foot')!
  const free = foot.querySelector<HTMLTextAreaElement>('.free')!
  const type = (text: string) => {
    free.value = text
    free.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('input', { bubbles: true }))
  }
  free.focus()
  type('ship it')
  foot.querySelector<HTMLButtonElement>('.send.round')!.click()
  // Synchronously, nothing awaited: the box is empty and free, the card says "Sending…".
  assert.equal(free.value, '')
  assert.equal(free.disabled, false)
  assert.equal(doc.activeElement, free)
  assert.equal(doc.querySelectorAll('.tl .ev.outbox').length, 1)
  assert.match(doc.querySelector('.tl .ev.outbox .ob-status')?.textContent ?? '', /Sending…/)
  assert.match(doc.querySelector('.toolbar')?.textContent ?? '', /1 sending/)
  // Enter again with the box empty sends nothing.
  key(doc, 'Enter', { target: free })
  // The next words go straight away, the first still on their way.
  type('and the docs')
  foot.querySelector<HTMLButtonElement>('.send.round')!.click()
  await settle()
  assert.deepEqual(sent.map((input) => [input.text, input.requestId]), [['ship it', 'req-1'], ['and the docs', 'req-2']])
  assert.match(doc.querySelector('.toolbar')?.textContent ?? '', /2 sending/)
  // The outbox sent both: the cards say so, the count goes.
  view.setOutbox([
    { id: 'req-1', number: 5, bot: 'alpha', quote: 'ship it', at: 10_000, state: 'sent' },
    { id: 'req-2', number: 5, bot: 'alpha', quote: 'and the docs', at: 10_000, state: 'sent' }
  ])
  assert.deepEqual(Array.from(doc.querySelectorAll('.tl .ev.outbox .ob-status')).map((node) => node.textContent), ['Sent to alpha', 'Sent to alpha'])
  assert.ok(!/sending/.test(doc.querySelector('.toolbar')?.textContent ?? ''))
  // The same words again right after: not sent, and said so.
  type('and the docs')
  foot.querySelector<HTMLButtonElement>('.send.round')!.click()
  await settle()
  assert.equal(sent.length, 2)
  assert.match(foot.textContent ?? '', /just sent to alpha; not sending them again/)
})

test('"+" attaches files (chips, removable) without closing the box; they go with the words', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const sent: unknown[] = []
  const uploaded: string[] = []
  const asked: number[] = []
  view = mountBoardView(doc, {
    now: () => 10_000,
    newId: () => 'req-f',
    detail: () => new Promise(() => undefined),
    openBot: async (item) => {
      asked.push(item.number)
      return { via: 'item' as const }
    },
    answerPreview: true,
    attach: async (file) => {
      uploaded.push(file.name)
      return `id-${file.name}`
    },
    answer: async (_item, input) => {
      sent.push(input)
    }
  })
  view.update(board)
  card(doc, 5).click()
  const foot = doc.querySelector<HTMLElement>('.f-foot')!
  const picker = foot.querySelector<HTMLInputElement>('input[type="file"]')!
  let opened = 0
  picker.click = () => {
    opened++
  }
  foot.querySelector<HTMLButtonElement>('.send.plus')!.click()
  assert.equal(opened, 1)
  assert.equal(scrim(doc).hidden, false)
  const W = doc.defaultView as unknown as typeof globalThis
  const files = [new W.File(['a'], 'a.png'), new W.File(['bb'], 'b.txt')]
  Object.defineProperty(picker, 'files', { value: files, configurable: true })
  picker.dispatchEvent(new W.Event('change'))
  assert.deepEqual(Array.from(foot.querySelectorAll('.chip-file')).map((chip) => chip.textContent?.split(' ·')[0]), ['a.png', 'b.txt'])
  foot.querySelector<HTMLButtonElement>('.chip-x[aria-label="Remove b.txt"]')!.click()
  assert.equal(foot.querySelectorAll('.chip-file').length, 1)
  assert.equal(scrim(doc).hidden, false)
  // Files alone can be sent; the chips go at once.
  assert.equal(foot.querySelector<HTMLButtonElement>('.send.round')!.disabled, false)
  foot.querySelector<HTMLButtonElement>('.send.round')!.click()
  assert.equal(foot.querySelectorAll('.chip-file').length, 0)
  await settle()
  await settle()
  assert.deepEqual(uploaded, ['a.png'])
  assert.deepEqual(sent, [{ number: 5, questionId: null, picks: [], text: '', requestId: 'req-f', files: ['id-a.png'], bot: 'alpha', quote: 'a.png', fileNames: ['a.png'] }])
  // The chat link opens the item in Orca and keeps the box open.
  doc.querySelector<HTMLButtonElement>('.f-side .linkbtn.chat')!.click()
  await settle()
  assert.equal(scrim(doc).hidden, false)
  // One press asks once, and the box says how to find the item if Orca shows nothing.
  assert.deepEqual(asked, [5])
  assert.match(foot.textContent ?? '', /Asked Orca to open #5 on the right\. Not there\? Choose alpha under Bots on the left, then the Home tab on the right, and open #5\./)
})

test('a changed poll while typing keeps the comment box itself: same text box, words, caret, focus and file input', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  view = mountBoardView(doc, {
    now: () => 10_000,
    detail: () => new Promise(() => undefined),
    answerPreview: true,
    attach: async (file) => `id-${file.name}`,
    answer: async () => undefined
  })
  view.update(board)
  card(doc, 5).click()
  const foot = doc.querySelector<HTMLElement>('.f-foot')!
  const free = foot.querySelector<HTMLTextAreaElement>('.free')!
  const picker = foot.querySelector<HTMLInputElement>('input[type="file"]')!
  free.focus()
  free.value = 'half a sent'
  free.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('input'))
  free.setSelectionRange(4, 4)
  // A read with item 5 changed (new activity): the box redraws the item, not the comment box.
  view.update({ ...board, items: board.items.map((item) => (item.number === 5 ? { ...item, title: 'Ship the fix (v2)', lastActivityAt: 9_999 } : item)) })
  assert.equal(foot.querySelector('.free'), free)
  assert.equal(foot.querySelector('input[type="file"]'), picker)
  assert.equal(free.value, 'half a sent')
  assert.equal(free.selectionStart, 4)
  assert.equal(doc.activeElement, free)
  // A file picked after that read lands on the box on screen, and says so.
  const W = doc.defaultView as unknown as typeof globalThis
  Object.defineProperty(picker, 'files', { value: [new W.File(['a'], 'a.png')], configurable: true })
  picker.dispatchEvent(new W.Event('change'))
  assert.equal(foot.querySelectorAll('.chip-file').length, 1)
  assert.match(foot.querySelector('.result')?.textContent ?? '', /1 file\(s\) attached/)
})

test('a reply\'s card follows the outbox, also on a new board, and goes once the bot records it', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const detail = { item: board.items.find((item) => item.number === 5)!, events: [] as ItemEvent[] }
  let events: ItemEvent[] = [{ id: 'e50', kind: 'commented', at: 8_000, actor: { kind: 'bot', botId: 'bot-alpha', botName: 'alpha', chatId: null }, text: 'Waiting on CI' }]
  const retried: string[] = []
  const make = () =>
    mountBoardView(doc, {
      now: () => 10_000,
      newId: () => 'req-p',
      detail: async () => ({ ...detail, events }),
      answerPreview: true,
      answer: async (_item, input) => ({ id: input.requestId!, number: 5, bot: 'alpha', quote: input.quote ?? '', at: 10_000, state: 'queued' as const }),
      retry: async (id) => {
        retried.push(id)
        return { id, number: 5, bot: 'alpha', quote: 'bump the version', at: 10_000, state: 'queued' as const }
      }
    })
  view = make()
  view.update(board)
  card(doc, 5).click()
  await settle()
  const foot = doc.querySelector<HTMLElement>('.f-foot')!
  const free = foot.querySelector<HTMLTextAreaElement>('.free')!
  free.value = 'bump the version'
  free.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('input', { bubbles: true }))
  foot.querySelector<HTMLButtonElement>('.send.round')!.click()
  const outboxCard = () => doc.querySelector<HTMLElement>('.tl .ev.outbox')
  assert.equal(outboxCard()?.querySelector('.who')?.textContent, 'You')
  assert.equal(outboxCard()?.querySelector('.md')?.textContent, 'bump the version')
  await settle()
  // The outbox could not send it: red, Retry through the outbox with the same id.
  view.setOutbox([{ id: 'req-p', number: 5, bot: 'alpha', quote: 'bump the version', at: 10_000, state: 'failed', error: 'orca refused' }])
  assert.match(outboxCard()?.textContent ?? '', /Not sent: orca refused/)
  assert.equal(free.value, '')
  outboxCard()!.querySelector<HTMLButtonElement>('.retry')!.click()
  assert.match(outboxCard()?.textContent ?? '', /Sending…/)
  await settle()
  assert.deepEqual(retried, ['req-p'])
  view.setOutbox([{ id: 'req-p', number: 5, bot: 'alpha', quote: 'bump the version', at: 10_000, state: 'sent' }])
  assert.match(outboxCard()?.textContent ?? '', /Sent to alpha/)
  // A new board (or after a restart) draws the outbox's cards.
  view.dispose()
  view = make()
  view.update(board)
  view.setOutbox([{ id: 'req-p', number: 5, bot: 'alpha', quote: 'bump the version', at: 10_000, state: 'sent' }])
  card(doc, 5).click()
  await settle()
  assert.ok(outboxCard())
  // The bot records it: the card goes.
  events = [...events, { id: 'e99', kind: 'commented', at: 10_000, actor: { kind: 'bot' as const, botId: 'bot-alpha', botName: 'alpha', chatId: null }, text: 'You said in Bot Items Board: bump the version' }]
  view.update({ ...board, items: board.items.map((item) => (item.number === 5 ? { ...item, lastEventId: 'e99' } : item)) })
  await settle()
  await settle()
  assert.equal(outboxCard(), null)
})

test('answering on, history still loading: the question card is drawn from the item', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  view = mountBoardView(doc, { now: () => 10_000, detail: () => new Promise(() => undefined), answerPreview: true, answer: async () => undefined })
  view.update(board)
  card(doc, 7).click()
  assert.equal(doc.querySelectorAll('.tl .ev-q .opt').length, 4)
  assert.equal(doc.querySelectorAll('.tl .ev').length, 0)
})

test('Traditional Chinese for a zh locale, statuses as Orca names them', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  view = mountBoardView(doc, {
    locale: 'zh-TW',
    now: () => 10_000,
    detail: (number) => loadItemDetail(fixtureRunner(), number),
    openBot: async () => ({ via: 'item' as const }),
    answer: async () => undefined
  })
  view.update(board)
  assert.equal(doc.documentElement.lang, 'zh-Hant')
  assert.deepEqual(
    Array.from(doc.querySelectorAll('.col-h')).map((h) => h.textContent),
    ['需要你1', '進行中1', '等待中1', '已完成1', '已取消1']
  )
  card(doc, 7).click()
  await settle()
  assert.equal(doc.querySelector('.f-meta .st')?.textContent, '需要你')
  assert.match(doc.querySelector('.f-meta')?.textContent ?? '', /項目 7 · Home/)
  assert.deepEqual(Array.from(doc.querySelectorAll('.f-side dt')).map((dt) => dt.textContent).slice(0, 2), ['負責人', '聊天'])
  assert.equal(doc.querySelector<HTMLTextAreaElement>('.f-foot .free')?.placeholder, '新增留言…')
  assert.match(doc.querySelector('.f-foot')?.textContent ?? '', /這會以訊息傳給 alpha，不是項目上的正式留言。/)
  // Status changes read as sentences, as in Orca.
  assert.ok(Array.from(doc.querySelectorAll('.ev.status .line')).some((line) => /alpha 將這個項目移到 /.test(line.textContent ?? '')))
})

test('local fork: every item has the text box (replies only for Needs you); a failed send stays on its card, not in the box', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const sent: unknown[] = []
  let fail = true
  view = mountBoardView(doc, {
    now: () => 10_000,
    newId: () => 'req-1',
    detail: () => new Promise(() => undefined),
    openBot: async () => ({ via: 'item' as const }),
    answer: async (_item, input) => {
      if (fail) {
        throw new Error('orca refused')
      }
      sent.push(input)
    }
  })
  view.update(board)
  // Waiting: no replies to pick, but a text box and the note that it's a message to the bot.
  card(doc, 5).click()
  const foot = doc.querySelector<HTMLElement>('.f-foot')!
  assert.equal(foot.hidden, false)
  assert.equal(foot.querySelectorAll('.opt').length, 0)
  assert.match(foot.textContent ?? '', /goes to alpha as a message, not as a comment on the item/)
  const free = foot.querySelector<HTMLInputElement>('.free')!
  free.value = 'please also bump the version'
  free.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('input', { bubbles: true }))
  foot.querySelector<HTMLButtonElement>('.send.round')!.click()
  // The owner types the next words meanwhile.
  free.value = 'next thought'
  free.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('input', { bubbles: true }))
  await settle()
  const failed = doc.querySelector<HTMLElement>('.tl .ev.outbox.failed')!
  assert.match(failed.textContent ?? '', /please also bump the version/)
  assert.match(failed.textContent ?? '', /Not sent: orca refused/)
  // The failure never overwrites what is being typed.
  assert.equal(free.value, 'next thought')
  fail = false
  failed.querySelector<HTMLButtonElement>('.retry')!.click()
  await settle()
  // The retry keeps the first try's id, so the worker never sends the same reply twice.
  assert.deepEqual(sent, [{ number: 5, questionId: null, picks: [], text: 'please also bump the version', requestId: 'req-1', bot: 'alpha', quote: 'please also bump the version' }])
  assert.match(doc.querySelector('.tl .ev.outbox')?.textContent ?? '', /Sent to alpha/)
  assert.equal(free.value, 'next thought')
})

test('arrows move within the column, and stop at its ends', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  // Three Needs you items, newest first.
  const items = [
    { ...board.items[0]!, number: 31, uid: 'a', title: 'A', lastActivityAt: 9_900 },
    { ...board.items[0]!, number: 32, uid: 'b', title: 'B', lastActivityAt: 9_800 },
    { ...board.items[0]!, number: 33, uid: 'c', title: 'C', lastActivityAt: 9_700 }
  ]
  view = mountBoardView(doc, {
    now: () => 10_000,
    detail: () => new Promise(() => undefined),
    // The answer-in-place UI has the free-text box this test types in.
    answerPreview: true,
    answer: async () => undefined
  })
  view.update({ ...board, items: [...items, ...board.items.slice(1)], counts: { ...board.counts, needs_you: 3 } })
  card(doc, 31).click()
  const prev = doc.querySelector<HTMLButtonElement>('[aria-label="Previous item"]')!
  const next = doc.querySelector<HTMLButtonElement>('[aria-label="Next item"]')!
  assert.equal(prev.disabled, true)
  key(doc, 'ArrowRight')
  assert.equal(view.openNumber, 32)
  next.click()
  assert.equal(view.openNumber, 33)
  assert.equal(next.disabled, true)
  key(doc, 'ArrowRight')
  assert.equal(view.openNumber, 33)
  key(doc, 'ArrowLeft')
  assert.equal(view.openNumber, 32)
  // Typing in the free-text box keeps arrows for the caret.
  const free = doc.querySelector<HTMLInputElement>('.free')!
  free.focus()
  key(doc, 'ArrowLeft', { target: free })
  assert.equal(view.openNumber, 32)
  // Closing returns focus to the card of the item now shown.
  key(doc, 'Escape')
  assert.equal(doc.activeElement, card(doc, 32))
})

test('Tab cycles inside the box', async () => {
  const { doc } = await setup()
  card(doc, 5).click()
  await settle()
  const float = doc.querySelector('.float')!
  const nodes = Array.from(float.querySelectorAll<HTMLButtonElement>('button')).filter((b) => !b.disabled && !b.closest('[hidden]'))
  // Close, the chat (opens the item in Orca) and the PR link (prev/next are disabled: Waiting has one item).
  assert.equal(nodes.length, 3)
  assert.match(nodes[1]!.textContent ?? '', /Launch/)
  nodes[2]!.click()
  assert.deepEqual(opened.splice(0), ['https://github.com/acme/app/pull/12'])
  nodes.at(-1)!.focus()
  key(doc, 'Tab')
  assert.equal(doc.activeElement, nodes[0])
  key(doc, 'Tab', { shiftKey: true })
  assert.equal(doc.activeElement, nodes.at(-1))
})

test('older history waits behind "Show N older events"', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const detail = await loadItemDetail(fixtureRunner(), 7)
  const many = Array.from({ length: 14 }, (_, i) => ({ ...detail.events[3]!, id: `e${100 + i}`, at: 1_000 + i }))
  view = mountBoardView(doc, { now: () => 10_000, detail: async () => ({ ...detail, events: many }) })
  view.update(board)
  card(doc, 7).click()
  await settle()
  assert.equal(doc.querySelectorAll('.ev').length, 10)
  const older = doc.querySelector<HTMLButtonElement>('.older')!
  assert.equal(older.textContent, 'Show 4 older events')
  older.click()
  assert.equal(doc.querySelectorAll('.ev').length, 14)
})

test('a new board keeps the box on its item and reloads a changed history', async () => {
  const { doc, board, details } = await setup()
  card(doc, 7).click()
  await settle()
  view!.update(board)
  await settle()
  assert.deepEqual(details, [7])
  const changed = board.items.map((item) => (item.number === 7 ? { ...item, lastEventId: 'e99', title: 'Renamed' } : item))
  view!.update({ ...board, items: changed, signature: 'x' })
  await settle()
  assert.equal(view!.openNumber, 7)
  assert.equal(doc.querySelector('#f-title')?.textContent, 'Renamed')
  assert.deepEqual(details, [7, 7])
})

test('Done and Canceled show their newest 20, the rest behind +N', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  const done = Array.from({ length: 25 }, (_, i) => ({ ...board.items[3]!, number: 100 + i, uid: `d${i}`, lastActivityAt: 5_000 - i }))
  view = mountBoardView(doc, { now: () => 10_000, detail: () => new Promise(() => undefined) })
  view.update({ ...board, items: [...board.items, ...done] })
  const col = doc.querySelector('.col[data-status="done"]')!
  assert.equal(col.querySelectorAll('.card').length, 20)
  const more = col.querySelector<HTMLButtonElement>('.more')!
  assert.equal(more.textContent, '+6 more')
  more.click()
  assert.equal(doc.querySelector('.col[data-status="done"]')!.querySelectorAll('.card').length, 26)
})

test('Japanese when Orca shows Japanese', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const board = await loadBoard(fixtureRunner(), () => 10_000)
  view = mountBoardView(doc, {
    locale: 'ja-JP',
    now: () => 10_000,
    detail: () => new Promise(() => undefined),
    openBot: async () => ({ via: 'workspace' as const })
  })
  view.update(board)
  assert.equal(doc.documentElement.lang, 'ja')
  assert.match(card(doc, 7).textContent ?? '', /質問 2 件 · 選択肢あり/)
  card(doc, 7).click()
  assert.equal(doc.activeElement?.getAttribute('aria-label'), '閉じる')
  assert.equal(doc.querySelector('.f-main .blk-h')?.textContent, '質問の要約')
  assert.equal(doc.querySelector('.f-foot .send')?.textContent, 'Orca で回答する ↗')
  assert.match(doc.querySelector('.f-foot')?.textContent ?? '', /いまの Orca ではプラグインから回答を送れないため、bot の画面で答えます。/)
  // Status names read as Orca shows them, in both languages.
  assert.equal(doc.querySelector('.st')?.textContent, 'Needs you')
})

test('a poll with nothing new keeps focus in the box', async () => {
  const { doc, board } = await setup()
  card(doc, 7).click()
  await settle()
  const go = doc.querySelector<HTMLButtonElement>('.f-foot .send')!
  go.focus()
  view!.update({ ...board, fetchedAt: 20_000 })
  assert.equal(doc.activeElement, go)
  // A changed item redraws the box.
  const changed = board.items.map((item) => (item.number === 7 ? { ...item, title: 'Renamed', lastEventId: 'e80' } : item))
  view!.update({ ...board, items: changed, signature: 'y' })
  assert.equal(doc.querySelector('#f-title')?.textContent, 'Renamed')
})

// The request list on the left.

async function withRequests(
  options: {
    edits?: RequestEdits
    selected?: string
    savedText?: string
    save?: (edits: RequestEdits) => Promise<unknown>
    snapshot?: BoardSnapshot
    limits?: { max: number; warn: number }
  } = {}
) {
  window = new Window()
  const doc = window.document as unknown as Document
  const snapshot = options.snapshot ?? (await loadBoard(fixtureRunner(), () => 10_000))
  const saved: { edits: RequestEdits[]; selected: string[] } = { edits: [], selected: [] }
  view = mountBoardView(doc, {
    now: () => 10_000,
    detail: () => new Promise(() => undefined),
    ...(options.edits ? { edits: options.edits } : {}),
    ...(options.selected ? { selectedRequest: options.selected } : {}),
    ...(options.savedText !== undefined ? { savedText: options.savedText } : {}),
    ...(options.limits ? { editsLimits: options.limits } : {}),
    onEditsChange: (edits) => {
      saved.edits.push(edits)
      return options.save?.(edits)
    },
    onSelectRequest: (id) => {
      saved.selected.push(id)
    }
  })
  view.update(snapshot)
  return { doc, snapshot, saved }
}

const rows = (doc: Document) =>
  Array.from(doc.querySelectorAll<HTMLElement>('.req')).map((row) => ({
    id: row.dataset.req,
    name: row.querySelector('.nm')?.textContent,
    on: row.classList.contains('on'),
    needs: row.classList.contains('needs')
  }))
const rowOf = (doc: Document, id: string) => doc.querySelector<HTMLElement>(`.req[data-req="${id}"]`)!
const cardNumbers = (doc: Document) => Array.from(doc.querySelectorAll<HTMLElement>('.card')).map((c) => Number(c.dataset.n)).sort((a, b) => a - b)
const change = (doc: Document, select: HTMLSelectElement, value: string) => {
  select.value = value
  select.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('change', { bubbles: true }))
}

test('All first, then one row per chat; a group room’s chats share one; Needs you stands out', async () => {
  const { doc } = await withRequests()
  assert.deepEqual(rows(doc), [
    { id: 'all', name: 'All', on: true, needs: true },
    { id: 'c:chat-home', name: 'Dropped idea +2 more', on: false, needs: true },
    { id: 'g:Launch', name: 'Ship the fix +1 more', on: false, needs: false }
  ])
  const launch = rowOf(doc, 'g:Launch')
  // The room's name and its bots are a small note; the newer items are the summary.
  assert.equal(launch.querySelector('.req-note')?.textContent, 'Launch · beta · alpha')
  assert.deepEqual(
    Array.from(launch.querySelectorAll('.req-sum li')).map((li) => li.textContent),
    ['Run QA']
  )
  assert.equal(launch.querySelector('.req-ask')?.textContent, 'Last askRun QA on the fix.')
  assert.equal(launch.querySelector('.req-count')?.textContent, '2 items')
  assert.equal(rowOf(doc, 'c:chat-home').querySelector('.req-count')?.textContent, '3 items · Needs you 1')
})

test('choosing a request narrows the board, and the choice is saved and restored', async () => {
  const { doc, saved } = await withRequests()
  assert.deepEqual(cardNumbers(doc), [1, 3, 5, 6, 7])
  rowOf(doc, 'g:Launch').querySelector<HTMLButtonElement>('.req-pick')!.click()
  assert.deepEqual(cardNumbers(doc), [5, 6])
  assert.deepEqual(saved.selected, ['g:Launch'])
  assert.equal(rows(doc).find((row) => row.on)?.id, 'g:Launch')
  view?.dispose()
  const again = await withRequests({ selected: 'g:Launch' })
  assert.deepEqual(cardNumbers(again.doc), [5, 6])
})

test('rename: Enter saves, Escape cancels', async () => {
  const { doc, saved } = await withRequests({ selected: 'g:Launch' })
  rowOf(doc, 'g:Launch').querySelector<HTMLButtonElement>('.req-tools .tbtn')!.click()
  let input = rowOf(doc, 'g:Launch').querySelector<HTMLInputElement>('input')!
  input.value = 'Launch week'
  input.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  assert.equal(rowOf(doc, 'g:Launch').querySelector('.nm')?.textContent, 'Launch week')
  assert.deepEqual(saved.edits.at(-1)?.names, { 'g:Launch': 'Launch week' })
  rowOf(doc, 'g:Launch').querySelector<HTMLButtonElement>('.req-tools .tbtn')!.click()
  input = rowOf(doc, 'g:Launch').querySelector<HTMLInputElement>('input')!
  input.value = 'Nope'
  input.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert.equal(rowOf(doc, 'g:Launch').querySelector('.nm')?.textContent, 'Launch week')
  // "Undo edits" brings the chat's name back.
  const undo = Array.from(rowOf(doc, 'g:Launch').querySelectorAll<HTMLButtonElement>('.tbtn')).find((b) => b.textContent === 'Undo edits')!
  undo.click()
  assert.equal(rowOf(doc, 'g:Launch').querySelector('.nm')?.textContent, 'Ship the fix +1 more')
})

test('merge: the selected request joins another, which stays selected', async () => {
  const { doc, saved } = await withRequests({ selected: 'g:Launch' })
  const merge = rowOf(doc, 'g:Launch').querySelector<HTMLSelectElement>('.req-tools select')!
  change(doc, merge, 'c:chat-home')
  assert.deepEqual(
    rows(doc).map((row) => row.id),
    ['all', 'c:chat-home']
  )
  assert.equal(rows(doc).find((row) => row.on)?.id, 'c:chat-home')
  assert.deepEqual(cardNumbers(doc), [1, 3, 5, 6, 7])
  assert.deepEqual(saved.edits.at(-1)?.merges, { 'g:Launch': 'c:chat-home' })
  assert.equal(saved.selected.at(-1), 'c:chat-home')
})

test('split: an item moves to a new request from its box, and back again', async () => {
  const { doc, saved } = await withRequests({ selected: 'c:chat-home' })
  card(doc, 7).click()
  const move = () => doc.querySelector<HTMLSelectElement>('.f-side select')!
  assert.equal(move().value, 'c:chat-home')
  change(doc, move(), '__new__')
  const id = Object.keys(saved.edits.at(-1)!.custom)[0]!
  assert.ok(id.startsWith('r:'))
  assert.equal(rowOf(doc, id).querySelector('.nm')?.textContent, 'Merge without the review?')
  // #7 left the selected request's board; its box stays open on it.
  assert.deepEqual(cardNumbers(doc), [1, 3])
  assert.equal(view!.openNumber, 7)
  assert.equal(move().value, id)
  change(doc, move(), 'c:chat-home')
  assert.deepEqual(saved.edits.at(-1)?.moves, {})
  assert.deepEqual(cardNumbers(doc), [1, 3, 7])
})

test('saved edits are replayed on the next load', async () => {
  const edits: RequestEdits = { v: 1, names: { 'c:chat-home': 'Merge plans' }, moves: {}, merges: { 'g:Launch': 'c:chat-home' }, custom: {} }
  const { doc } = await withRequests({ edits })
  assert.deepEqual(rows(doc).map((row) => row.name), ['All', 'Merge plans'])
})

test('the request list in Japanese', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  view = mountBoardView(doc, { locale: 'ja', now: () => 10_000, detail: () => new Promise(() => undefined), selectedRequest: 'g:Launch' })
  view.update(await loadBoard(fixtureRunner(), () => 10_000))
  assert.equal(doc.querySelector('.req-h')?.textContent, '依頼')
  assert.equal(rows(doc)[0]!.name, 'すべて')
  assert.equal(rows(doc)[1]!.name, 'Dropped idea ＋2 件')
  assert.equal(rowOf(doc, 'g:Launch').querySelector('.req-ask .lbl')?.textContent, '最後の依頼')
  assert.equal(rowOf(doc, 'g:Launch').querySelector('.req-count')?.textContent, 'Item 2 件')
  assert.equal(rowOf(doc, 'g:Launch').querySelector('.req-tools .tbtn')?.textContent, '名前を変える')
})

test('a refresh keeps a rename in progress and an open merge menu', async () => {
  const { doc, snapshot } = await withRequests({ selected: 'g:Launch' })
  rowOf(doc, 'g:Launch').querySelector<HTMLButtonElement>('.req-tools .tbtn')!.click()
  const input = rowOf(doc, 'g:Launch').querySelector<HTMLInputElement>('input')!
  input.focus()
  input.value = 'Launch we'
  view!.update({ ...snapshot, fetchedAt: 20_000 })
  assert.equal(rowOf(doc, 'g:Launch').querySelector('input'), input)
  assert.equal(input.value, 'Launch we')
  input.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  const merge = rowOf(doc, 'g:Launch').querySelector<HTMLSelectElement>('.req-tools select')!
  merge.focus()
  view!.update({ ...snapshot, fetchedAt: 30_000 })
  assert.equal(rowOf(doc, 'g:Launch').querySelector('.req-tools select'), merge)
})

test('arrows on the box’s request menu stay in the menu', async () => {
  const { doc } = await withRequests()
  card(doc, 5).click()
  const move = doc.querySelector<HTMLSelectElement>('.f-side select')!
  move.focus()
  key(doc, 'ArrowRight', { target: move })
  assert.equal(view!.openNumber, 5)
})

test('a partial read keeps the selection and the saved edits', async () => {
  const edits: RequestEdits = { v: 1, names: { 'g:Launch': 'Launch week' }, moves: {}, merges: {}, custom: {} }
  const { doc, snapshot, saved } = await withRequests({ edits, selected: 'g:Launch' })
  // beta and alpha's Launch items fail to read this time.
  const partial = {
    ...snapshot,
    items: snapshot.items.filter((item) => item.chat?.title !== 'Launch'),
    bots: snapshot.bots.map((bot) => (bot.name === 'beta' ? { ...bot, error: 'boom' } : bot))
  }
  view!.update(partial)
  assert.equal(saved.selected.length, 0)
  // An edit now keeps what this read can't see.
  rowOf(doc, 'c:chat-home')?.querySelector<HTMLButtonElement>('.req-pick')?.click()
  const renameButton = rowOf(doc, 'c:chat-home').querySelector<HTMLButtonElement>('.req-tools .tbtn')!
  renameButton.click()
  const input = rowOf(doc, 'c:chat-home').querySelector<HTMLInputElement>('input')!
  input.value = 'Home work'
  input.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  assert.deepEqual(saved.edits.at(-1)?.names, { 'g:Launch': 'Launch week', 'c:chat-home': 'Home work' })
  // The next full read shows Launch again, still renamed.
  view!.update(snapshot)
  assert.equal(rowOf(doc, 'g:Launch').querySelector('.nm')?.textContent, 'Launch week')
})

test('edits changed in Settings reach an open board without being saved back', async () => {
  const { doc, saved } = await withRequests()
  view!.replaceEdits({ v: 1, names: { 'g:Launch': 'From settings' }, moves: {}, merges: {}, custom: {} })
  assert.equal(rowOf(doc, 'g:Launch').querySelector('.nm')?.textContent, 'From settings')
  assert.equal(saved.edits.length, 0)
})

test('no UUID or session id anywhere on the board, whatever the data says', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const snapshot = await loadBoard(fixtureRunner(), () => 10_000)
  const id = '11111111-2222-4333-8444-555555555555'
  const items = snapshot.items.map((item) =>
    item.number === 6 ? { ...item, title: `Mail from orca_session_id:${id}`, chat: { id: `bot-group-member-${id}`, kind: 'chat', title: id } } : item
  )
  const chats = snapshot.chats.map((chat) => ({ ...chat, lastAsked: `──── From: ORCA_SESSION_ID:${id.toUpperCase()} ────` }))
  view = mountBoardView(doc, { now: () => 10_000, detail: () => new Promise(() => undefined), selectedRequest: 'all' })
  view.update({ ...snapshot, items, chats, errors: [`failed for ${id}`] })
  card(doc, 6).click()
  const text = doc.body.textContent ?? ''
  const attrs = Array.from(doc.querySelectorAll('[title],[aria-label]')).map((node) => `${node.getAttribute('title') ?? ''} ${node.getAttribute('aria-label') ?? ''}`).join(' ')
  const options = Array.from(doc.querySelectorAll('option')).map((o) => o.textContent).join(' ')
  for (const shown of [text, attrs, options]) {
    assert.equal(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i.test(shown), false, shown)
    assert.equal(/session[_ ]?id/i.test(shown), false, shown)
  }
  // The mail-like last ask isn't shown at all.
  assert.equal(doc.querySelectorAll('.req-ask').length, 0)
})

// Saving request edits: Orca keeps at most 10,000 characters in a plugin setting.

function renameVia(doc: Document, id: string, name: string): void {
  rowOf(doc, id).querySelector<HTMLButtonElement>('.req-pick')!.click()
  rowOf(doc, id).querySelector<HTMLButtonElement>('.req-tools .tbtn')!.click()
  const input = rowOf(doc, id).querySelector<HTMLInputElement>('input')!
  input.value = name
  input.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
}

/** A board of `n` items, each in a chat of its own. */
async function manyChats(n: number): Promise<BoardSnapshot> {
  const snapshot = await loadBoard(fixtureRunner(), () => 10_000)
  const base = snapshot.items[1]!
  const items = Array.from({ length: n }, (_, i) => ({
    ...base,
    uid: `u${i}`,
    number: 100 + i,
    status: 'in_progress' as const,
    chat: { id: `chat-${i}`, kind: 'chat', title: `Chat ${i}` }
  }))
  return { ...snapshot, items, counts: { ...snapshot.counts, needs_you: 0, in_progress: n } }
}

test('a save Orca refuses is shown, with what to do', async () => {
  const { doc } = await withRequests({ save: async () => Promise.reject(new Error('value is too long')) })
  renameVia(doc, 'g:Launch', 'Launch week')
  await settle()
  const problem = doc.querySelector<HTMLElement>('.notice.err')!
  assert.equal(problem.hidden, false)
  assert.equal(problem.getAttribute('role'), 'alert')
  assert.match(problem.textContent ?? '', /couldn't be saved \(value is too long\)/)
  assert.match(problem.textContent ?? '', /Undo some edits and try again/)
  // The edit still shows until the board closes.
  assert.equal(rowOf(doc, 'g:Launch').querySelector('.nm')?.textContent, 'Launch week')
})

const SMALL = { max: 9_500, warn: 8_000 }

test('an edit that would pass the limit is not kept, and says why', async () => {
  const snapshot = await manyChats(90)
  const long = 'x'.repeat(110)
  const names: Record<string, string> = {}
  for (let i = 0; i < 70; i++) {
    names[`c:chat-${i}`] = `${long}${i}`
  }
  const edits: RequestEdits = { v: 1, names, moves: {}, merges: {}, custom: {} }
  assert.ok(editsSize(edits) < SMALL.max)
  const { doc, saved } = await withRequests({ snapshot, edits, save: async () => undefined, limits: SMALL })
  let i = 70
  while (editsSize({ ...edits, names: { ...edits.names, [`c:chat-${i}`]: long } }) <= SMALL.max) {
    edits.names[`c:chat-${i}`] = long
    i++
  }
  view!.replaceEdits({ ...edits })
  renameVia(doc, `c:chat-${i}`, long)
  await settle()
  assert.equal(saved.edits.length, 0)
  assert.equal(rowOf(doc, `c:chat-${i}`).querySelector('.nm')?.textContent, 'Run QA')
  const problem = doc.querySelector<HTMLElement>('.notice.err')!
  assert.equal(problem.hidden, false)
  assert.match(problem.textContent ?? '', /wasn't kept/)
  assert.match(problem.textContent ?? '', /Undo edits/)
})

test('nearly full: a warning after the save', async () => {
  const snapshot = await manyChats(90)
  const names: Record<string, string> = {}
  for (let i = 0; editsSize({ v: 1, names, moves: {}, merges: {}, custom: {} }) < SMALL.warn; i++) {
    names[`c:chat-${i}`] = 'y'.repeat(100)
  }
  const { doc } = await withRequests({ snapshot, edits: { v: 1, names, moves: {}, merges: {}, custom: {} }, save: async () => undefined, limits: SMALL })
  renameVia(doc, 'c:chat-89', 'One more')
  await settle()
  const problem = doc.querySelector<HTMLElement>('.notice.warn')!
  assert.equal(problem.hidden, false)
  assert.match(problem.textContent ?? '', /Request edits are using [\d,]+ of 9,500 bytes/)
})

test('an older save is rewritten compactly on the first full read', async () => {
  const snapshot = await loadBoard(fixtureRunner(), () => 10_000)
  const item7 = snapshot.items.find((item) => item.number === 7)!
  const savedText = JSON.stringify({ v: 1, names: { 'group:Launch': 'Launch week' }, moves: { [item7.uid]: 'group:Launch' }, merges: {}, custom: {} })
  const { saved } = await withRequests({ snapshot, edits: parseEdits(savedText), savedText })
  assert.equal(saved.edits.length, 1)
  assert.equal(serializeEdits(saved.edits[0]!), '{"v":2,"n":{"g:Launch":"Launch week"},"m":{"g:Launch":[7]}}')
  // A save already in the compact form is left alone.
  view?.dispose()
  const again = await withRequests({ snapshot, edits: parseEdits(serializeEdits(saved.edits[0]!)), savedText: serializeEdits(saved.edits[0]!) })
  assert.equal(again.saved.edits.length, 0)
})

test('saving problems in Japanese', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  view = mountBoardView(doc, {
    locale: 'ja',
    now: () => 10_000,
    detail: () => new Promise(() => undefined),
    onEditsChange: async () => Promise.reject(new Error('too long'))
  })
  view.update(await loadBoard(fixtureRunner(), () => 10_000))
  renameVia(doc, 'g:Launch', '発売週')
  await settle()
  assert.match(doc.querySelector('.notice.err')?.textContent ?? '', /依頼の編集を保存できませんでした（too long）/)
})

// Archived requests.

async function withArchived(options: { days?: number; selected?: string; locale?: string } = {}) {
  window = new Window()
  const doc = window.document as unknown as Document
  const snapshot = await loadBoard(fixtureRunner(), () => 10_000)
  const base = snapshot.items.find((item) => item.number === 3)!
  const old = [
    { ...base, uid: 'o1', number: 51, title: 'Old start', status: 'done' as const, closedAt: 1_000, createdAt: 500, chat: { id: 'old-chat', kind: 'chat', title: 'Old' } },
    { ...base, uid: 'o2', number: 52, title: 'Old end', status: 'canceled' as const, closedAt: 2_000, createdAt: 600, chat: { id: 'old-chat', kind: 'chat', title: 'Old' } }
  ]
  const full = { ...snapshot, items: [...snapshot.items, ...old], counts: { ...snapshot.counts, done: snapshot.counts.done + 1, canceled: snapshot.counts.canceled + 1 } }
  const saved: string[] = []
  view = mountBoardView(doc, {
    ...(options.locale ? { locale: options.locale } : {}),
    now: () => 2_000 + 10 * 86_400_000,
    detail: () => new Promise(() => undefined),
    ...(options.days !== undefined ? { archiveAfterDays: options.days } : {}),
    ...(options.selected ? { selectedRequest: options.selected } : {}),
    onSelectRequest: (id) => {
      saved.push(id)
    }
  })
  view.update(full)
  return { doc, saved }
}

test('All leaves out archived requests and says so; their items stay off the board', async () => {
  const { doc } = await withArchived()
  const all = rowOf(doc, 'all')
  assert.equal(all.querySelector('.req-count')?.textContent, '5 items · Needs you 1')
  assert.equal(all.querySelector('.req-note')?.textContent, 'Not counting 1 archived request')
  assert.match(doc.querySelector('.toolbar')?.textContent ?? '', /5 items · 3 bots · 1 archived/)
  assert.deepEqual(cardNumbers(doc), [1, 3, 5, 6, 7])
  // Collapsed at first: the heading says how many and why.
  const head = doc.querySelector<HTMLButtonElement>('.req-arch')!
  assert.equal(head.getAttribute('aria-expanded'), 'false')
  assert.equal(head.querySelector('.ttl')?.textContent, 'Archived (1)')
  assert.equal(head.querySelector('.hint')?.textContent, 'Every item closed 7+ days ago · 2 items')
  assert.equal(doc.querySelector('.req[data-req="c:old-chat"]'), null)
})

test('opening Archived shows its requests; choosing one shows its closed items', async () => {
  const { doc, saved } = await withArchived()
  doc.querySelector<HTMLButtonElement>('.req-arch')!.click()
  const row = rowOf(doc, 'c:old-chat')
  assert.ok(row.classList.contains('archived'))
  assert.equal(row.querySelector('.nm')?.textContent, 'Old start +1 more')
  assert.match(row.querySelector('.req-note:last-child')?.textContent ?? '', /^All closed · last 10d ago$/)
  row.querySelector<HTMLButtonElement>('.req-pick')!.click()
  assert.deepEqual(saved, ['c:old-chat'])
  assert.deepEqual(cardNumbers(doc), [51, 52])
  // The section stays open while its request is selected, even after a refresh.
  view?.dispose()
  const again = await withArchived({ selected: 'c:old-chat' })
  assert.equal(again.doc.querySelector('.req-arch')?.getAttribute('aria-expanded'), 'true')
  assert.deepEqual(cardNumbers(again.doc), [51, 52])
})

test('archive days 0 lists everything; changing the setting moves requests back', async () => {
  const { doc } = await withArchived({ days: 0 })
  assert.equal(doc.querySelector('.req-arch'), null)
  assert.ok(rowOf(doc, 'c:old-chat'))
  view!.setArchiveAfterDays(7)
  assert.ok(doc.querySelector('.req-arch'))
  assert.equal(doc.querySelector('.req[data-req="c:old-chat"]'), null)
})

test('Archived in Japanese', async () => {
  const { doc } = await withArchived({ locale: 'ja' })
  assert.equal(doc.querySelector('.req-arch .ttl')?.textContent, 'アーカイブ済み（1）')
  assert.equal(rowOf(doc, 'all').querySelector('.req-note')?.textContent, 'アーカイブ済みの依頼 1 件は数えていません')
})

// The status bar's and the panel's "show me Needs you".

test('showing Needs you: back to All, no box, the column glows, its first card has focus', async () => {
  const { doc, saved } = await withRequests({ selected: 'g:Launch' })
  // A box is open and another request is chosen: both give way.
  card(doc, 5).click()
  assert.equal(view!.openNumber, 5)
  const shown = view!.showNeedsYou()
  assert.equal(shown, 1)
  assert.equal(view!.openNumber, null)
  assert.equal(scrim(doc).hidden, true)
  assert.equal(rows(doc).find((row) => row.on)?.id, 'all')
  assert.equal(saved.selected.at(-1), 'all')
  const col = doc.querySelector<HTMLElement>('.col[data-status="needs_you"]')!
  assert.ok(col.classList.contains('flash'))
  assert.equal(doc.activeElement, card(doc, 7))
  assert.ok(card(doc, 7).classList.contains('target'))
  // Enter on it (a press) opens its box.
  card(doc, 7).click()
  assert.equal(view!.openNumber, 7)
  // The glow survives a refresh while it lasts.
  view!.close()
  view!.update(await loadBoard(fixtureRunner(), () => 10_000))
  assert.ok(doc.querySelector('.col[data-status="needs_you"]')!.classList.contains('flash'))
})

test('showing Needs you also leaves an archived request', async () => {
  const { doc } = await withArchived({ selected: 'c:old-chat' })
  assert.deepEqual(cardNumbers(doc), [51, 52])
  assert.equal(doc.querySelector('.req-arch')?.getAttribute('aria-expanded'), 'true')
  assert.equal(view!.showNeedsYou(), 1)
  assert.equal(rows(doc).find((row) => row.on)?.id, 'all')
  // Archived folds away; the list is back at All.
  assert.equal(doc.querySelector('.req-arch')?.getAttribute('aria-expanded'), 'false')
  assert.deepEqual(cardNumbers(doc), [1, 3, 5, 6, 7])
  assert.equal(doc.activeElement, card(doc, 7))
})

test('showing Needs you with nothing waiting still lands on All and the column', async () => {
  window = new Window()
  const doc = window.document as unknown as Document
  const snapshot = await loadBoard(fixtureRunner(), () => 10_000)
  const calm = { ...snapshot, items: snapshot.items.filter((item) => item.status !== 'needs_you'), counts: { ...snapshot.counts, needs_you: 0 } }
  view = mountBoardView(doc, { now: () => 10_000, detail: () => new Promise(() => undefined), selectedRequest: 'g:Launch' })
  view.update(calm)
  assert.equal(view.showNeedsYou(), 0)
  assert.ok(doc.querySelector('.col[data-status="needs_you"]')!.classList.contains('flash'))
  assert.equal(rows(doc).find((row) => row.on)?.id, 'all')
})

// Planned is the board's first column when any bot has a planned Item.

async function withPlanned(): Promise<{ doc: Document; board: BoardSnapshot }> {
  window = new Window()
  const doc = window.document as unknown as Document
  const snapshot = await loadBoard(fixtureRunner(), () => 10_000)
  const base = snapshot.items.find((item) => item.status === 'in_progress')!
  const planned = [
    { ...base, number: 61, uid: 'p1', title: 'Planned one', status: 'planned' as const, lastActivityAt: 9_950 },
    { ...base, number: 62, uid: 'p2', title: 'Planned two', status: 'planned' as const, lastActivityAt: 9_940 }
  ]
  const board = { ...snapshot, items: [...snapshot.items, ...planned], counts: { ...snapshot.counts, planned: 2 } }
  view = mountBoardView(doc, { now: () => 10_000, detail: () => new Promise(() => undefined) })
  view.update(board)
  return { doc, board }
}

test('Planned comes first, before Needs you, and counts in All and the toolbar', async () => {
  const { doc, board } = await withPlanned()
  const headings = Array.from(doc.querySelectorAll('.col-h')).map((h) => h.textContent)
  assert.deepEqual(headings, ['Planned2', 'Needs you1', 'In progress1', 'Waiting1', 'Done1', 'Canceled1'])
  assert.equal(doc.querySelector('.col')?.getAttribute('data-status'), 'planned')
  assert.equal(rowOf(doc, 'all').querySelector('.req-count')?.textContent, `${board.items.length} items · Needs you 1`)
  assert.match(doc.querySelector('.toolbar')?.textContent ?? '', new RegExp(`· ${board.items.length} items ·`))
})

test('in Planned, arrows move between planned Items only', async () => {
  const { doc } = await withPlanned()
  card(doc, 61).click()
  key(doc, 'ArrowRight')
  assert.equal(view!.openNumber, 62)
  key(doc, 'ArrowRight')
  assert.equal(view!.openNumber, 62)
  key(doc, 'ArrowLeft')
  key(doc, 'ArrowLeft')
  assert.equal(view!.openNumber, 61)
})

test('showing Needs you with Planned first: the board scrolls back to its start and Needs you gets the focus', async () => {
  const { doc } = await withPlanned()
  const board = doc.querySelector<HTMLElement>('.board')!
  board.scrollLeft = 300
  assert.equal(view!.showNeedsYou(), 1)
  assert.equal(board.scrollLeft, 0)
  const cols = Array.from(doc.querySelectorAll<HTMLElement>('.col')).map((col) => col.dataset.status)
  assert.deepEqual(cols.slice(0, 2), ['planned', 'needs_you'])
  assert.ok(doc.querySelector('.col[data-status="needs_you"]')!.classList.contains('flash'))
  assert.equal(doc.activeElement, card(doc, 7))
})
