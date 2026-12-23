# Bot Items Board

> **本機 fork（0.3.0-local.7）。** 這是社群 plugin `penguinwokrs.items-board` 0.3.0（v0.3.0）
> 的本機修改版，只給這台電腦自己用，不要推回原作者的 repo。和原版的差別：
>
> - **在浮動視窗直接回覆。** 每個項目的浮動視窗底部都有「新增留言…」輸入框（Enter 或
>   Ctrl+Enter 送出，Shift+Enter 換行）。Needs you 項目的選項按鈕顯示在活動裡那則問題的卡片上，
>   建議的選項有標記，點一下（或按 1–9）就送出，按鈕下方會顯示「傳送中／已傳給…／無法送出：…」。
>   問題已經回答過（在 Orca 回答、或項目已不是 Needs you）時，選項只顯示為「已回答」，不能再點。
> - **選項和 Orca 一樣垂直排列。** 每個選項獨占一整列、寬度撐滿卡片：左邊是編號，接著是選項文字，
>   說明在下一行用小字；建議的選項標「建議」並有醒目邊框；整列都可以點。多個問題各自一組。
> - **自動捲到最底。** 打開浮動視窗時停在最新的活動（最底下）；送出留言或點選項後捲到最底，看得到新卡片；
>   卡片狀態更新或有新事件時，原本就在最底下的會保持在最底，往上捲在看舊紀錄的不會被拉下來。
> - **留言的附件。** 項目留言附的檔案（`orca bot item comment --file`）顯示在那則活動卡片裡：圖片顯示縮圖
>   （最大寬 360px，點了放大，Esc 或點一下關閉），其他檔案顯示檔名小標籤，點了用系統打開（文件、圖片等），
>   程式或腳本類只會在檔案總管中顯示位置、不會執行。檔案由 worker 讀取，只允許 Orca 的
>   `agent-session-attachments` 資料夾底下的檔案；超過 5 MB 的圖片只顯示檔名。
> - **顯示的狀態。** 看板右上「顯示的狀態」可勾選要顯示的欄（已規劃、需要你、進行中、等待中、已完成、已取消），
>   選擇存在 plugin 自己的 storage，預設全部顯示，至少保留一欄。「Show Needs You」時若「需要你」被隱藏會自動打開；
>   左邊請求清單的計數不受影響。
> - **附加檔案。** 留言框左下的「+」開檔案選擇，選的檔案顯示在輸入框上方（可移除），送出時以
>   `--file` 一起傳給 Bot（每個檔案最多 10 MB，合計 25 MB，最多 10 個）。
> - **送出後的暫時卡片。** 送出成功後，活動最底下會出現「你（已傳給 <Bot>，等待 Bot 記錄）」卡片
>   （存在 plugin 自己的 storage），等 Bot 在項目上留下對應的 `You said in Bot Items Board: …` 留言後
>   自動拿掉。
> - **送出不用等。** 按送出（或點選項）後，留言立刻變成活動最底下的「你」卡片（小字「傳送中…」，
>   送到後變「已傳給 <Bot>」），輸入框和附件馬上清空，可以接著打下一則，也可以關掉視窗或換項目。
>   實際傳送由 worker 的背景佇列依序處理（存在 plugin 自己的 storage）；失敗時卡片變紅並有「重試」，
>   原文留在卡片上，不會蓋掉輸入框裡正在打的字。點選項時「問題還在不在」改在背景確認，已被回答就標成
>   「這題已回答，沒有送出」。看板頂端顯示「n 則傳送中」。plugin 重啟後，還沒開始送的會繼續送；
>   送到一半的標成失敗（可能已送出，請確認後再按重試），不會自動重送。同一個 requestId 只會送一次。
> - **反應即時。** 留言框不會因為重讀資料而重建。
>   留言框整個看板只建一次：定時重讀資料時只更新有變的部分，打字、游標、焦點和正在開的檔案視窗
>   都不受影響。看板資料一個輪詢週期只讀一次（狀態列和看板共用），送出時直接用存好的寄件
>   terminal，不再每次先查一次。
> - **留言不帶「問題：」。** 只有按選項回答時，訊息才會寫「問題：<那一題>」和「選擇：…」；
>   從留言框送的文字只有主人的話。
> - **不會重複送出。** 送出中留言框和按鈕都會鎖住；每次送出帶一個 id，worker 不會把同一個 id 送兩次；
>   兩分鐘內同一段文字再按送出會被擋下並說明。
> - **浮動視窗改成 Orca 項目畫面的樣式**：「#編號 標題」、狀態徽章、「項目 N · chat」、負責人／
>   聊天／完成的定義、活動卡片與連接線、Markdown 內文。配色用 Orca 的 `--orca-*` 主題變數。
> - **繁體中文介面**：Orca 介面語言是 `zh*` 時顯示 zh-TW。
> - **在 Orca 打開項目。** 資訊區的聊天名稱會開 `orca://bot/<botId>?botItem=<n>`，讓 Orca 右側直接打開
>   那個項目；浮動視窗保持開著，打到一半的留言不會不見。Orca 不會回報有沒有打開，所以按了之後
>   視窗下方會寫手動找到項目的方法（左側 Bots 選 Bot，右側 Home 分頁）。
>
> **回覆的限制：** Orca 不讓 CLI 和 plugin 用主人的身分在項目上留言（`bots.items.owner.comment`），
> 所以這裡送出的是**一則給擁有那個項目的 Bot 的訊息**，不是項目上的正式留言：
> `orca orchestration send --from <plugin 的 terminal> --to bot:<botId> --item <n> --type handoff
> --subject '主人在 Bot Items Board 回覆：<標題>' --body-file <暫存檔> [--file <附件>]…`。內文最後會請 Bot
> 先在項目上留言記錄主人的話（`You said in Bot Items Board: <原文>`），所以看板和 Orca 右側之後都看得到。訊息會進到擁有那個項目的 chat
> （那個 chat 不在了就進 Home Chat）。項目本身要等 Bot 處理後才會更新。內文寫到看板資料夾裡的
> `.replies/` 暫存檔再用 `--body-file` 傳，送完就刪；所有參數以 argv 陣列直接交給 orca，不經過 shell。
> Orca 的 `orchestration send` 需要一個寄件的 terminal，plugin 會在自己的看板資料夾 workspace 開一個
> 標題為「Bot Items Board」的 terminal（不切換、不搶焦點），handle 存在 plugin 自己的 storage，之後
> 重複使用；只有送出時因為那個 terminal 不在了而被拒，才重開一個並重送一次。要求的權限和原版相同。


