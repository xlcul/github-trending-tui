import { runTui } from './app.js';
import { fetchTrending, PERIODS } from './trending.js';
import { resolveLibraryDir } from './library.js';

export const VERSION = '1.2.0';

export const HELP = `ghtrend — GitHub Trending explorer TUI

Usage
  ghtrend [options]

Options
  -p, --period <daily|weekly|monthly>   Starting time period (default: daily)
  -b, --browser <zen|default>           Where Enter opens links (default: zen)
      --zen <path>                      Path to zen.exe (or set GHTREND_ZEN_PATH)
      --library <dir>                   Where downloads are cloned
                                        (default: ~/Projects/github)
      --json                            Print the trending list as JSON and exit
  -h, --help                            Show this help
  -v, --version                         Show version

Tabs
  Tab / Shift+Tab   Cycle Trending -> Catalogue -> Downloads
  Ctrl+D / Shift+D  Download a repository by GitHub URL or owner/repo
                    (pastes clipboard text preselected)
  ?                 Open the help overlay for the current tab and every key
  q, Ctrl+C         Quit (Ctrl+C also works inside dialogs)

Trending
  ↑/k, ↓/j          Move between repositories (↓ on last item loads more)
  ←/h, →/l          Previous / next page (also PgUp/PgDn, p/n); moving past
                    the loaded list retrieves more pages on demand
  Home/End, g/G     First / last repository
  1, 2, 3, t        Daily / Weekly / Monthly (or Rising / Active / All-Time in Topic)
  Enter             Open the URL in Zen's Little Zen mini browser
  s                 Star / unstar repository (bookmarks to Catalogue without cloning)
  d                 Download the selected repository (opens a confirmation)
  / or Shift+S      Search GitHub by topic tag (e.g. ai, cli, react)
  r                 Refresh the current list (bypasses the 5-minute cache)
  Esc               Leave a topic search and return to normal Trending

Catalogue (Downloaded & ★ Starred lists, stored in ~/Projects/github)
  1 / 2             Switch between Downloaded and ★ Starred lists
  ↑/k, ↓/j          Move between packages
  Enter / o         Open folder in Explorer (or Little Zen for starred-only repos)
  u / Shift+U       Update selected package / update all downloaded packages
  x / Delete        Remove downloaded package (asks first) or unstar
  t                 Edit tags
  b                 Open the repository page in Little Zen
  /                 Filter by name, owner, language, #tag or description
  s                 Cycle sort: Recent, Updated, Name, Stars, Language
  a                 Add a repository by owner/repo or a GitHub URL
  d / R             Clone a starred-only or missing package
  r                 Reload the catalogue from disk
  Esc               Clear an active filter first, then return to Trending

Downloads (open with Tab / click the Downloads tab)
  ↑/k, ↓/j          Move between jobs
  x / Delete        Cancel the selected queued or running job
  Enter / o         Open the folder of a finished download

Help overlay
  ? / q / Esc       Close help
  ↑/↓, j/k          Scroll one line (PgUp/PgDn, h/l, space page)
  g/G, Home/End     Jump to the top or end

Dialogs and text prompts
  ←/→ or h/l        Move the highlight between Yes and No
  Enter             Activate the highlighted button or submit input
  y / Y, n / N      Answer a confirmation directly (confirm / cancel)
  Backspace         Delete the last character in a text prompt
  Ctrl+U            Clear a text prompt
  Esc               Cancel / revert without changing anything
  Download dialogs start on Yes; Remove dialogs start on No.

Environment
  GHTREND_ZEN_PATH       Override the Zen Browser executable path
  GHTREND_LIBRARY_DIR    Override the download folder (default ~/Projects/github)
  NO_COLOR               Disable colors

Enter uses "zen.exe -url <url>"; Zen routes external links to its Little Zen
window by default. Use --browser default to open links in your normal browser.
Downloads need Git on PATH. Data comes from https://github.com/trending and
https://github.com/topics, and is cached in memory for 5 minutes.
`;

