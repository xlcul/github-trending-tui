# ghtrend — GitHub Trending explorer TUI

A small, zero-dependency terminal app for browsing GitHub Trending, searching GitHub topics, opening interesting repositories in **Zen Browser's Little Zen mini browser**, and downloading the ones you want to keep into a local, tagged package catalogue at `~/Projects/github`.

```
◆ GitHub Trending                     Trending   Catalogue   Downloads    Daily   Weekly   Monthly
─────────────────────────────────────────────────────────────────────────────────────────────────
▌  1  Thysrael/Horizon                       ★ 22,565  +1,851 today  ● Python  2,956 forks
▌     📡 Your personal AI news radar. Less noise, more signal. | 用 AI 构建你专属的新闻雷达
▌     https://github.com/Thysrael/Horizon
─────────────────────────────────────────────────────────────────────────────────────────────────
   2  thisnick/agent-wechat                            ★ 3,413  +873 today  ● Rust  1,546 forks
      Open source WeChat client alternative for desktop, CLI, API & AI agents (OpenClaw) · 开源微信…
      https://github.com/thisnick/agent-wechat
─────────────────────────────────────────────────────────────────────────────────────────────────
   … 10 repositories per page
─────────────────────────────────────────────────────────────────────────────────────────────────
↑↓ move  Enter Little Zen  d download  D downloads  Tab tabs  ←→ page  r refresh  ? help  q quit
                                                                  1–10 of 11 · p.1/2+ · 12:34
```

The trailing `+` on `p.1/2+` means more pages can be retrieved on demand: paging past the
loaded entries lazily fetches another 20–50 Trending repositories (or the next two topic
pages) and appends them to the list.

Pressing `d` on the first entry asks for confirmation, clones `Thysrael/Horizon` into
`~/Projects/github/Thysrael/Horizon`, and tracks it in the **Catalogue** tab:

```
◆ GitHub Trending                                                     Trending   Catalogue   Downloads
───────────────────────────────────────────────────────────────────────────────────────────────────────
▌  1  Thysrael/Horizon                                                       ★ 22,565  ● Python
▌     #python  #trending  #ai  #news
▌     → C:\Users\you\Projects\github\Thysrael\Horizon
───────────────────────────────────────────────────────────────────────────────────────────────────────
   2  thisnick/agent-wechat                                             ★ 3,413  ● Rust   missing
      #rust  #trending
      → C:\Users\you\Projects\github\thisnick\agent-wechat
───────────────────────────────────────────────────────────────────────────────────────────────────────
↑↓ move  Enter folder  u update  x remove  t tags  b Little Zen  Tab tabs  q quit
                                                                 1–2 of 2 · 1 missing
```

## Highlights