An [Orca](https://orca.dev) plugin that puts every bot's Items on this computer on one wide board,
by status, and keeps what you need to answer a **Needs you** Item one click away: the question's
summary, the Item's history, and the bot's suggested replies.

The interface is in **English and Japanese**. It follows Orca's display language: Japanese when
Orca is in Japanese, English otherwise. The status bar's tooltip is English until the board or the
panel has been opened once, since only they can see Orca's language.

![Six status columns of Items from four demo bots, Planned first](images/board.png)

![The board narrowed to one request, chosen in the list on the left](images/requests.png)

![A Needs you Item open in a floating box with its questions and replies](images/needs-you.png)

## What it does

- **Requests (left list).** Every chat makes a request on its own; a group room's chats make one
  request with every bot in the room. **All** comes first.
  - A request is named after its oldest Item (the one it started with), with "+N more" when
    others followed; the newer Items' titles are listed under it. A request of one Item shows the
    first line of its description instead. A name you give it wins.
  - Each row also shows how many Items it holds and how many need you. Rows with Needs you stand
    out and come first.
  - In small print: the chat's own name (Home, a room's title) and the bots, and the chat's
    **last ask** only when it reads like your own words. Orca's "last asked" is the chat's last
    incoming message, often mail from Orca or another bot. Those, and anything with ids, are
    never shown. No UUID or session id appears anywhere on the board.
  - Choose a row to narrow the board's columns to that request's Items. The choice is saved.
  - **Archived.** A request whose Items are all closed (Done or Canceled), the last one closed at
    least **Archive requests after (days)** ago (7 by default; 0 never archives), moves into a
    collapsed **Archived (n)** section at the bottom of the list. Nothing is saved for this: a new
    or reopened Item brings the request straight back. **All** doesn't count archived requests
    (its row says how many it leaves out) and leaves their Items off the board; choose an
    archived request to see them.
  - Fix them by hand: **Rename**; **Merge into…** another request; split by moving an Item to
    another request, or to a **New request**, from the **Request** menu in its box; **Undo edits**
    puts a request back. Edits are saved and replayed on every refresh.
  - **Search.** The field above the list narrows it with every key you type:
    - it looks in the request's name, its Items' titles and numbers (`#123`), its bots, its chats'
      names and its last ask;
    - case doesn't matter, nor full-width or half-width forms; every word you type must be found;
    - matches are marked, and an Item the row doesn't list is added as one line when only it
      matched; archived requests are searched too, and Archived opens for them;
    - "n of m requests" shows below the field; **Clear search** when nothing matches;
    - `/` goes to the field, ↑ ↓ move through the rows, Enter chooses one, Esc clears (and on an
      empty field leaves it). While an IME converts, the list waits for the committed word;
    - the chosen request stays chosen when the search hides it, and the search isn't saved.

  ![The list narrowed to "release": seven of 21 requests, the matches marked](docs/images/request-search.png)