/**
 * Parse CLI arguments.
 *
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const options = {
    help: false,
    version: false,
    period: 'daily',
    browser: 'zen',
    zenPath: null,
    library: null,
    json: false,
    error: null,
  };

  const takeValue = (index, flag) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('-')) {
      options.error = `${flag} needs a value`;
      return null;
    }
    return value;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (options.error) break;

    if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '-v' || arg === '--version') {
      options.version = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '-p' || arg === '--period') {
      const value = takeValue(i, arg);
      if (value !== null) {
        i += 1;
        applyPeriod(options, value);
      }
    } else if (arg.startsWith('--period=')) {
      applyPeriod(options, arg.slice('--period='.length));
    } else if (arg === '-b' || arg === '--browser') {
      const value = takeValue(i, arg);
      if (value !== null) {
        i += 1;
        applyBrowser(options, value);
      }
    } else if (arg.startsWith('--browser=')) {
      applyBrowser(options, arg.slice('--browser='.length));
    } else if (arg === '--zen') {
      const value = takeValue(i, arg);
      if (value !== null) {
        i += 1;
        options.zenPath = value;
      }
    } else if (arg.startsWith('--zen=')) {
      options.zenPath = arg.slice('--zen='.length);
    } else if (arg === '--library') {
      const value = takeValue(i, arg);
      if (value !== null) {
        i += 1;
        options.library = value;
      }
    } else if (arg.startsWith('--library=')) {
      const value = arg.slice('--library='.length);
      if (!value) options.error = '--library needs a value';
      else options.library = value;
    } else if (arg === '--') {
      if (i + 1 < argv.length) options.error = `unexpected argument "${argv[i + 1]}"`;
      break;
    } else if (arg.startsWith('-')) {
      options.error = `unknown option "${arg}"`;
    } else {
      options.error = `unexpected argument "${arg}"`;
    }
  }

  return options;
}

function applyPeriod(options, value) {
  if (!PERIODS.includes(value)) {
    options.error = `invalid period "${value}" (expected daily, weekly or monthly)`;
    return;
  }
  options.period = value;
}

function applyBrowser(options, value) {
  if (value !== 'zen' && value !== 'default') {
    options.error = `invalid browser "${value}" (expected zen or default)`;
    return;
  }
  options.browser = value;
}

/**
 * CLI entry point.
 *
 * @param {string[]} [argv]
 * @param {{stdin?: NodeJS.ReadStream, stdout?: NodeJS.WriteStream, stderr?: NodeJS.WriteStream, env?: NodeJS.ProcessEnv}} [io]
 * @returns {Promise<number>} process exit code
 */
export async function main(argv = process.argv.slice(2), io = {}) {
  const stdin = io.stdin ?? process.stdin;
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const env = io.env ?? process.env;

  const options = parseArgs(argv);

  if (options.help) {
    stdout.write(HELP);
    return 0;
  }
  if (options.version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (options.error) {
    stderr.write(`ghtrend: ${options.error}\nTry 'ghtrend --help' for usage.\n`);
    return 2;
  }

  if (options.json) {
    try {
      const { items } = await fetchTrending({ since: options.period });
      stdout.write(`${JSON.stringify(items, null, 2)}\n`);
      return 0;
    } catch (err) {
      stderr.write(`ghtrend: ${err?.message || String(err)}\n`);
      return 1;
    }
  }

  if (!stdout.isTTY || !stdin.isTTY) {
    stderr.write(
      'ghtrend: the interactive UI needs a terminal (TTY). Use --json for non-interactive output.\n',
    );
    return 1;
  }

  await runTui({
    period: options.period,
    browser: options.browser,
    zenPath: options.zenPath ?? undefined,
    libraryDir: options.library ?? resolveLibraryDir({ env }),
    env,
    stdin,
    stdout,
  });
  return 0;
}
