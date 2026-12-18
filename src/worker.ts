// The plugin's worker: answers the board and the panel with every bot's Items, read through the
// `orca` CLI. Orca gives plugins no Item API or events, so it polls: the status bar item's
// "Needs you n" is kept current while the plugin is enabled. Reads within a few seconds share one
// result, and each item's history is cached by its newest event id.
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
import { CliError, loadBoard, loadItemDetail, type OrcaRunner } from './board'
import {
  BOARD_FILE_NAME,
  boardFolderPath,
  botFolderWorkspace,
  ensureBoardFolder,
  findFolderRepo,
  folderWorkspace,
  removeLegacyBoardFiles,
  type AgentRow,
  type RepoRow,
  type Worktree
} from './board-file'
import { sendAnswer, sendFromOwnTerminal } from './answer'
import { AttachmentStore } from './attachments'
import { Outbox, type SendOutcome } from './outbox'
import { cliRunner, openWithOs, resolveOrca, revealWithOs } from './cli'
import { checkedAttachment, readImagePiece, safeToOpen } from './item-files'
import { botItemUrl } from './links'
import { langOf, translator, type Lang } from './i18n'
import { hideIds } from './requests'
import type { AnswerInput, BoardItem, BoardSnapshot, ItemDetail } from './protocol'

/** A read that ended less than this long ago answers a board that isn't forcing a read. One read
 *  takes several seconds of CLI calls, so the status bar's poll and each open board's poll share
 *  one read per poll period instead of reading back to back. */
const BOARD_FRESH_MIN_MS = 10_000
/** How long before the next poll a read still counts as fresh. */
const BOARD_FRESH_MARGIN_MS = 5_000
const DETAIL_CACHE_MAX = 50
const DEFAULT_POLL_SECONDS = 30
const STATUS_ITEM = 'needs-you'
/** First-run open: tries while Orca's window is still coming up. */
const FIRST_OPEN_TRIES = 5
const FIRST_OPEN_RETRY_MS = 3_000


/** What a command asks an open (or opening) board to show. */
type BoardFocus = { kind: 'item'; number: number } | { kind: 'needsYou' }

/** The Needs you item waiting longest: the one to answer next. */
export function oldestNeedsYou(items: readonly BoardItem[]): BoardItem | null {
  return items
    .filter((item) => item.status === 'needs_you')
    .reduce<BoardItem | null>((oldest, item) => (!oldest || item.lastActivityAt < oldest.lastActivityAt ? item : oldest), null)
}

/**
 * Opens the board once when the flag is on. The flag is cleared before opening, so a failure never
 * turns into an open on every start; Orca's window may still be coming up, so it tries a few times.
 */
export async function openOnFirstRun(deps: {
  flag: () => Promise<unknown>
  clear: () => Promise<unknown>
  open: () => Promise<void>
  log: (line: string) => void
  tries?: number
  retryMs?: number
}): Promise<boolean> {
  if ((await deps.flag().catch(() => false)) !== true) {
    return false
  }
  await deps.clear()
  const tries = deps.tries ?? FIRST_OPEN_TRIES
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      await deps.open()
      deps.log('opened the board on first run')
      return true
    } catch (error) {
      deps.log(`first-run open, attempt ${attempt}: ${error instanceof Error ? error.message : String(error)}`)
      if (attempt < tries) {
        await new Promise((resolve) => setTimeout(resolve, deps.retryMs ?? FIRST_OPEN_RETRY_MS))
      }
    }
  }
  return false
}

