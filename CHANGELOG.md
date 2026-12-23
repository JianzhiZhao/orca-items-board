# Changelog

## 0.3.0-local.9 (local fork)

- Fixed: the chat name (and "Answer in Orca") did nothing. Orca runs a plugin's worker with
  `ELECTRON_RUN_AS_NODE=1`, and the worker passed it on when it handed `orca://bot/<id>?botItem=<n>` to
  the OS, so the Orca started by the link ran as plain Node, failed, and the running Orca never
  heard of the link. Programs the OS opens (Orca, a document's app, the file manager) no longer
  inherit `ELECTRON_*`, `NODE_OPTIONS` or `NODE_PATH`.
- After a press the box no longer claims the item opened (Orca doesn't tell the plugin): it says
  Orca was asked, and where to find the item by hand.

## 0.3.0-local.8 (local fork)

- The board always opens on All, like Orca's own Items. It used to reopen on the request chosen
  last time, so a board narrowed to a chat whose items were all closed (with Done and Canceled
  hidden) looked empty while Orca listed open items.
- A board narrowed to one request says so on the toolbar ("Only “…”", and how many of its items sit
  in hidden columns), with "Show all" to go back to All.
- A checked Planned gets its column even while no item is planned (it was left out whenever the
  count was 0). Unchecked, or never picked, it still shows only when an item is planned.
- "Items Board" on the left of the status bar opens the board. Orca has no way for a plugin to add a
  button to the left navigation rail; this needs Orca 1.4.300 or newer (status bar alignment).

## 0.3.0-local.7 (local fork)

- A comment's attachments (`orca bot item comment --file`, listed by the CLI as `data.images` with
  name, path and size) show on its card: images as thumbnails (press: full size; Esc or a press
  closes it), other files as name tags (press: opened by the system for documents and pictures, or
  shown in their folder for anything else). The worker reads them (`attachment.read`, base64
  pieces shown as `data:` URIs; `attachment.open`), only from Orca's `agent-session-attachments`
  folder (links followed first); images over 5 MB show by name only.
- "Columns" on the board's toolbar: check which status columns show. Kept in the plugin's storage;
  all by default; at least one stays; Show Needs You brings Needs you back; the request list still
  counts every item.

## 0.3.0-local.6 (local fork)

- A question's replies stand one per row, full width, as in Orca: number on the left, the label
  (with "Recommended" and a strong border on the recommended one), the detail on the next line in
  small type; the whole row is the button. Several questions keep a group each.
- The box opens at the newest activity (the bottom). A send or a pressed reply scrolls to the new
  card; a card that moves on or new activity keeps the box at the bottom if it was there, and
  leaves it alone if the owner scrolled up.

## 0.3.0-local.5 (local fork)

- No waiting on a send: a reply from the box (or a pressed reply) becomes a "You" card at the end of
  the activity at once ("Sending…", then "Sent to <bot>"), the box empties and takes the next words
  straight away, and the box may be closed or moved to another item.
- The worker sends replies from an outbox kept in the plugin's storage, in order, in the background
  (`reply.enqueue`, `reply.list`, `reply.retry`, event `replies.changed`). A failure turns the card
  red with Retry and keeps the words on the card, never in the box. A pressed reply's question is
  checked in the background: answered meanwhile, the card says it was not sent. The board's top
  shows "n sending".
- After a restart, replies not yet started are sent; one that was under way is marked failed (it
  may have gone out) and is only sent again on Retry. One request id is one send. The earlier
  "pending" cards are carried over once.

## 0.3.0-local.4 (local fork)

- Faster: a press or Send shows "Sending to …" and locks at once; only the outcome waits. The comment
  box is built once per board and a read updates only what changed in it, so typing, the caret,
  focus and an open file dialog survive a poll.
- Fewer CLI calls: the status bar's poll and each open board share one board read per poll period
  (reads used to run back to back); a box's history and a send no longer wait for a read under way;
  a comment uses the item as the board last read it (a pressed reply still reads the item first);
  the saved sending terminal is used without `terminal show`, and a new one is made only when a
  send is refused for it. After a send the board reads again 20 s later, not at once.
- "+": the file input lives as long as the board, so a pick always lands on the box on screen; the
  box says how many files are attached, and the worker logs each attachment it receives.
- A comment from the box no longer carries "問題：" (it used to carry the whole question event);
  only a pressed reply names its question line.

## 0.3.0-local.3 (local fork)

- Fix: the live board threw "Cannot access 'refreshSoon' before initialization" on open, because
  startLive() ran before the module-level declarations below it. They now come first, and a test
  keeps every module-level const/let above the board's start.

## 0.3.0-local.2 (local fork)

- A pressed reply says what happened right under the buttons (sending, sent, refused); a question
  answered in Orca, or an item no longer Needs you, shows its replies as Answered, not pressable.
  The worker reads the one item (not the whole board) before sending, and logs refusals.
- "+" attaches files (removable chips), sent with `--file`; it no longer opens Orca and closes the
  box. The chat link opens the item in Orca and keeps the box open.
- No double sends: the box and Send lock while sending; each send has an id the worker never sends
  twice; the same words again within two minutes are refused.
- A sent reply shows as a "You (sent…)" card until the bot records it on the item; the message asks
  the bot to record `You said in Bot Items Board: <words>` first.

## 0.3.0-local.1 (local fork)

- Reply from the box: a comment box on every item, and a Needs you question's replies as buttons on
  its card. Sent to the item's bot with `orca orchestration send --to bot:<id> --item <n>` from the
  plugin's own terminal; a message to the bot, not a comment on the item.
- The box drawn like Orca's item screen; Traditional Chinese (zh-TW) words.
- "Answer in Orca ↗" opens `orca://bot/<id>?botItem=<n>`.

## 0.3.0

- **Search the request list.** A field above the list narrows it as you type, with no delay.
  - It looks in request names (renames included), Item titles and numbers (`#123`), bots, chat
    names and last asks. Case and full-width or half-width forms don't matter (NFKC); every word
    must be found.
  - Matches are marked; when only an Item the row doesn't list matched, that Item is added as a
    line. Archived requests are searched too, and Archived opens for them.
  - "n of m requests" below the field, and **Clear search** when nothing matches.
  - `/` goes to the field; ↑ ↓ move, Enter chooses, Esc clears. Nothing narrows mid-IME
    conversion; the committed word does.
  - The chosen request stays chosen when the search hides it. The search isn't saved.
- Measured with 500 requests and 5,000 Items in Orca: about 6–8 ms per key (median; p95 under
  13 ms), within one frame, so there is no debounce. The list is now drawn a screenful (30 rows) at
  a time, more as it scrolls, with or without a search. Numbers in ADR 0015.
- Demo: `"many": true` for about twenty requests, `"search"` to type into the field.

## 0.2.1

- **Planned is the board's first column.** The columns are now Planned, Needs you, In progress,
  Waiting, Done and Canceled: not started first, closed last. Planned still shows only while some
  bot has a planned Item.
- The sidebar panel's counts follow the same order: Planned (when there are any) first.
- The demo data has a planned Item, so the demo board shows all six columns. The screenshots
  of the board are retaken with it.
- Columns can narrow to 155px (from 165px), so all six fit a 1280px-wide window beside the
  request list.

## 0.2.0

- **Request list.** A list of requests on the board's left; **All** comes first.
  - Every chat makes a request on its own. A group room's chats (one per bot) make a single request
    with every bot in the room.
  - Each request is named after its oldest Item, "+N more" when others followed. The newer Items'
    titles are its summary; a one-Item request shows its description's first line.
  - Rows show Item and Needs you counts; requests with Needs you stand out and come first.
  - The chat's name and bots are a small note. The chat's last ask (from `orca bot chats`) shows only
    when it reads like the owner's words: mail from Orca or bots, and text with ids, is left out.
  - No UUIDs or session ids are shown anywhere, in any text the board draws.
  - Choosing a request narrows the five columns to its Items. The choice is saved.
  - Edits:
    - rename a request;
    - merge it into another;
    - split it, by moving an Item to another request or to a new one from its box;
    - undo a request's edits.
  - Edits are kept in the plugin's settings (`settings:own`, no new access), so they survive
    refreshes and restarts. Clearing **Request edits** in Settings undoes them all.
  - Orca keeps at most 10,000 characters in a setting, so edits are saved compactly: short
    request ids, Items by number, moves grouped by request. An Item move takes about 4 characters.
    Edits that no longer do anything are tidied away, and older saves are rewritten on the first read.
  - A save Orca refuses, or an edit that would pass the limit, is shown on the board with what
    to do; nothing is dropped silently. Past 8,000 characters the board warns.
- **The board file moves to a folder of its own.**
  - The file now lives in the OS's app data folder (Linux `~/.local/share/orca-items-board`, macOS
    `~/Library/Application Support/orca-items-board`, Windows `%LOCALAPPDATA%\orca-items-board`).
  - That folder is registered once as a folder project (an existing one is reused) and hidden
    from the sidebar.
  - Files earlier versions wrote in Git checkouts' `.git` are removed, but only ones with the
    plugin's exact text.
  - New settings: **Board folder** and **Hide the board folder in the sidebar**.
