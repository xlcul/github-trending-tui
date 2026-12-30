# ghtrend — GitHub Trending explorer TUI

An **OpenTUI**-powered terminal app for browsing GitHub Trending, searching GitHub topics (by Rising, Active, or All-Time popularity), reading full **in-terminal READMEs with inline screenshots**, opening repositories in **Zen Browser's Little Zen mini browser**, and organizing projects in a local **Downloaded** and **★ Starred** catalogue at `~/Projects/github`.

A zero-dependency Node.js fallback (`ghtrend-legacy`) is also included and kept in sync.

```
◆ ghtrend   Trending   Catalogue   Downloads                  Daily · Weekly · Monthly   [Split]
────────────────────────────────────────────────────────────────────────────────────────────────────
▌ 1  Thysrael/Horizon                       │  Thysrael/Horizon                    ★ 22,565  ● Py
▌    ★ 22,565  +1,851 today  ● Python       │  Your personal AI news radar. Less noise, more signal.
▌    ✓ cloned  #ai  #news                   │  [#ai] [#news] [#radar] [#python]
────────────────────────────────────────────│  [★ Starred]  [d Clone]  [Enter Little Zen]  [i img]
  2  thisnick/agent-wechat                  │  ─────────────────────────────────────────────────────
     ★ 3,413  +873 today  ● Rust            │  ## Quick Start
     ★ starred                              │  | Feature     | Status |
────────────────────────────────────────────│  | ----------- | ------ |
  3  anomalyco/opentui                      │  | Split pane  | Ready  |
     ★ 9,120  +642 today  ● TypeScript      │  [🖼 Screenshot: preview.png — Kitty / Sixel / blocks]
────────────────────────────────────────────────────────────────────────────────────────────────────
NORMAL │ ↑↓/wheel move  p pane  Space focus  s star  d clone  / topic  t period  ? help  q quit
                                                                         1–10 of 25+ · Split · 12:34
```

Scrolling past the last loaded item with `↓`/`j` or the mouse wheel (or paging past the end with `→`/`l`/`PgDn`) automatically fetches and appends more Trending or topic repositories on demand.

## Highlights

