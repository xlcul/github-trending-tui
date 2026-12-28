# ghtrend — GitHub Trending explorer TUI

A small, zero-dependency terminal app for browsing GitHub Trending, opening interesting repositories in **Zen Browser's Little Zen mini browser**, and downloading the ones you want to keep into a local, tagged package catalogue at `~/Projects/github`.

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
↑↓ move  Enter Little Zen  d download  D downloads  Tab tabs  ←→ page  t period  r refresh  q quit
                                                                  1–10 of 11 · p.1/2 · 12:34
```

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
- **Time period selector** in the header — Daily / Weekly / Monthly, switched with `1`, `2`, `3` or `t` while in Trending.
- **10 repositories per page**, with page navigation (`←`/`→`, `h`/`l`, `PgUp`/`PgDn`, `p`/`n`) and automatic pagination as you move through the list.
- Each trending entry shows the **title** (with stars, stars gained in the period, language and forks), **description** and **URL**.
- `Enter` opens the selected URL with `zen.exe -url <url>`, which Zen routes to its **Little Zen** mini window.
- **Download with `d`** — always asks `Download owner/repo?` first: `←`/`→` (or `h`/`l`) move the highlight between the buttons, `Enter` activates the highlighted one, and `y`/`n` answer directly. Download dialogs highlight **Yes** first. Confirming runs `git clone --depth 1` into `~/Projects/github/<owner>/<name>`.
- **Downloads view with `Shift+D`** — live queue of clone/update jobs with git phase, percentage and a progress bar. One git job runs at a time; extra downloads wait in a FIFO queue. `x` cancels a queued or running job (a partial clone is removed).
- **Catalogue tab** — every downloaded package with its language, stars, tags and folder path, plus a `missing` badge if the folder was moved or deleted. From here you can:
  - `Enter` / `o` — open the package folder in Explorer (Finder / xdg-open elsewhere);
  - `u` — update with `git -C <folder> pull --ff-only`;
  - `t` — edit free-form comma-separated tags;
  - `x` / `Delete` — remove the package folder and its catalogue entry (asks `Remove owner/repo?` first, highlighting **No** so a stray `Enter` is safe);
  - `b` — open the repository page in Little Zen;
  - `r` — reload the catalogue from disk.
- In-memory trending cache per period (5 minutes) makes switching back instant; `r` in Trending forces a refresh.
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
- A package whose folder no longer exists stays listed with a red **`missing`** badge until you remove or re-download it. `Enter` reports `Folder not found`, and `u` tells you to download it again from Trending.
- Removing a package deletes `<library>/<owner>/<name>` and prunes the owner folder when it becomes empty; the manifest entry is dropped too. Removal is refused while a download or update for that repository is active.
- `r` in the Catalogue reloads the manifest and re-checks every folder, which picks up packages copied in by hand or folders deleted outside the app.

### How downloads and updates run

- `git clone --depth 1 --progress -- <url> <library>/<owner>/<name>` for new packages.
- `git -C <library>/<owner>/<name> pull --ff-only --progress` for updates (never creates merge commits; diverged branches fail with git's message).
- One git process runs at a time. Jobs wait in the order they were requested; the newest job is shown at the top of the Downloads view.
- Progress lines such as `Receiving objects: 42%` update the job's phase, percentage and progress bar; all other git stderr is kept to report errors (the last `fatal:`/`error:` line wins).
- Failed or cancelled clones delete the half-written package folder and do not add a catalogue entry. Failed updates leave the existing folder and catalogue entry untouched.
- Cancelling a running job (`x` in Downloads) kills its git process; a queued job is simply marked cancelled.
- Quitting while a job is running stops git, removes any partial clone and restores the terminal before exiting.
- If `git` is missing from `PATH`, the job fails with `git was not found (git). Install Git and make sure it is on PATH.`

## Keys

### Global

| Key | Action |
| --- | --- |
| `Tab` / `Shift+Tab` | Cycle tabs: Trending → Catalogue → Downloads → Trending |
| `Shift+D` (`D`) | Jump to the Downloads view from any tab |
| `q` | Quit when no dialog is open (in a confirmation dialog it cancels; in the tags editor it types `q`) |
| `Ctrl+C` | Quit immediately, even inside a dialog |
| `Esc` | Cancel the open dialog; otherwise return to Trending from another tab (or quit from Trending) |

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
| `←` / `h`, `→` / `l` | Previous / next page (also `PgUp`/`PgDn`, `p`/`n`) |
| `Home` / `g`, `End` / `G` | Jump to the first / last repository |
| `1`, `2`, `3` | Daily / Weekly / Monthly |
| `t` | Cycle the time period (Daily → Weekly → Monthly) |
| `Enter` | Open the selected URL in Little Zen (or the chosen browser) |
| `d` | Download the selected repository — opens the `Download owner/repo?` confirmation (Yes highlighted; `Enter` confirms, `→` then `Enter` cancels, `y`/`n` shortcut) |
| `r` | Refresh the current period, bypassing the cache |

### Catalogue

| Key | Action |
| --- | --- |
| `↑` / `k`, `↓` / `j`, `Home` / `g`, `End` / `G` | Move between downloaded packages |
| `Enter` / `o` | Open the package folder in Explorer |
| `u` | Update the package with `git pull --ff-only` (progress appears in Downloads) |
| `x` / `X` / `Delete` | Remove the package and its folder — opens the `Remove owner/repo?` confirmation (No highlighted; `←` then `Enter` deletes, `Enter` or `n` cancels, `y` deletes directly) |
| `t` | Edit tags as a comma-separated list: type, `Backspace`, `Ctrl+U` clears, `Enter` saves (lowercased/deduplicated), `Esc` cancels |
| `b` | Open the repository page in Little Zen (or the chosen browser) |
| `r` | Reload the catalogue from disk |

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
- Package folders are opened directly with `explorer.exe <folder>` on Windows, `open` on macOS or `xdg-open` on Linux.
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
- Responses are cached in memory per period for 5 minutes. Restarting ghtrend clears the cache.
- Requests time out after 20 seconds. Rate limits (HTTP 429/403), network failures and unexpected page layouts are shown inside the UI with a retry hint (`r`).
- Because it is a scraper, a GitHub markup change can break parsing. `npm test` includes a captured fixture, and parse failures surface as "no trending repositories" rather than a crash.
- The catalogue is stored on disk (`.ghtrend-catalogue.json` inside the library); a corrupt or hostile manifest is ignored or sanitized rather than crashing the app.

## Layout behavior

- **Header:** the active tab (`Trending`, `Catalogue`, `Downloads`) is highlighted in green. In Trending at 81 columns or wider, the brand, tabs and period pills share one row; below 81 columns the header wraps to a second row with the period pills right-aligned. Other tabs keep the same two-row header height at narrow widths so the body does not jump when switching tabs.
- **Normal view:** 10 repositories per page with a separator between them; footer with key hints, active job summary or transient status, and `range of total · p.page/pages` (plus the fetch time on wide terminals). The Catalogue footer shows `range of total · N missing` and the Downloads footer shows `N active · N queued · N finished`.
- **Prompts:** Download/Remove confirmations and the Tags editor replace the body. Confirm dialogs mark the active button with `▌` plus a colored background, and show `←→ select  Enter confirm  y yes  n no` hints; the Tags editor shows `Enter save` / `Esc cancel` / `Ctrl+U clear`.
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
src/trending.js       fetch + parse github.com/trending
src/browser.js        Zen detection, Little Zen launcher, default-browser and Explorer/folder openers
src/tags.js           tag normalization, parsing and default tags
src/library.js        library paths, manifest read/write, catalogue entries, removal
src/downloads.js      one-at-a-time git clone/pull queue with progress parsing and cancellation
test/                 node:test suites (parser, state, UI, browser, library, downloads, CLI, app loop)
test/fixtures/        captured trending HTML used by parser tests
```

## Testing

```powershell
npm test
```

The test suite covers HTML parsing (including a captured fixture), state transitions across all three tabs and dialogs, the full key map, rendered layouts across many terminal sizes and states (no line may exceed the terminal width and every frame has exactly the requested height), ANSI styling, Zen path detection and spawn arguments, catalogue manifest sanitization and removal safety, git queue behaviour (progress, failure, cancellation, cleanup, shutdown), CLI parsing, and the interactive loop driven through fake TTY streams and a fake git process, including a complete download → catalogue → update → edit tags → remove flow.

## License

MIT