- **Three tabs** — `Trending`, `Catalogue` and `Downloads` — cycled with `Tab` / `Shift+Tab`, or jumped to directly with `Shift+D` for Downloads.
- **In-app help overlay with `?`** — lists every key for the current tab plus global and dialog keys. Scroll with `↑`/`↓`/`j`/`k`, `PgUp`/`PgDn`, `g`/`G`, and close with `?`, `q` or `Esc`; it fits even the minimum 56×12 terminal.
- **Time period selector** in the header — Daily / Weekly / Monthly, switched with `1`, `2`, `3` or `t` while in Trending.
- **Topic search with `s`** — type a tag such as `ai`, `cli` or `react` to browse `github.com/topics/<tag>` inside Trending. Results render like Trending entries with stars and language, keep their own 10-per-page list, support `Enter`, `d` and `r`, and `Esc` returns to the normal period list.
- **10 repositories per page**, with page navigation (`←`/`→`, `h`/`l`, `PgUp`/`PgDn`, `p`/`n`) and **lazy retrieval of more pages**: going past the loaded list fetches another 2–5 pages (20–50 entries) at once. Trending pages are extended with language-filtered GitHub Trending pages; topics fetch their next two pages sequentially and stop when GitHub runs out. A `+` after the page indicator shows more can be loaded, and a spinner appears while a batch is in flight.
- Each trending entry shows the **title** (with stars, stars gained in the period, language and forks), **description** and **URL**. Topic entries show total stars and language instead of period gain and forks.
- `Enter` opens the selected URL with `zen.exe -url <url>`, which Zen routes to its **Little Zen** mini window.
- **Download with `d`** — always asks `Download owner/repo?` first: `←`/`→` (or `h`/`l`) move the highlight between the buttons, `Enter` activates the highlighted one, and `y`/`n` answer directly. Download dialogs highlight **Yes** first. Confirming runs `git clone --depth 1` into `~/Projects/github/<owner>/<name>`.
- **Downloads view with `Shift+D`** — live queue of clone/update jobs with git phase, percentage and a progress bar. One git job runs at a time; extra downloads wait in a FIFO queue. `x` cancels a queued or running job; cancellation kills the whole git process tree on Windows (`taskkill /T /F`) or the process group on macOS/Linux, and removes any partial clone.
- **Catalogue tab** — every downloaded package with its language, stars, tags and folder path, plus a `missing` badge if the folder was moved or deleted. From here you can:
  - `Enter` / `o` — open the package folder in Explorer (Finder / xdg-open elsewhere);
  - `u` — update with `git -C <folder> pull --ff-only`;
  - `t` — edit free-form comma-separated tags;
  - `x` / `Delete` — remove the package folder and its catalogue entry (asks `Remove owner/repo?` first, highlighting **No** so a stray `Enter` is safe);
  - `b` — open the repository page in Little Zen;
  - `/` — **filter** live by name, owner, language, `#tag` or description. `Enter` keeps the filter, `Esc` reverts prompt edits, and a global `Esc` clears the active filter first. The header shows a `filter "…"` chip and the footer reports how many packages are hidden;
  - `s` — **cycle sort** between Recent (downloaded), Updated, Name, Stars and Language while keeping the same package selected;
  - `a` — **add a repository** by `owner/repo` or a GitHub URL (`https://github.com/owner/repo`, `github.com/owner/repo`, optional `.git`); invalid input keeps the prompt open with an explanation;
  - `d` / `R` — **re-download** a package whose folder is missing. Packages still on disk show a notice pointing at `u` instead;
  - `r` — reload the catalogue from disk.
- In-memory trending and topic caches (5 minutes) make switching back instant; `r` in Trending forces a refresh of the current list.
- Stale-while-revalidate: if a refresh fails, the previously loaded list stays visible with the error in the footer.
- Full-screen alternate buffer, resize-aware layout, windows that fit narrow or short terminals, colors that respect `NO_COLOR`.
- **No runtime dependencies** — plain Node.js ESM, built-in `fetch`, built-in test runner.

## Requirements