function pluginDir(): string | undefined {
  try {
    return dirname(fileURLToPath(import.meta.url))
  } catch {
    return undefined
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  /** The read under way, if any: every caller shares it. */
  let boardRead: { at: number; value: Promise<BoardSnapshot> } | null = null
  /** The last read that ended, and when: answers right away, without waiting for one under way. */
  let lastBoard: { at: number; value: BoardSnapshot } | null = null
  /** The poll period, as the setting said last. */
  let pollMs = DEFAULT_POLL_SECONDS * 1000
  let lastSignature: string | null = null
  const details = new Map<number, { lastEventId: string | null; value: ItemDetail }>()
  /** What a command asked the board to show (an item's box, or the Needs you column); the board
   *  takes it once. */
  let pendingFocus: BoardFocus | null = null
  /** Orca's display language, as the last board or panel reported it; English until then. */
  let lang: Lang = 'en'
  const t = (...args: Parameters<ReturnType<typeof translator>>): string => translator(lang)(...args)

  async function runner(): Promise<OrcaRunner> {
    const configured = await orca.settings.get('orcaPath')
    const binary = resolveOrca(typeof configured === 'string' ? configured : undefined)
    if (!binary) {
      throw new CliError(t('cliNotFound'), 'cli_not_found')
    }
    return cliRunner(binary)
  }

  async function readBoard(): Promise<BoardSnapshot> {
    let run: OrcaRunner
    try {
      run = await runner()
    } catch (error) {
      const empty = await loadBoard(async () => {
        throw error
      })
      return { ...empty, errors: [error instanceof Error ? error.message : String(error)] }
    }
    const started = Date.now()
    const snapshot = await loadBoard(run)
    orca.log(
      `board read: ${snapshot.bots.length} bots, ${snapshot.items.length} items, ${Date.now() - started} ms, signature ${snapshot.signature}`
    )
    if (snapshot.signature !== lastSignature) {
      lastSignature = snapshot.signature
      orca.panels.post('board.changed', {
        signature: snapshot.signature,
        fetchedAt: snapshot.fetchedAt
      })
    }
    return snapshot
  }

  function board(force = false): Promise<BoardSnapshot> {
    const now = Date.now()
    // A read under way answers everyone, forced or not: never two at once.
    if (boardRead) {
      return boardRead.value
    }
    const freshMs = Math.max(BOARD_FRESH_MIN_MS, pollMs - BOARD_FRESH_MARGIN_MS)
    if (!force && lastBoard && now - lastBoard.at < freshMs) {
      return Promise.resolve(lastBoard.value)
    }
    const value = readBoard()
    const read = { at: now, value }
    boardRead = read
    value.then(
      (snapshot) => {
        lastBoard = { at: Date.now(), value: snapshot }
        showNeedsYou(snapshot)
      },
      () => undefined
    )
    void value.finally(() => {
      if (boardRead === read) {
        boardRead = null
      }
    }).catch(() => undefined)
    return value
  }

  orca.panels.handle('board.get', async (input) => {
    if (typeof input?.locale === 'string' && input.locale) {
      const next = langOf(input.locale)
      if (next !== lang) {
        lang = next
        if (lastBoard) {
          showNeedsYou(lastBoard.value)
        }
      }
    }
    return board(input?.force === true)
  })

  function showNeedsYou(snapshot: BoardSnapshot): void {
    const count = snapshot.counts.needs_you
    const failed = snapshot.errors.length > 0
    void orca.host
      .call('statusBar.update', {
        id: STATUS_ITEM,
        text: failed ? 'Needs you ?' : t('needsYouCount', { n: count }),
        tone: failed ? 'danger' : count > 0 ? 'warning' : 'neutral',
        tooltip: failed
          ? t('tipFailed', { error: hideIds(snapshot.errors[0] ?? '') })
          : count > 0
            ? t('tipWaiting', { n: count })
            : t('tipNone')
      })
      .catch((error: unknown) => orca.log(`statusBar.update failed: ${String(error)}`))
  }

  /** The board folder's project, registered once (an existing registration is reused), and hidden
   *  from the sidebar when Orca allows it: it holds nothing but the board file. */
  let boardProject: { repoId: string; workspaceId: string; folder: string } | null = null
  async function boardWorkspace(run: OrcaRunner): Promise<{ workspaceId: string; folder: string }> {
    const configured = await orca.settings.get('boardFolder')
    const folder = boardFolderPath({ configured: typeof configured === 'string' ? configured : undefined })
    ensureBoardFolder(folder)
    if (boardProject && boardProject.folder === folder) {
      return boardProject
    }
    // On the computer Orca runs on (no --environment): never an SSH or WSL host.
    const listed = (await run(['repo', 'list', '--json'])) as { repos?: RepoRow[] } | null
    let repo = findFolderRepo(listed?.repos ?? [], folder)
    if (!repo) {
      const added = (await run(['repo', 'add', '--path', folder, '--kind', 'folder', '--json'])) as { repo?: RepoRow } | null
      repo = added?.repo ?? null
      orca.log(`registered the board folder as a folder project: ${repo?.id ?? '?'}`)
    }
    if (!repo) {
      throw new CliError(t('noBoardFolder', { path: folder }), 'no_workspace')
    }
    const trees = (await run(['worktree', 'list', '--json'])) as { worktrees?: Worktree[] } | null
    const workspaceId = folderWorkspace(trees?.worktrees ?? [], repo.id)
    if (!workspaceId) {
      throw new CliError(t('noBoardFolder', { path: folder }), 'no_workspace')
    }
    // project.setHidden came with Orca 1.4.259; older Orca just lists the folder project.
    if (orca.host.has('project.setHidden') && (await orca.settings.get('hideBoardFolder').catch(() => true)) !== false) {
      await orca.host
        .call('project.setHidden', { projectId: repo.id, hidden: true })
        .catch((error: unknown) => orca.log(`could not hide the board folder: ${String(error)}`))
    }
    boardProject = { repoId: repo.id, workspaceId, folder }
    return boardProject
  }

  /** Opens the board file in its folder workspace. */
  async function openBoard(focus: BoardFocus | null): Promise<string> {
    const run = await runner()
    const place = await boardWorkspace(run)
    pendingFocus = focus
    await orca.host.call('workspace.open', { workspaceId: place.workspaceId })
    await orca.host.call('editor.open', { workspaceId: place.workspaceId, path: BOARD_FILE_NAME })
    if (focus !== null) {
      // A board already open takes it now; one just opening asks for it once it has loaded.
      orca.panels.post('board.focus', focus.kind === 'item' ? { number: focus.number } : { number: null, needsYou: true })
    }
    orca.log(`opened the board${focus === null ? '' : focus.kind === 'item' ? ` (item ${focus.number})` : ' (Needs you)'}`)
    return place.folder
  }

  // Earlier versions kept the board file inside a Git checkout's .git folder. Remove the ones the
  // plugin wrote (exact text only), once per worker start.
  void (async () => {
    try {
      const trees = (await (await runner())(['worktree', 'list', '--json'])) as { worktrees?: Worktree[] } | null
      for (const file of removeLegacyBoardFiles(trees?.worktrees ?? [])) {
        orca.log(`removed an old board file: ${file}`)
      }
    } catch (error) {
      orca.log(`could not look for old board files: ${String(error)}`)
    }
  })()

  async function openNext(): Promise<BoardItem | null> {
    const next = oldestNeedsYou((await board(true)).items)
    await openBoard(next ? { kind: 'item', number: next.number } : null)
    return next
  }

  /** The status bar and the panel: the board on All, the Needs you column shown, its first card
   *  focused. No box opens; Enter on the card does that. */
  async function openAtNeedsYou(): Promise<number> {
    const count = (await board()).counts.needs_you
    await openBoard({ kind: 'needsYou' })
    return count
  }

  orca.commands.register('items-board.open', async () => {
    await openBoard(null)
    return t('boardOpened')
  })

  orca.commands.register('items-board.showNeedsYou', async () => {
    const count = await openAtNeedsYou()
    return count > 0 ? t('needsYouShown', { n: count }) : t('tipNone')
  })

  orca.commands.register('items-board.answerNext', async () => {
    const next = await openNext()
    return next ? t('itemOpened', { n: next.number, bot: next.bot.name }) : t('tipNone')
  })

  // The sidebar panel's buttons: the same as the commands.
  orca.panels.handle('board.open', async (input) => {
    if (input?.needsYou) {
      await openAtNeedsYou()
      return { file: '', number: null }
    }
    if (input?.next) {
      const next = await openNext()
      return { file: '', number: next?.number ?? null }
    }
    return { file: await openBoard(null), number: null }
  })

  // The status bar keeps the worker running: poll so "Needs you n" stays current.
  const poll = async (): Promise<void> => {
    const seconds = await orca.settings.get('pollSeconds').catch(() => undefined)
    pollMs = (typeof seconds === 'number' && seconds >= 10 ? seconds : DEFAULT_POLL_SECONDS) * 1000
    await board().catch(() => undefined)
    setTimeout(() => void poll(), pollMs)
  }
  void poll()

  // The first time the plugin runs after it is enabled, open the board once. The flag is a
  // setting (settings:own), so the person can also turn it back on in Settings.
  void openOnFirstRun({
    flag: () => orca.settings.get('openOnFirstRun'),
    clear: () => orca.settings.set('openOnFirstRun', false),
    open: () => openBoard(null).then(() => undefined),
    log: (line) => orca.log(line)
  })

  // `orca://bot/<id>` opens the bot's Home in Orca. Orca's deep link names an item only for an
  // outside thread's conversation, so a Home-chat item can't be opened directly.
  orca.panels.handle('bot.open', async ({ botId, botName, chatId }) => {
    if (typeof botId !== 'string' || !/^[A-Za-z0-9-]{1,128}$/.test(botId)) {
      throw new CliError('bot.open takes a bot id', 'invalid_argument')
    }
    // A bot's Home is a folder workspace; showing it is what the sidebar does. The deep link does
    // nothing visible while a file tab (such as this board) is in front, so it is only the fallback.
    try {
      const listed = (await (await runner())(['agent', 'list', '--json'])) as { agents?: AgentRow[] } | null
      const workspaceId = botFolderWorkspace(listed?.agents ?? [], botName, chatId)
      if (workspaceId) {
        await orca.host.call('workspace.open', { workspaceId })
        orca.log(`opened ${botName ?? botId}'s home: ${workspaceId}`)
        return { via: 'workspace' as const, workspaceId }
      }
    } catch (error) {
      orca.log(`opening ${botName ?? botId}'s home failed, using the link: ${error instanceof Error ? error.message : String(error)}`)
    }
    const url = `orca://bot/${botId}`
    await openWithOs(url)
    orca.log(`opened ${url}`)
    return { via: 'link' as const, url }
  })

  // Local fork: "Answer in Orca ↗" shows the item itself in Orca's right-hand panel.
  orca.panels.handle('item.open', async ({ botId, number }) => {
    const url = botItemUrl(botId, number)
    if (!url) {
      throw new CliError('item.open takes a bot id and a positive item number', 'invalid_argument')
    }
    await openWithOs(url)
    orca.log(`opened ${url}`)
    return { url }
  })

  // Local fork: the box's reply goes to the item's bot as a message. The body is written to a file
  // in the board's own folder (removed after) and passed with --body-file.
  /** The board folder, as the setting says now. */
  async function boardFolder(): Promise<string> {
    const configured = await orca.settings.get('boardFolder').catch(() => undefined)
    return boardFolderPath({ configured: typeof configured === 'string' ? configured : undefined })
  }
  let filesFolder = join(boardFolderPath(), '.replies', 'files')
  const attachments = new AttachmentStore(() => filesFolder)

  // Local fork: the box's "+" uploads a picked file in base64 pieces (the frame never has its path).
  orca.panels.handle('reply.attach', async (input) => {
    filesFolder = join(await boardFolder(), '.replies', 'files')
    switch (input?.op) {
      case 'begin': {
        const id = attachments.begin(input.name, input.size)
        orca.log(`attaching a file (${Number(input.size) || 0} bytes) for a reply: ${id}`)
        return { id }
      }
      case 'chunk':
        attachments.chunk(input.id, input.data)
        return { id: input.id }
      case 'end':
        attachments.end(input.id)
        return { id: input.id }
      case 'drop':
        attachments.drop(input.id)
        return { id: input.id }
      default:
        throw new CliError('reply.attach takes begin, chunk, end or drop', 'invalid_argument')
    }
  })

  // Local fork: the box's replies go into the outbox and are answered at once; the outbox sends them
  // in order, in the background (each send is a CLI call of a few seconds). The body is written to a
  // file in the board's own folder (removed after) and passed with --body-file.
  async function sendOne(input: AnswerInput): Promise<SendOutcome> {
    const number = input.number
    const started = Date.now()
    const run = await runner()
    // The board's last read, without waiting for one under way.
    const known = lastBoard?.value ?? null
    const botNames = new Map((known?.bots ?? []).map((bot) => [bot.id, bot.name]))
    const picking = (input.picks?.length ?? 0) > 0
    const row = known?.items.find((entry) => entry.number === number) ?? null
    // A pressed reply is checked against the item as it is now (a question answered meanwhile is not
    // sent); a comment only needs the item's bot and title, which the board already has.
    const [item, place] = await Promise.all([
      picking || !row ? loadItemDetail(run, number, botNames).then((detail) => detail.item) : Promise.resolve(row),
      boardWorkspace(run)
    ])
    if (picking && (item.status !== 'needs_you' || (item.question?.eventId ?? null) !== (input.questionId ?? null))) {
      orca.log(`reply on item ${number} not sent: its question was answered meanwhile (${item.status})`)
      return { sent: false, stale: t('questionGone', { n: number, status: t(`st_${item.status}` as Parameters<typeof t>[0]) }) }
    }
    filesFolder = join(place.folder, '.replies', 'files')
    const files = attachments.files(input.files)
    // The CLI sends only from a terminal: the plugin's own, in the board's folder workspace. The
    // saved one is used as it is; a new one is made only when a send is refused for it.
    const message = await sendFromOwnTerminal(
      run,
      orca.storage,
      place.workspaceId,
      (from) => sendAnswer(run, join(place.folder, '.replies'), item, input, from, files),
      (line) => orca.log(line)
    )
    orca.log(`sent a reply on item ${number} to ${item.bot.name}${files.length ? ` with ${files.length} file(s)` : ''} in ${Date.now() - started} ms`)
    return { sent: true, bot: item.bot.name, quote: message.quote }
  }

  const outbox = new Outbox({
    store: orca.storage,
    send: async (entry) => {
      try {
        return await sendOne(entry.input)
      } catch (error) {
        orca.log(`reply on item ${entry.number} failed: ${error instanceof Error ? `${(error as { code?: string }).code ?? ''} ${error.message}` : String(error)}`)
        throw error
      }
    },
    settled: (entry) => {
      for (const id of entry.input.files ?? []) {
        attachments.drop(id)
      }
    },
    onChange: (entries) => orca.panels.post('replies.changed', { entries }),
    log: (line) => orca.log(line),
    interrupted: 'interrupted'
  })

  orca.panels.handle('reply.enqueue', async (input) => {
    const number = input?.number
    if (!Number.isSafeInteger(number) || number <= 0) {
      throw new CliError('reply.enqueue takes a positive item number', 'invalid_argument')
    }
    const text = (s: unknown, max: number): string => (typeof s === 'string' ? s.slice(0, max) : '')
    const { bot, quote, fileNames, ...answer } = input
    const names = Array.isArray(fileNames) ? fileNames.filter((name): name is string => typeof name === 'string').slice(0, 10).map((name) => name.slice(0, 200)) : []
    const entry = await outbox.enqueue(answer, {
      bot: text(bot, 200) || '?',
      quote: text(quote, 20_000) || (typeof answer.text === 'string' ? answer.text.slice(0, 20_000) : ''),
      files: names
    })
    orca.log(`queued reply ${entry.id} on item ${number}${names.length ? ` with ${names.length} file(s)` : ''}`)
    return entry
  })

  // Local fork: files attached to items' comments, read only from Orca's attachments folder.
  orca.panels.handle('attachment.read', async (input) => readImagePiece(input?.path, input?.offset))

  orca.panels.handle('attachment.open', async (input) => {
    const file = checkedAttachment(input?.path)
    if (safeToOpen(file.path)) {
      await openWithOs(file.path)
      orca.log(`opened an attachment with the system: ${file.path.split(/[\\/]/).pop()}`)
      return { via: 'open' as const }
    }
    // Programs and scripts are never run from here: their folder is shown instead.
    await revealWithOs(file.path)
    orca.log(`showed an attachment in its folder: ${file.path.split(/[\\/]/).pop()}`)
    return { via: 'folder' as const }
  })

  orca.panels.handle('reply.list', async () => ({ entries: await outbox.list() }))

  orca.panels.handle('reply.retry', async (input) => {
    const id = typeof input?.id === 'string' ? input.id : ''
    const entry = await outbox.retry(id)
    orca.log(`reply ${id} on item ${entry.number}: sending again`)
    return entry
  })

  orca.panels.handle('board.takeFocus', async (input) => {
    const focus = pendingFocus
    pendingFocus = null
    if (focus !== null) {
      orca.log(`board took ${focus.kind === 'item' ? `item ${focus.number}` : 'Needs you'} (${input?.via ?? 'unknown'})`)
    }
    return focus?.kind === 'needsYou' ? { number: null, needsYou: true } : { number: focus?.number ?? null }
  })

  orca.panels.handle('item.detail', async ({ number }) => {
    if (!Number.isInteger(number) || number <= 0) {
      throw new CliError('item.detail takes a positive item number', 'invalid_argument')
    }
    // The board's row says the newest event; an unchanged item answers from cache.
    // The board's last read, without waiting for one under way (that wait held the history back).
    const board = lastBoard?.value ?? null
    const row = board?.items.find((item) => item.number === number)
    const cached = details.get(number)
    if (cached && row && row.lastEventId === cached.lastEventId) {
      return cached.value
    }
    const botNames = new Map((board?.bots ?? []).map((bot) => [bot.id, bot.name]))
    const value = await loadItemDetail(await runner(), number, botNames)
    details.delete(number)
    details.set(number, { lastEventId: value.item.lastEventId, value })
    while (details.size > DETAIL_CACHE_MAX) {
      details.delete(details.keys().next().value!)
    }
    return value
  })
}