- **Board (main area).** The columns are Planned (when there are any), Needs you, In progress,
  Waiting, Done and Canceled: not started first, closed last. Each column scrolls on its own.
  Done and Canceled show their newest 20 Items and keep the rest behind "+N".
- **Cards.** Each card shows the bot, the Item number, when it last changed and the title. A
  Waiting card also shows what it waits on, and a Needs you card shows how many questions it asks.
- **Floating box.** Click a card (or press Enter on it) to open the box over a dimmed board. It shows:
  - the question summary (Needs you only), then the description and done-means;
  - the history, oldest first: the newest 10 events, with "show more" for the rest;
  - an info column with the status, bot, chat, links (PRs, workers, URLs) and dates;
  - for Needs you, each question with its replies; the recommended one is marked, and an
    **Answer in Orca ↗** button.
- **Keys in the box.**
  - Esc, × or a click outside closes it and puts focus back on the card.
  - ← and → move to the previous or next Item in the same column.
  - Tab cycles inside the box. Only the body scrolls; the header and the answer area stay put.
- **Sidebar panel.** Counts in the board's order (Planned first when there are any), the Needs
  you list, and two buttons: **Open board** and **Show Needs you**, which does what the status bar
  does.
- **Status bar.** `Needs you n` stays current. Pressing it opens the board and shows what needs
  you, without opening any box:
  - the request list goes back to **All**, even if another or an archived request was chosen;
  - the Needs you column glows for a moment and scrolls into view;
  - the first Needs you card gets the focus, so Enter opens it.

  ![After pressing Needs you n: All chosen, the Needs you column highlighted, its first card focused](docs/images/needs-you-shown.png)
- **Commands.**
  - `Items: Open Board` opens the board.
  - `Items: Show Needs You` does what the status bar does.
  - `Items: Answer Next Needs You` opens the box of the Needs you Item that has waited longest.
- **First run.** The board opens once by itself the first time the plugin runs after you enable
  it. The **Open the board on first run** setting turns itself off afterwards; turn it back on to
  repeat it.

The board refreshes every 30 seconds while it is open (Orca sends plugins no Item events), and
right away when another open board or panel notices a change.

## Answering: a known limitation

Orca does not yet let a plugin answer an Item as its owner, so the box can't send your reply.
Until it can:

- The questions and their replies are shown as a list to read. The recommended reply has a badge.
- **Answer in Orca ↗** is the one button. It brings the bot's screen (its Home) to the front and
  closes the box. A note on the board then tells you where to answer: in the panel on the right,
  under Needs you, open the Item.
- Behind the scenes, the plugin shows the folder workspace of the Item's chat. If that can't be
  found, it hands `orca://bot/<id>` to the OS instead.

Why the box can't answer, as of Orca 1.4.272:

- Owner answers go through Orca's `bots.items.owner.comment` call, which refuses the `orca` CLI.
- `orca bot item comment` writes only from a bot's own chat.
- The plugin host API has no Item methods or events.