- Node.js 22 or newer (developed on Node 26, Windows 11).
- [Git](https://git-scm.com/) on `PATH` for downloads and updates (verified with Git for Windows 2.56).
- Windows 11 for the Little Zen integration. macOS/Linux work too, using Zen's equivalent locations or `GHTREND_ZEN_PATH`.
- [Zen Browser](https://zen-browser.app/) 1.25b or newer for Little Zen (tested against 1.28b). ghtrend still works without Zen if you pass `--browser default`.

## Install

```powershell
cd ~/Projects/Personal/github-trending-tui
npm link          # registers the global `ghtrend` command
ghtrend
```

No dependencies need to be installed, so `npm link` is instant. You can also run it in place:

```powershell
node bin/ghtrend.js
```

## Library: where downloads live

By default packages are cloned into:

```
~/Projects/github/
├── .ghtrend-catalogue.json      # manifest: metadata, tags and dates for every package
├── owner-a/
│   └── repo-one/                # full shallow git clone (git clone --depth 1)
└── owner-b/
    └── repo-two/
```

- **Override the folder** with `--library <dir>` or the `GHTREND_LIBRARY_DIR` environment variable.
- The manifest is written atomically after every change and is safe to edit or copy alongside the repositories. Entries look like:

  ```json
  {
    "version": 1,
    "repos": [
      {
        "id": "owner/repo",
        "owner": "owner",
        "name": "repo",
        "fullName": "owner/repo",
        "url": "https://github.com/owner/repo",
        "description": "What the repository does",
        "language": "TypeScript",
        "stars": 1234,
        "tags": ["typescript", "trending"],
        "path": "owner/repo",
        "downloadedAt": 1767000000000,
        "updatedAt": null
      }
    ]
  }
  ```

- New downloads get automatic tags: the language slug (when known) and `trending` — for example `["typescript", "trending"]`.
- Tags are lowercase slugs (`a–z`, `0–9`, `-`, `_`, `.`), up to 24 characters each and 16 per package; duplicates are merged. Re-downloading an existing package keeps its original `downloadedAt` and combines tags.
- A package whose folder no longer exists stays listed with a red **`missing`** badge until you remove or re-download it. `Enter` reports `Folder not found`, `u` points you to `d` or `R` in Catalogue, and `d`/`R` confirms and clones the package again.
- Removing a package deletes `<library>/<owner>/<name>` and prunes the owner folder when it becomes empty; the manifest entry is dropped too. Removal is refused while a download or update for that repository is active.
- `r` in the Catalogue reloads the manifest and re-checks every folder, which picks up packages copied in by hand or folders deleted outside the app.

### How downloads and updates run

- `git clone --depth 1 --progress -- <url> <library>/<owner>/<name>` for new packages.
- `git -C <library>/<owner>/<name> pull --ff-only --progress` for updates (never creates merge commits; diverged branches fail with git's message).
- One git process runs at a time. Jobs wait in the order they were requested; the newest job is shown at the top of the Downloads view.
- Progress lines such as `Receiving objects: 42%` update the job's phase, percentage and progress bar; all other git stderr is kept to report errors (the last `fatal:`/`error:` line wins).
- Failed or cancelled clones delete the half-written package folder and do not add a catalogue entry. Failed updates leave the existing folder and catalogue entry untouched. Folder cleanup retries briefly in case Windows still holds a file handle from the cancelled git process.
- Cancelling a running job (`x` in Downloads) kills the whole git process tree: on Windows with `taskkill /pid <pid> /T /F`, and on POSIX by killing the detached process group (`-pid`, falling back to the direct child). A queued job is simply marked cancelled.
- Quitting while a job is running stops git the same way, removes any partial clone and restores the terminal before exiting.
- If `git` is missing from `PATH`, the job fails with `git was not found (git). Install Git and make sure it is on PATH.`

## Keys

### Global

| Key | Action |
| --- | --- |
| `Tab` / `Shift+Tab` | Cycle tabs: Trending → Catalogue → Downloads → Trending |
| `Shift+D` (`D`) | Jump to the Downloads view from any tab |
| `?` | Open the help overlay for the current tab, global keys and dialog/prompt keys |
| `q` | Quit when no dialog is open (in a confirmation dialog it cancels; in the tags editor it types `q`) |
| `Ctrl+C` | Quit immediately, even inside a dialog |
| `Esc` | Cancel the open dialog; clear an active Catalogue filter first; leave a topic search; otherwise return to Trending from another tab (or quit from Trending) |

### Help overlay

`?` opens a modal, scrollable cheat sheet that adapts to the current tab and fits down to 56×12.

| Key | Action |
| --- | --- |
| `?`, `q`, `Q`, `Esc` | Close help and return to the same view and selection |
| `↑` / `k`, `↓` / `j` | Scroll one line (`K`/`J` also work) |
| `PgUp` / `PgDn`, `←`/`h`, `→`/`l`, `Space` | Scroll a page |
| `g` / `Home`, `G` / `End` | Jump to the top / bottom (the offset is clamped so `k` steps back from the end) |
| `Ctrl+C` | Quit immediately |

The footer shows `lines X–Y of N` together with `?/Esc close`, scroll and page hints.

### Confirmation dialogs (Download / Remove)

Both dialogs show `[y] Yes, …` and `[n] No` as buttons with the current choice marked by `▌` and highlighted in color (even with `NO_COLOR` the `▌` marker shows which button is active).

| Key | Action |
| --- | --- |
| `←` / `h`, `→` / `l` | Move the highlight between Yes (left) and No (right) |
| `Enter` | Activate the highlighted button — confirm on Yes, cancel on No |
| `y` / `Y` | Confirm immediately, whatever is highlighted |
| `n` / `N`, `Esc`, `q` | Cancel immediately |

Download dialogs highlight **Yes** first (so `d`, `Enter` downloads). Remove dialogs highlight **No** first (so `x`, `Enter` backs out safely; press `←` then `Enter` to delete). The footer shows `←→ select  Enter confirm  y yes  n no` alongside these shortcuts.

### Trending

| Key | Action |
| --- | --- |
| `↑` / `k`, `↓` / `j` | Move between repositories (crosses page boundaries) |
| `←` / `h`, `→` / `l` | Previous / next page (also `PgUp`/`PgDn`, `p`/`n`). Paging past the loaded list lazily retrieves more repositories (20–50 at a time); in topic mode the next two topic pages are fetched and appended |
| `Home` / `g`, `End` / `G` | Jump to the first / last loaded repository |
| `1`, `2`, `3` | Daily / Weekly / Monthly (leaves an active topic search) |
| `t` | Cycle the time period (Daily → Weekly → Monthly) |
| `Enter` | Open the selected URL in Little Zen (or the chosen browser) |
| `d` | Download the selected repository — opens the `Download owner/repo?` confirmation (Yes highlighted; `Enter` confirms, `→` then `Enter` cancels, `y`/`n` shortcut) |
| `s` | Search GitHub by topic tag. Type a tag (e.g. `ai`, `cli`, `react`); `Enter` browses that topic, `Esc` cancels the prompt. The header shows `topic #slug`, and results support navigation, `Enter`, `d` and `r` |
| `r` | Refresh the current list (period or topic), bypassing the cache |
| `Esc` | Leave an active topic search and return to the normal Trending list (a second `Esc` from Trending quits) |

While a lazy batch is loading, the footer shows `⠋ Loading more daily trending…` or `⠋ Loading more #slug…`; if it fails, the error appears with an `(l to retry)` hint, and the selection returns to the last loaded item.

### Catalogue

| Key | Action |
| --- | --- |
| `↑` / `k`, `↓` / `j`, `PgUp`/`PgDn`, `Home` / `g`, `End` / `G` | Move between downloaded packages |
| `Enter` / `o` | Open the package folder in Explorer |
| `u` | Update the package with `git pull --ff-only` (progress appears in Downloads) |
| `x` / `X` / `Delete` | Remove the package and its folder — opens the `Remove owner/repo?` confirmation (No highlighted; `←` then `Enter` deletes, `Enter` or `n` cancels, `y` deletes directly) |
| `t` | Edit tags as a comma-separated list: type, `Backspace`, `Ctrl+U` clears, `Enter` saves (lowercased/deduplicated), `Esc` cancels |
| `b` | Open the repository page in Little Zen (or the chosen browser) |
| `/` | Filter the catalogue live by name, owner, language, `#tag` or description. Multiple terms are ANDed; `#tag` matches tag prefixes. `Enter` applies and closes the prompt, `Esc` reverts edits made in the prompt; global `Esc` clears the active filter first |
| `s` | Cycle sort order: Recent (downloaded) → Updated → Name → Stars → Language. The same package stays selected after the list reorders |
| `a` | Add a repository by `owner/repo` or a GitHub URL. Valid input closes the prompt and starts a download (same queue/confirmation-free path as confirmed `d`); invalid input keeps the prompt open with an error |
| `d` / `R` | Re-download a package whose folder is missing (`Download owner/repo?` confirmation). For packages still on disk a notice points at `u` instead of cloning again |
| `r` | Reload the catalogue from disk |
| `Esc` | With an active filter, clears it and stays in Catalogue; otherwise returns to Trending |

### Text prompts (filter, add repository, topic search, tags)

| Key | Action |
| --- | --- |
| Printable characters | Edit the input (the filter updates matches live; the topic prompt previews the normalised `#slug`) |
| `Backspace` | Delete the last character |
| `Ctrl+U` | Clear the input |
| `Enter` | Apply the filter / add the repository / run the topic search / save tags |
| `Esc` | Cancel without applying (the filter reverts to the query active before the prompt opened) |
| `Ctrl+C` | Quit immediately |

### Downloads

| Key | Action |
| --- | --- |
| `↑` / `k`, `↓` / `j`, `Home` / `g`, `End` / `G` | Move between jobs (newest first) |
| `x` / `X` / `Delete` | Cancel the selected queued or running job |
| `Enter` / `o` | Open the folder of a finished (`✔ Downloaded` / `✔ Updated`) job |

## Options

```
ghtrend [options]

  -p, --period <daily|weekly|monthly>   Starting time period (default: daily)
  -b, --browser <zen|default>           Where Enter opens links (default: zen)
      --zen <path>                      Path to zen.exe (or set GHTREND_ZEN_PATH)
      --library <dir>                   Where packages are cloned
                                        (default: ~/Projects/github)
      --json                            Print the trending list as JSON and exit
  -h, --help                            Show help
  -v, --version                         Show version
```

Examples:

```powershell
ghtrend --period weekly
ghtrend --browser default
ghtrend --zen "D:\Apps\Zen\zen.exe"
ghtrend --library "D:\packages\github"
ghtrend --json --period monthly | ConvertFrom-Json
```

### Environment

| Variable | Effect |
| --- | --- |
| `GHTREND_ZEN_PATH` | Explicit path to the Zen executable. Overrides auto-detection. |
| `GHTREND_LIBRARY_DIR` | Folder for downloaded packages and the catalogue manifest. Overridden by `--library`. Default `~/Projects/github`. |
| `NO_COLOR` | When set to a non-empty value, colors are disabled (`TERM=dumb` also disables them). |

If `GHTREND_ZEN_PATH` / `--zen` points to a file that does not exist, ghtrend reports it instead of silently falling back to another browser.

## How "open in Little Zen" works

Zen Browser has no dedicated command-line switch to create a Little Zen window. Instead, Zen routes **links from other applications** to Little Zen by default (that is Zen's `little-window` external route, new in the 1.25b cycle). So ghtrend launches:

```
zen.exe -url https://github.com/owner/repo
```

…as a detached, hidden process. Zen's command-line handler classifies that argument as an external link and hands it to the Little Zen router, which opens the compact mini-browser window without disturbing your regular tabs. Launching again simply opens another Little Zen window.

- Auto-detection checks `%LOCALAPPDATA%\Zen Browser\zen.exe`, `%ProgramFiles%\Zen Browser\zen.exe`, `%ProgramFiles(x86)%\Zen Browser\zen.exe`, then `zen` / `zen-browser` on `PATH`.
- If Zen is configured to send external links to a space or tab instead, ghtrend's links follow that setting. Set Zen's external-link destination back to Little Zen if needed.
- `--browser default` bypasses Zen and opens links with `cmd /c start` (Windows), `open` (macOS) or `xdg-open` (Linux). Catalogue `b` uses the same choice.
- Package folders are opened directly with `explorer.exe <folder>` on Windows (using the absolute `%SystemRoot%\explorer.exe` / `%windir%\explorer.exe` path when available and a normalized folder path), `open` on macOS or `xdg-open` on Linux. Failures, including a missing folder or an asynchronous spawn error, are reported in the footer.
- If you use the Flatpak build on Linux, point `GHTREND_ZEN_PATH` at its `zen` binary.

## Data source and caching

GitHub has no official trending API, so `src/trending.js` parses the server-rendered HTML of `https://github.com/trending?since=daily|weekly|monthly`. Each `<article class="Box-row">` becomes:

```js
{
  rank, owner, name, fullName, url, description,
  language, languageColor, stars, forks, periodStars, periodWord
}
```

- Descriptions are entity-decoded and whitespace-collapsed; missing descriptions/languages are handled gracefully.
- **More Trending pages on demand:** when you page past the initially loaded entries, ghtrend fetches up to three language-filtered Trending pages per batch (`https://github.com/trending/<language>?since=<period>`, e.g. `python`, `typescript`, `javascript`, then `go`, `rust`, `java`, …), merges unique repositories, sorts them by period stars (then total stars, then name) and appends up to the 50-entry cap. Empty batches automatically retry the next languages (up to three batches per request); partial failures are tolerated and the batch is marked exhausted when no languages remain. Up to 50 extra entries are kept per period cache; `r` resets the extras.
- **Topic search:** `s` normalizes your input into a GitHub topic slug and parses `https://github.com/topics/<slug>` (20 repositories per page). Topic entries carry total stars, language and topics instead of period gain and forks. Going past the last loaded page fetches the next two pages (`?page=N`, `?page=N+1`) in order; a short page, empty page or HTTP 404 beyond the end marks the topic exhausted. The topic cached is in memory (5 minutes) and `r` refreshes it.
- Responses are cached in memory per period/topic for 5 minutes. Restarting ghtrend clears the cache.
- Requests time out after 20 seconds. Rate limits (HTTP 429/403), network failures and unexpected page layouts are shown inside the UI with a retry hint (`r`, or `l` for a failed lazy batch).
- Because it is a scraper, a GitHub markup change can break parsing. `npm test` includes a captured trending fixture plus synthetic topic fixtures, and parse failures surface as "no trending repositories" / "no repositories for #topic" rather than a crash.
- The catalogue is stored on disk (`.ghtrend-catalogue.json` inside the library); a corrupt or hostile manifest is ignored or sanitized rather than crashing the app.

## Layout behavior

- **Header:** the active tab (`Trending`, `Catalogue`, `Downloads`) is highlighted in green. In Trending at 81 columns or wider, the brand, tabs and period pills (or the `topic #slug` chip while searching a topic) share one row; below 81 columns the header wraps to a second row with the chips right-aligned. In Catalogue the header shows a chip such as `filter "#cli" · sort Stars` (or just `sort Recent` when unfiltered), on row 1 when wide and row 2 when narrow. Other tabs keep the same two-row header height at narrow widths so the body does not jump when switching tabs.
- **Normal view:** 10 repositories per page with a separator between them; footer with key hints, active job summary, lazy-loading spinner or transient status, and `range of total · p.page/pages` (plus a trailing `+` when more pages can be loaded and the fetch time on wide terminals). The Catalogue footer shows `range of total · N hidden · N missing` (hidden count only while a filter is active) and the Downloads footer shows `N active · N queued · N finished`. With an active Catalogue filter, `Esc clear filter` is added to the hints; with an active topic, `Esc trending` is shown.
- **Prompts:** Download/Remove confirmations and the text prompts (Tags, filter, add repository, topic search) replace the body. Confirm dialogs mark the active button with `▌` plus a colored background, and show `←→ select  Enter confirm  y yes  n no` hints; text prompts show the editable line with a cursor `▌`, live info/error under it, and `Enter` / `Esc` / `Ctrl+U` hints. When a catalogue filter hides everything, a no-matches panel explains how to clear or change it.
- **Help overlay:** `?` replaces the body with the cheat sheet for the current tab plus global/dialog keys, and swaps the footer for scroll hints and `lines X–Y of N`. The content adapts to terminal width and height; long sections scroll and `G` is clamped to the last page.
- **Lazy loading:** while more trending or topic entries are loading, the current list stays visible and the footer shows a spinner. Appended rows are de-duplicated case-insensitively, re-ranked, and the pending selection lands on the requested page row (or clamps to the last loaded row if the batch was shorter/ failed).
- **Active jobs:** while a clone or update runs, other tabs show `⠋ Downloading owner/repo… 42% · D downloads` (or `Updating …`) in place of the hints unless a status message is showing.
- **Short terminals:** the page still holds 10 entries, but the viewport shows as many complete 3-row entries as fit (plus separators) and scrolls around the selection. The footer range shows which items are visible.
- **Small terminals (below 56×12):** a short "Terminal too small" message is shown and the layout recalculates when resized.
- **Long titles/stats:** low-priority stats (forks, then language, for trending; stars then language for catalogue) are dropped first when space is tight; the repository name is ellipsized only if still necessary.
- **Descriptions and tags:** one line, ellipsized with `…`; wide CJK and emoji characters are measured as two columns.

## Project layout

```
bin/ghtrend.js        executable shim
src/cli.js            argument parsing, help, --json, TTY check
src/app.js            interactive loop: raw input, alternate screen, timers, fetch, catalogue and download wiring
src/state.js          pure state, cache lifecycle, views, dialogs and keyboard reducer
src/ui.js             pure ANSI renderer + width/truncation/wrapping helpers
src/trending.js       fetch + parse github.com/trending, language pages, github.com/topics paging
src/browser.js        Zen detection, Little Zen launcher, default-browser and Explorer/folder openers
src/tags.js           tag normalization, parsing and default tags
src/library.js        library paths, manifest read/write, catalogue entries, removal, repo input parsing
src/downloads.js      one-at-a-time git clone/pull queue with progress parsing, process-tree cancellation and cleanup
test/                 node:test suites (parser, state, UI, browser, library, downloads, CLI, app loop)
test/fixtures/        captured trending HTML used by parser tests
```

## Testing

```powershell
npm test
```

The test suite covers HTML parsing (including a captured trending fixture and synthetic topic pages), `fetchTrendingMore`/`fetchTopic` paging and language rotation, state transitions across all three tabs, dialogs, help overlay, catalogue filter/sort/add/redownload and topic/lazy-paging reducers, the full key map, rendered layouts across many terminal sizes and states (no line may exceed the terminal width and every frame has exactly the requested height), help-overlay geometry and scroll clamping, ANSI styling, Zen path detection and spawn arguments, Explorer resolution and folder opening, `parseRepoInput`, catalogue manifest sanitization and removal safety, git queue behaviour (progress, failure, process-tree cancellation, cleanup retries, shutdown), CLI parsing, and the interactive loop driven through fake TTY streams and fake git/fetch/fetchMore/fetchTopic implementations, including complete download → catalogue → update → edit tags → remove, filter/sort/add/redownload, topic search/paging and lazy Trending retrieval flows.

## Version

Current release: **1.2.0** — adds the `?` help overlay, Catalogue filter/sort/add/re-download, Trending topic search, lazy retrieval of more Trending/topic pages, and the Windows process-tree cancellation and Explorer fixes.

## License

MIT