- **Request edits move to the plugin's storage** (`storage:own`, new access to approve).
  - Older edits and the chosen request in Settings are moved over on the first load, then cleared.
  - The limit is now 256 KiB per value: a warning past 200,000 bytes, and refusals still show
    on the board.
- **Windows.**
  - `orca.cmd` is no longer run through a shell, which newer Node refuses. The launcher it names
    is run directly; `cmd.exe` with full escaping is only a fallback.
  - APPDATA and LOCALAPPDATA are filled in when missing.
  - URLs open with `rundll32 url.dll,FileProtocolHandler`.
  - Unit-tested only; not yet tried on a real Windows or Mac.
- **Last asks**: Orca's own resume prompt ("Continue where you left off.") is no longer shown as
  one.
- **Status bar `Needs you n` shows, it doesn't open.** Pressing it opens the board on **All**
  (leaving another or an archived request), makes the Needs you column glow and scroll into
  view, and focuses its first card (Enter opens it). No box opens by itself.
  - New command `Items: Show Needs You` does the same.
  - `Items: Answer Next Needs You` still opens the oldest Needs you box.
  - The panel's buttons are now **Open board** and **Show Needs you**.
- **Archived requests.** A request whose Items are all closed, the last one at least
  `archiveAfterDays` days ago (setting, 7 by default, 0 never), moves into a collapsed
  **Archived (n)** section. It is worked out on every read, so a new or reopened Item brings it
  back. **All** leaves archived requests out of its count (and says so) and off the board;
  choosing one shows its Items.
- **Demo.** Demo mode has made-up requests, a group room among them. New demo options:
  `request`, `edits`, `show` and `showArchived`; two archived demo requests.
- English and Japanese for everything new.

## 0.1.0

- First release:
  - the wide board, as a custom editor;
  - the floating box, with the history and the questions;
  - **Answer in Orca ↗**;
  - the status bar's `Needs you n`, the sidebar panel and the commands;
  - the first-run open, English and Japanese, and demo mode.