- **OpenTUI split-pane workspace** — auto-splits into a side-by-side repository list and README preview on wide terminals (`>= 110` columns). Cycle `Split → Full README → List` anytime with `p`, toggle keyboard focus between panes with `Space`, and resize freely.
- **In-terminal README & inline screenshots** — renders GitHub READMEs with GFM tables, Tree-sitter syntax highlighting, fence-safe HTML-to-Markdown normalization (anchors, `<details>`, headings, images, `<picture>` dark-mode preference), and inline raster screenshots via `--image-protocol auto|kitty|sixel|blocks|off` (cycle live with `i`).
- **Native mouse wheel & click support** — scroll both the repository list and README pane independently with the mouse wheel, click repositories, tabs, period/sort chips, or `#topic` pills directly, and auto-load more repositories by wheel-scrolling down at the bottom of the list.
- **Topic search with Rising / Active / All-Time sorting** — press `/` (or `Shift+S`) in Trending to search any GitHub topic (e.g. `ai`, `cli`, `react`), or click a `#topic` pill in the README hero card. Cycle topic sort order with `t` or `1`/`2`/`3`:
  - **Rising** — recent fast-growing repositories (`created:>=90d` via GitHub Search API, with automatic fallback to GitHub's updated topic feed);
  - **Active** — recently updated repositories in the topic;
  - **All-Time** — classic most-starred repositories in the topic.
- **GitHub About topics & auto-tagging** — fetches each repository's official GitHub About-section topics (with HTML fallback), renders them as clickable `#topic` pills in the README hero card, and automatically attaches them as tags when you star or download a repository.
- **Star without cloning (`s`) & split Catalogue lists** — press `s` in Trending to bookmark repositories (like awesome lists or references) without cloning them. The Catalogue tab splits cleanly into **Downloaded (`1`)** and **★ Starred (`2`)**, with `✓ cloned` and `★ starred` badges across the app.
- **Batch update downloaded repos (`Shift+U`)** — in Catalogue's **Downloaded** list, press `Shift+U` to queue `git pull --ff-only` for every downloaded repository at once, or `u` for the selected one.
- **Quick copy & persisted preferences** — press `c` to copy the selected repository's HTTPS URL or `Shift+C` to copy `git clone <url>` (OSC-52 + system clipboard). Your pane mode, image protocol, and Catalogue sort order are saved automatically in `<libraryDir>/.ghtrend-prefs.json`.
- **Three tabs** — `Trending`, `Catalogue`, and `Downloads` — cycled with `Tab` / `Shift+Tab`.
- **Download from a URL or clipboard (`Ctrl+D` / `Shift+D`)** — opens a text prompt from any tab, auto-pastes clipboard text fully selected, and accepts full GitHub URLs or `owner/repo` before cloning into your library.
- **Little Zen integration** — `Enter` in Trending (or `b` in Catalogue) opens the selected repository with `zen.exe -url <url>`, routing directly into Zen Browser's compact **Little Zen** mini window (or your system default browser with `--browser default`).
- **One-at-a-time git queue** — `d` confirms and runs `git clone --depth 1` into `~/Projects/github/<owner>/<name>`, showing live phase, percentage, and progress bar in **Downloads**. `x` cancels a queued or running job, killing the entire git process tree (`taskkill /T /F` on Windows, process group on macOS/Linux) and cleaning up partial clones.
- **Legacy Node.js fallback** — the original zero-dependency Node.js ANSI TUI remains available as `ghtrend-legacy` (`npm run start:legacy`).

## Requirements

- **[Bun](https://bun.sh/) 1.3.14 or newer** for the primary OpenTUI `ghtrend` command.
- **[Git](https://git-scm.com/)** on `PATH` for cloning and updating repositories.
- **[Zen Browser](https://zen-browser.app/) 1.25b or newer** for Little Zen integration (`ghtrend` also works without Zen via `--browser default`).
- **Node.js 22 or newer** (optional) if you want to run the legacy zero-dependency TUI (`ghtrend-legacy`) or `npm test`.

## Install & Run

```bash
cd github-trending-tui
bun install
bun link          # registers `ghtrend` (OpenTUI) and `ghtrend-legacy` (Node)
ghtrend
```

Or run in place without linking:

```bash
bun run start           # OpenTUI app (same as `bun bin/ghtrend-opentui.ts`)
npm run start:legacy    # legacy zero-dependency Node.js TUI
```

## Library: where downloads & stars live

By default, downloaded repositories and metadata live in:

```
~/Projects/github/
├── .ghtrend-catalogue.json      # manifest: Downloaded + Starred repos, tags and timestamps
├── .ghtrend-prefs.json          # persisted UI preferences (pane mode, image protocol, sort)
├── owner-a/
│   └── repo-one/                # shallow git clone (git clone --depth 1)
└── owner-b/
    └── repo-two/
```

- **Override the folder** with `--library <dir>` or the `GHTREND_LIBRARY_DIR` environment variable.
- The manifest is written atomically after every change and is safe to edit or copy alongside the repositories:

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
        "tags": ["typescript", "tui", "trending"],
        "path": "owner/repo",
        "downloadedAt": 1767000000000,
        "updatedAt": null,
        "starred": true,
        "starredAt": 1767000000000
      }
    ]
  }
  ```

- **Downloaded vs. Starred entries:**
  - Starring a repository (`s`) creates or updates an entry with `starred: true` and `starredAt` without cloning it (`path: null`, `downloadedAt: null` until cloned).
  - Cloning a starred repository fills in `path` and `downloadedAt` while keeping `starred: true` and preserving tags.
  - Removing a downloaded repository (`x`) deletes `<library>/<owner>/<name>` (pruning the empty owner directory). If the repo is also starred, it remains in **★ Starred**; removing from **★ Starred** unstars it.
- **Automatic tags:** new downloads and stars automatically attach the repository's GitHub About-section topics (when available), language slug, and `trending`. Tags are lowercase slugs (`a–z`, `0–9`, `-`, `_`, `.`), up to 24 characters each and 16 per package.
- **Missing folders:** if a downloaded folder is moved or deleted outside the app, it stays listed in **Downloaded** with a red **`missing`** badge until you re-download (`d`/`R`) or remove (`x`) it. `r` reloads the manifest and re-checks every folder.

### How downloads and updates run

- `git clone --depth 1 --progress -- <url> <library>/<owner>/<name>` for new packages.
- `git -C <library>/<owner>/<name> pull --ff-only --progress` for updates (`u` for one, `Shift+U` for all downloaded packages). Never creates merge commits; diverged branches fail cleanly with git's error message.
- One git process runs at a time in FIFO order; the newest job appears at the top of the **Downloads** view.
- Progress lines such as `Receiving objects: 42%` drive the live phase, percentage, and progress bar.
- Failed or cancelled clones delete the half-written directory and do not add a downloaded catalogue entry. Failed updates leave the existing directory untouched.
- Cancelling a running job (`x` in Downloads) kills the full git process tree (`taskkill /pid <pid> /T /F` on Windows; process group `-pid` on POSIX). Quitting while a job is running stops git and cleans up partial clones cleanly.

## Keys

### Global

| Key | Action |
| --- | --- |
| `Tab` / `Shift+Tab` | Cycle tabs: Trending → Catalogue → Downloads |
| `Ctrl+D` / `Shift+D` (`D`) | Download a repository by GitHub URL or `owner/repo` (auto-pastes clipboard text highlighted) |
| `c` | Copy selected repository's HTTPS URL to clipboard |
| `Shift+C` (`C`) | Copy `git clone <url>` command to clipboard |
| `?` | Open/close the in-app help overlay |
| `q` | Quit when no dialog is open (cancels inside a confirm dialog) |
| `Ctrl+C` | Quit immediately, even inside a dialog |
| `Esc` | Close modal/prompt; clear Catalogue filter; exit topic search; return to Trending; or quit from Trending |

### Split pane, README preview & mouse (OpenTUI)

| Key / Action | Action |
| --- | --- |
| `p` | Cycle layout mode: `Split` → `Full README` → `List` |
| `Space` | Toggle keyboard focus between the repository list and README pane |
| `i` | Cycle inline screenshot protocol: `auto` → `kitty` → `sixel` → `blocks` → `off` |
| `↑`/`↓` or `j`/`k` (README focused) | Scroll README line by line |
| `PgUp`/`PgDn` (README focused) | Scroll README by a page |
| `g` / `G` (README focused) | Jump to top / bottom of README |
| Mouse wheel | Scroll whichever pane the cursor is over; wheeling down at the bottom of Trending/Topic auto-loads more repositories |
| Mouse click | Select repos, switch tabs, pick period/sort chips, toggle Downloaded/Starred, or click `#topic` pills |

### Trending & Topic Search

| Key | Action |
| --- | --- |
| `↑` / `k`, `↓` / `j` | Move between repositories (pressing `↓`/`j` on the last loaded item auto-loads more) |
| `←` / `h`, `→` / `l`, `PgUp`/`PgDn` | Previous / next page (paging past the end lazily fetches more repositories) |
| `Home` / `g`, `End` / `G` | Jump to the first / last loaded repository |
| `1`, `2`, `3` | Daily / Weekly / Monthly in Trending — or Rising / Active / All-Time in Topic Search |
| `t` | Cycle time period (Daily → Weekly → Monthly) or Topic sort (Rising → Active → All-Time) |
| `/` or `Shift+S` (`S`) | Search GitHub by topic tag (e.g. `ai`, `cli`, `react`) |
| `s` | Star / unstar the selected repository in Catalogue without cloning |
| `d` | Download (clone) the selected repository (opens confirmation dialog) |
| `Enter` | Open the selected repository in Little Zen (or `--browser default`) |
| `r` | Force refresh the current list, bypassing the 5-minute cache |
| `Esc` | Leave an active topic search and return to Trending |

### Catalogue (Downloaded & ★ Starred)

| Key | Action |
| --- | --- |
| `1`, `2` | Switch between **Downloaded** (`1`) and **★ Starred** (`2`) lists |
| `↑` / `k`, `↓` / `j`, `PgUp`/`PgDn`, `g`/`G` | Move between repositories |
| `Enter` / `o` | Open folder in Explorer/Finder/xdg-open (Downloaded) or open in browser (Starred-only) |
| `u` | Update the selected downloaded repository (`git pull --ff-only`) |
| `Shift+U` (`U`) | Update **all** downloaded repositories in the Downloaded list |
| `s` | Cycle sort order: Recent → Updated → Name → Stars → Language |
| `/` | Filter live by name, owner, language, `#tag`, or description (`Esc` clears active filter) |
| `t` | Edit comma-separated tags for the selected repository |
| `a` | Add & clone a repository by `owner/repo` or GitHub URL |
| `d` / `R` | Clone a starred-only repo, or re-download a `missing` folder |
| `x` / `Delete` | Remove downloaded package folder (or unstar from ★ Starred) |
| `b` | Open the repository page in Little Zen (or default browser) |
| `r` | Reload the catalogue manifest from disk |

### Downloads

| Key | Action |
| --- | --- |
| `↑` / `k`, `↓` / `j`, `g` / `G` | Move between jobs (newest first) |
| `x` / `Delete` | Cancel the selected queued or running job |
| `Enter` / `o` | Open the folder of a finished (`✔ Downloaded` / `✔ Updated`) job |

### Dialogs & text prompts

- **Confirmations (Download / Remove):** `←`/`→` (or `h`/`l`) moves between Yes and No; `Enter` activates the highlighted choice; `y`/`n` confirm/cancel immediately. Download defaults to **Yes**; Remove defaults to **No**.
- **Text prompts (Download URL, Topic search, Filter, Add repo, Tags):** type to edit, `Backspace` deletes, `Ctrl+U` clears, `Enter` submits, `Esc` cancels. The Download URL prompt (`Ctrl+D` / `Shift+D`) auto-pastes clipboard text selected so typing replaces it immediately; if the clipboard is empty, type a GitHub URL or `owner/repo` manually.

## Options

```
ghtrend [options]

  -p, --period <daily|weekly|monthly>            Starting time period (default: daily)
  -b, --browser <zen|default>                    Where Enter opens links (default: zen)
      --zen <path>                               Path to zen executable (or GHTREND_ZEN_PATH)
      --library <dir>                            Where packages are cloned (default: ~/Projects/github)
      --image-protocol <auto|kitty|sixel|blocks|off>
                                                 Inline README image protocol (default: auto)
      --json                                     Print the trending list as JSON and exit
  -h, --help                                     Show help
  -v, --version                                  Show version
```

Examples:

```bash
ghtrend --period weekly
ghtrend --image-protocol blocks
ghtrend --browser default
ghtrend --zen "D:\Apps\Zen\zen.exe"
ghtrend --library "D:\packages\github"
ghtrend --json --period monthly
```

### Environment

| Variable | Effect |
| --- | --- |
| `GITHUB_TOKEN` / `GH_TOKEN` | Optional GitHub token used for higher rate limits on README, About topics, and Topic Rising search API requests. |
| `GHTREND_ZEN_PATH` | Explicit path to the Zen executable. Overrides auto-detection. |
| `GHTREND_LIBRARY_DIR` | Folder for downloaded packages, catalogue manifest, and prefs. Overridden by `--library`. Default `~/Projects/github`. |
| `NO_COLOR` | Disables ANSI color output in the legacy TUI (`TERM=dumb` also disables it). |

## How "open in Little Zen" works

Zen Browser routes external links to **Little Zen** by default (`little-window`, introduced in Zen 1.25b), so `ghtrend` launches:

```
zen.exe -url https://github.com/owner/repo
```

as a detached, hidden process.

- Auto-detection checks `%LOCALAPPDATA%\Zen Browser\zen.exe`, `%ProgramFiles%\Zen Browser\zen.exe`, `%ProgramFiles(x86)%\Zen Browser\zen.exe`, then `zen` / `zen-browser` on `PATH` (and `/Applications/Zen*.app` on macOS).
- `--browser default` opens links with `cmd /c start` (Windows), `open` (macOS), or `xdg-open` (Linux).
- Package folders open with `explorer.exe` (Windows), `open` (macOS), or `xdg-open` (Linux).
- On Linux Flatpak installs, point `GHTREND_ZEN_PATH` at the Flatpak `zen` binary.

## Data source and caching

- **Trending:** `src/trending.js` parses `https://github.com/trending?since=daily|weekly|monthly` and lazily extends results via language-filtered Trending pages (`python`, `typescript`, `javascript`, `go`, `rust`, …) up to 50 extra entries per period.
- **Topics:** `src/trending.js` supports **Rising** (GitHub Search API `topic:<slug> created:>=90d`, falling back to `github.com/topics/<slug>?o=desc&s=updated` on rate limit), **Active** (`?o=desc&s=updated`), and **All-Time** (`github.com/topics/<slug>`).
- **README & About Topics:** `src/readme.js` fetches `raw.githubusercontent.com` / GitHub README API and `/repos/:owner/:repo/topics` (with HTML fallback), normalizes embedded HTML into clean GFM, and resolves relative image URLs for inline rendering.
- Responses are cached in memory for 5 minutes with stale-while-revalidate on refresh failures; requests time out after 20 seconds.

## Project layout

```
bin/ghtrend-opentui.ts   Primary OpenTUI CLI entry point (`ghtrend`)
bin/ghtrend.js           Legacy Node.js CLI entry point (`ghtrend-legacy`)
src/tui/                 OpenTUI React components (App, Header, RepoList, ReadmePane, Footer, Modals, theme)
src/readme.js            README & About-topics fetcher, fence-safe HTML normalizer, inline image renderer
src/trending.js          GitHub Trending, language-page extension, and Topic Search (Rising/Active/All-Time)
src/state.js             Shared state, cache lifecycle, Downloaded/Starred lists, and keyboard reducer
src/library.js           Library paths, atomic manifest read/write, Downloaded/Starred entries, preferences
src/downloads.js         One-at-a-time git clone/pull queue with progress parsing and process-tree cancellation
src/tags.js              Tag normalization, parsing, and default/topic tag merging
src/browser.js           Zen detection, Little Zen launcher, default-browser and folder openers
src/cli.js               Legacy CLI argument parsing, help, --json, TTY check
src/app.js               Legacy Node.js interactive loop
src/ui.js                Legacy Node.js pure ANSI renderer
test/                    Bun OpenTUI tests (`test/tui.test.tsx`) + `node:test` suites
test/fixtures/           Captured trending HTML fixtures
```

## Testing & Typecheck

```bash
npm run typecheck    # TypeScript check (`tsc --noEmit`)
npm run test:tui     # OpenTUI component & README pipeline tests (`bun test`)
npm test             # Core & legacy Node.js suites (`node --test`)
```

## License

MIT