The answer-in-place UI (reply buttons, free text, Send, number keys and ⌘/Ctrl+Enter) is kept in
the code behind a flag, ready for when Orca adds the API. See
[docs/answer-in-place.md](docs/answer-in-place.md). Feature request:
[stablyai/orca#48010](https://github.com/stablyai/orca/issues/48010).

## Install

- In Orca: **Settings → Plugins**, search for *Bot Items Board*, then install and approve it.
- Or from a terminal: `orca plugin install penguinwokrs/orca-items-board`

The board opens once by itself. Later, open it with the status bar's `Needs you n`, the panel's
**Open board** button, or the command palette.

## Access it asks for

| Access | Why |
| --- | --- |
| `trusted-worker` (runs its own Node process) | The worker reads Items with the `orca` CLI: `orca bot list`, `orca bot item list`, `orca bot item show`, `orca bot chats` (chat names and last asks for the request list) and `orca agent list` (which workspace holds a bot's chat). It never writes to Items. To keep the board file, it creates its own folder in your app data folder and registers it once as a folder project (`orca repo list`, `orca repo add --kind folder`, `orca worktree list`). As a fallback for **Answer in Orca ↗**, it hands `orca://bot/<id>` to the OS URL handler. |
| `workspace:write` | Shows things in Orca: `workspace.open` and `editor.open` for the board file's tab, `workspace.open` for a bot's Home, and `project.setHidden` to keep the board's folder project out of the sidebar. |
| `settings:own` | Its own settings: the `orca` path, the refresh interval, the board folder, whether that folder is hidden, the archive days and the first-run flag (turned off after the first open). |
| `storage:own` | Your request edits (renames, splits, merges) and the request you chose, saved in the plugin's own storage. New in 0.2.0: approving the update grants it. |

It makes no network requests and collects no data.

## Where the board file lives

Orca opens files only inside a workspace, so the board is a small `.itemsboard` file in a folder of
the plugin's own:

| OS | Folder |
| --- | --- |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/orca-items-board` |
| macOS | `~/Library/Application Support/orca-items-board` |
| Windows | `%LOCALAPPDATA%\orca-items-board` (`<home>\AppData\Local\orca-items-board` when the variable is missing) |

- The folder holds only `Bot Items.itemsboard`.
- The plugin registers the folder once as a folder project on the computer Orca runs on, never
  on an SSH or WSL host. An existing registration is reused. Paths are compared as real paths,
  ignoring case on Windows and macOS.
- The project is hidden from Orca's sidebar. The board still opens; turn this off in Settings.
- Opening the board switches Orca to that folder workspace.
- **Board folder** (Settings) moves it elsewhere.
- Versions before 0.2.0 kept the file in a Git checkout's `.git/orca-items-board/`. The plugin
  removes those files when it starts, but only ones whose text is exactly what it wrote.

You can also create a board in the current workspace from the tab bar's **+** menu
(*Bot Items Board*).

## Demo mode

Open a `.itemsboard` file whose text is `{"source":"demo"}`. The board then draws made-up bots and
Items, and never reads your own. This is how the screenshots were made. Options:

- `"open": 41` opens that Item's box.
- `"scroll": "end"` scrolls the box to the end of its history.
- `"press": "answer"` presses **Answer in Orca ↗** (the demo pretends the bot opened);
  `"press": "needsYou"` does what the status bar does.
- `"answerInPlace": true` previews the answer-in-place UI.
- `"locale": "en"` or `"ja"` draws it in that language instead of Orca's.
- `"request": "g:Release v2.3"` selects a request; `"edits": {…}` starts from saved-style
  request edits (nothing is saved in demo mode); `"show": "rename"` or `"move"` opens that tool.

See [`examples/`](examples).

## Saved data

Request edits and the chosen request are kept in the plugin's storage (`storage:own`). One value
holds up to 256 KiB, and edits are compact: an Item move takes about 4 bytes. The board warns past
200,000 bytes. A save Orca refuses, or an edit that would pass the limit, shows on the board with
what to do. Versions that kept them in Settings are moved over on the first load, and the settings
are cleared.

## Platforms

Built and tested on Linux. **Windows and macOS have not been tried on a real machine yet**; the
platform code paths are covered by unit tests with the platform swapped in:

- Windows: `orca.cmd` is not run through a shell. The plugin reads the launcher it names
  (`orca.exe`) and runs that directly. APPDATA and LOCALAPPDATA are filled in when the worker
  lacks them. URLs open with `rundll32 url.dll,FileProtocolHandler`.
- macOS: URLs open with `open`, and the board folder is in Application Support.

## Settings

| Setting | Default | |
| --- | --- | --- |
| orca CLI path | empty | The `orca` executable. Empty: looked up on `PATH` (on Windows `orca.exe`, then `orca.cmd`), then in Orca's Linux CLI folder. |
| Refresh every (seconds) | 30 | How often an open board, panel or the status bar re-reads Items. |
| Board folder | empty | Where the board file lives. Empty: the app data folder above. |
| Hide the board folder in the sidebar | on | Keeps the board's folder project out of Orca's sidebar. |
| Open the board on first run | on | Opens the board once, the next time the plugin starts, then turns itself off. |
| Archive requests after (days) | 7 | Days after a request's last Item closes before it moves under Archived. 0 never archives. |

## Development

```sh
npm install                 # typescript, @types/node, happy-dom: type checks and tests only
orca plugin types .         # writes .orca/types (git-ignored)
npx tsc -p .
orca plugin test . --json
orca plugin check . --json
orca plugin dev load . --json
orca plugin shot . --editor examples/demo.itemsboard --width 1280 --height 800 --out images/board.png --json
ITEMS_BENCH=1 orca plugin test . --json   # also times the request search on 500 requests (happy-dom)
orca plugin shot . --editor examples/bench-search.itemsboard --json   # the same in Orca, times drawn on the board
```

The layout:

- `src/board.ts` reads and normalises the CLI output.
- `src/worker.ts` holds the worker's handlers, commands and status bar.
- `editor/view.ts` draws the board and the box; its tests run in happy-dom.
- `src/panel.tsx` is the sidebar panel.
- `src/i18n.ts` holds the English and Japanese words.
- `src/requests.ts` builds the request list and applies the owner's edits.

## Design decisions

The decisions behind the board are recorded as ADRs in [docs/adr](docs/adr/README.md).

## License

[MIT](LICENSE)
