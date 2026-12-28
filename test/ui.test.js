import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MIN_WIDTH,
  MIN_HEIGHT,
  visibleWidth,
  truncate,
  wrapText,
  paintText,
  formatCount,
  formatClock,
  renderApp,
} from '../src/ui.js';
import {
  createState,
  fetchStarted,
  fetchSucceeded,
  fetchFailed,
  setStatus,
  setCatalogue,
  setJobs,
  setPrompt,
} from '../src/state.js';

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const stripAnsi = (text) => String(text).replace(ANSI_RE, '');

const SAMPLE_DESC =
  'A deliberately long description that keeps going so that every renderer must truncate it cleanly — 中文说明 and emoji 📡 stay aligned.';

function makeItems(count, prefix = 'owner') {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1;
    const repo = {
      rank: n,
      owner: prefix,
      name: `repo-${n}`,
      fullName: `${prefix}/repo-${n}`,
      url: `https://github.com/${prefix}/repo-${n}`,
      description: index % 4 === 3 ? '' : `${SAMPLE_DESC} (#${n})`,
      language: index % 5 === 4 ? null : ['TypeScript', 'Python', 'Rust', 'C++'][index % 4],
      languageColor: index % 5 === 4 ? null : ['#3178c6', '#3572A5', '#dea584', '#f34b7d'][index % 4],
      stars: 1234 + index * 111111,
      forks: 56 + index * 17,
      periodStars: index % 6 === 5 ? null : 78 + index * 9,
      periodWord: 'today',
    };
    return repo;
  });
}

function readyState(count, { period = 'daily', browser = 'zen', selected = 0 } = {}) {
  let state = createState({ period, browser });
  state = fetchStarted(state, period);
  state = fetchSucceeded(state, period, {
    items: Array.isArray(count) ? count : makeItems(count),
    fetchedAt: new Date(2026, 0, 1, 12, 34).getTime(),
  });
  return { ...state, selected };
}

function loadingState(period = 'daily') {
  let state = createState({ period });
  return fetchStarted(state, period);
}

function linesOf(frame) {
  return frame.split('\r\n');
}

/* -------------------------------------------------------------------------- */
/* Width and formatting helpers                                               */
/* -------------------------------------------------------------------------- */

test('visibleWidth counts ASCII, CJK, emoji and combining marks', () => {
  assert.equal(visibleWidth('hello'), 5);
  assert.equal(visibleWidth(''), 0);
  assert.equal(visibleWidth('中文'), 4);
  assert.equal(visibleWidth('📡'), 2);
  assert.equal(visibleWidth('a📡b'), 4);
  assert.equal(visibleWidth('e\u0301'), 1, 'combining accent is zero width');
  assert.equal(visibleWidth('★ 10,614'), 8);
  assert.equal(visibleWidth('● Python'), 8);
  assert.equal(visibleWidth('中文abc'), 7);
  assert.equal(visibleWidth('🇺🇸'), 2, 'flag grapheme accounts for two code points');
});

test('truncate respects column width and appends an ellipsis', () => {
  assert.equal(truncate('hello', 5), 'hello');
  assert.equal(truncate('hello world', 8), 'hello w…');
  assert.ok(visibleWidth(truncate('hello world', 8)) <= 8);
  assert.equal(truncate('hello', 0), '');
  assert.equal(truncate('hello', 1), '…');
  assert.equal(truncate('中文测试', 5), '中文…');
  assert.ok(visibleWidth(truncate('中文测试', 5)) <= 5);
  assert.equal(truncate('📡📡📡', 5), '📡📡…');
  assert.equal(truncate('abc', 10), 'abc');
});

test('wrapText wraps words and splits overlong words', () => {
  assert.deepEqual(wrapText('one two three four', 8), ['one two', 'three', 'four']);
  assert.deepEqual(wrapText('abcdefghij', 4), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(wrapText('a\n\nb', 10), ['a', '', 'b']);
  assert.deepEqual(wrapText('', 10), ['']);
  for (const line of wrapText('中文 中文 中文 supercalifragilistic', 8)) {
    assert.ok(visibleWidth(line) <= 8, `"${line}" should fit`);
  }
});

test('formatCount and formatClock format values predictably', () => {
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(1234), '1,234');
  assert.equal(formatCount(1234567), '1,234,567');
  assert.equal(formatCount(null), '—');
  assert.equal(formatCount(undefined), '—');
  const stamp = new Date(2026, 0, 1, 9, 5).getTime();
  assert.equal(formatClock(stamp), '09:05');
});

test('paintText only adds SGR codes when color is enabled', () => {
  assert.equal(paintText('hello', { bold: true, fg: '#ff0000' }, false), 'hello');
  assert.equal(paintText('hello', {}, true), 'hello');
  const painted = paintText('hello', { bold: true, fg: '#3fb950', bg: '#0d1117', underline: true }, true);
  assert.equal(
    painted,
    '\x1b[1;4;38;2;63;185;80;48;2;13;17;23mhello\x1b[0m',
  );
  assert.equal(paintText('x', { fg: 'not-a-color' }, true), 'x');
});

/* -------------------------------------------------------------------------- */
/* Full-screen layout                                                         */
/* -------------------------------------------------------------------------- */

test('renders header with time period selector, 10 items per page and footer', () => {
  const state = readyState(11);
  const frame = renderApp({ state, width: 100, height: 45, color: false });
  const lines = linesOf(frame);

  assert.equal(lines.length, 45);
  assert.equal(stripAnsi(frame), frame, 'color: false must not emit escape codes');

  const plain = lines.join('\n');
  // Time period selector in the header.
  assert.match(lines[0], /◆ GitHub Trending/);
  assert.match(lines[0], /Daily\s+Weekly\s+Monthly/);
  assert.ok(visibleWidth(lines[0]) <= 100);

  // First page enumerates 1..10 and stops before item 11.
  for (let n = 1; n <= 10; n += 1) {
    assert.ok(plain.includes(`owner/repo-${n}`), `item ${n} title should be visible`);
    assert.ok(plain.includes(`https://github.com/owner/repo-${n}`), `item ${n} URL should be visible`);
  }
  assert.ok(!plain.includes('owner/repo-11'), '11th item belongs to page 2');
  assert.match(plain, /Description|deliberately long description/);
  assert.ok(plain.includes('owner/repo-5'), 'missing-language items still render');
  assert.ok(plain.includes('No description provided'), 'empty descriptions get a placeholder');

  // Selected item (first one) is marked with a bar on its title, description and URL.
  const barLines = lines.filter((line) => line.startsWith('▌'));
  assert.equal(barLines.length, 3);
  assert.match(barLines[0], /1\s+owner\/repo-1/);

  // Stats on the first title line.
  const titleLine = barLines[0];
  assert.ok(titleLine.includes('★ 1,234'));
  assert.ok(titleLine.includes('+78 today'));
  assert.ok(titleLine.includes('● TypeScript'));
  assert.ok(titleLine.includes('56 forks'));
  assert.ok(visibleWidth(titleLine) <= 100);

  // Footer: hints and page info.
  const footer = lines.at(-1);
  assert.ok(footer.includes('↑↓ move'));
  assert.ok(footer.includes('Enter Little Zen'));
  assert.ok(footer.includes('1–10 of 11 · p.1/2'));
  assert.ok(footer.includes('12:34'));
  assert.ok(visibleWidth(footer) <= 100);

  for (const line of lines) {
    assert.ok(visibleWidth(line) <= 100, `line should fit: ${JSON.stringify(stripAnsi(line))}`);
  }
});

test('second page shows the remaining item and resets numbering per page', () => {
  const state = readyState(11, { selected: 10 });
  const lines = linesOf(renderApp({ state, width: 100, height: 45, color: false }));
  const plain = lines.join('\n');

  assert.ok(plain.includes('owner/repo-11'));
  assert.ok(!plain.includes('owner/repo-10 '), 'page 1 items are not shown on page 2');
  assert.ok(lines.at(-1).includes('11–11 of 11 · p.2/2'));
  assert.ok(lines.some((line) => /^▌\s+1\s+owner\/repo-11/.test(line)), 'numbering restarts at 1');

  for (const line of lines) assert.ok(visibleWidth(line) <= 100);
});

test('small terminals window the 10-item page around the selection', () => {
  const state = readyState(11, { selected: 9 });
  const lines = linesOf(renderApp({ state, width: 100, height: 30, color: false }));
  const plain = lines.join('\n');

  assert.equal(lines.length, 30);
  // 26 body rows fit 6 items (23 rows): items 5..10 with item 10 selected.
  assert.ok(plain.includes('owner/repo-5'));
  assert.ok(plain.includes('owner/repo-10'));
  assert.ok(!plain.includes('owner/repo-4'));
  assert.ok(lines.at(-1).includes('5–10 of 11 · p.1/2'));
  const barLines = lines.filter((line) => line.startsWith('▌'));
  assert.equal(barLines.length, 3);
  assert.match(barLines[0], /10\s+owner\/repo-10/);
  for (const line of lines) assert.ok(visibleWidth(line) <= 100);
});

test('all rows of a tall page are shown only when the terminal fits them', () => {
  const state = readyState(10);
  const frame = renderApp({ state, width: 100, height: 43, color: false });
  const lines = linesOf(frame);
  assert.equal(lines.length, 43);
  for (let n = 1; n <= 10; n += 1) {
    assert.ok(frame.includes(`https://github.com/owner/repo-${n}`), `item ${n} fits at 43 rows`);
  }
  assert.ok(lines.at(-1).includes('1–10 of 10 · p.1/1'));
});

test('frames never exceed the terminal width or height across sizes and states', () => {
  const scenarios = [
    loadingState('daily'),
    readyState(1),
    readyState(10),
    readyState(11, { selected: 10 }),
    readyState(23, { selected: 17 }),
    (() => {
      const s = loadingState('weekly');
      return { ...s, cache: { ...s.cache, weekly: { ...s.cache.weekly, loading: false, error: 'Network down — could not reach GitHub. Check your connection and press r to retry.' } } };
    })(),
    (() => {
      const s = readyState(11);
      return { ...fetchFailed(s, 'daily', 'GitHub is rate limiting requests (HTTP 429). Try again in a few minutes.'), selected: 4 };
    })(),
    setStatus(readyState(12, { selected: 3 }), 'Opened owner/repo-4 in Little Zen', 'success'),
    readyState(11, { period: 'monthly', browser: 'default' }),
  ];
  const widths = [56, 60, 72, 80, 100, 140];
  const heights = [12, 16, 24, 30, 43, 45, 60];

  for (const state of scenarios) {
    for (const width of widths) {
      for (const height of heights) {
        const frame = renderApp({ state, width, height, color: false });
        const lines = linesOf(frame);
        assert.equal(lines.length, height, `height mismatch for ${width}x${height}`);
        for (const line of lines) {
          assert.ok(
            visibleWidth(line) <= width,
            `line overflows ${width} cols: ${visibleWidth(line)} > ${width} in ${JSON.stringify(line)}`,
          );
        }
      }
    }
  }
});

test('narrow terminals show the minimum-size hint instead of a broken layout', () => {
  const state = readyState(5);
  const narrow = renderApp({ state, width: MIN_WIDTH - 1, height: 30, color: false });
  assert.match(narrow, /Terminal too small/);
  assert.match(narrow, new RegExp(`${MIN_WIDTH} × ${MIN_HEIGHT}`));
  assert.match(narrow, new RegExp(`now ${MIN_WIDTH - 1} × 30`));

  const short = renderApp({ state, width: 80, height: MIN_HEIGHT - 1, color: false });
  assert.match(short, /Terminal too small/);
  assert.match(short, /Resize to at least/);

  const justRight = renderApp({ state, width: MIN_WIDTH, height: MIN_HEIGHT, color: false });
  assert.doesNotMatch(justRight, /Terminal too small/);
  assert.equal(linesOf(justRight).length, MIN_HEIGHT);
});

/* -------------------------------------------------------------------------- */
/* Loading, error and status states                                           */
/* -------------------------------------------------------------------------- */

test('loading state shows a spinner panel and loading footer', () => {
  const state = loadingState('weekly');
  const lines = linesOf(renderApp({ state, width: 100, height: 30, spinnerFrame: 2, color: false }));
  const plain = lines.join('\n');

  assert.equal(lines.length, 30);
  assert.ok(plain.includes('⠹ Fetching GitHub Trending · Weekly…'));
  assert.ok(plain.includes('This usually takes a second.'));
  assert.ok(lines.at(-1).includes('⠹ Loading weekly…'));
  // Header is still rendered so the time period selector stays usable.
  assert.ok(plain.includes('Weekly'));
  assert.ok(!plain.includes('Enter Little Zen'));
});

test('error state without cached items explains the problem and how to retry', () => {
  let state = createState();
  state = fetchFailed(state, 'daily', 'GitHub is rate limiting requests (HTTP 429). Try again in a few minutes.');
  const lines = linesOf(renderApp({ state, width: 90, height: 30, color: false }));
  const plain = lines.join('\n');

  assert.equal(lines.length, 30);
  assert.ok(plain.includes("Couldn't load GitHub Trending"));
  assert.ok(plain.includes('rate limiting requests (HTTP 429)'));
  assert.ok(plain.includes('Press r to retry'));
  assert.ok(lines.at(-1).includes('↑↓ move'));
});

test('refresh failures keep stale items visible and report the error in the footer', () => {
  const base = readyState(11, { selected: 2 });
  const state = fetchFailed(base, 'daily', 'GitHub responded with HTTP 503.');
  const lines = linesOf(renderApp({ state, width: 120, height: 45, color: false }));
  const plain = lines.join('\n');

  assert.ok(plain.includes('owner/repo-1'), 'stale items stay on screen');
  assert.ok(plain.includes('owner/repo-10'));
  assert.ok(lines.at(-1).includes('▲ GitHub responded with HTTP 503.'));
  assert.ok(lines.at(-1).includes('(r to retry)'));
});

test('refreshing with cached items keeps the list and shows a spinner in the footer', () => {
  const state = fetchStarted(readyState(11), 'daily');
  const lines = linesOf(renderApp({ state, width: 100, height: 45, spinnerFrame: 1, color: false }));
  assert.ok(lines.join('\n').includes('owner/repo-10'));
  assert.ok(lines.at(-1).includes('⠙ Refreshing daily…'));
});

test('a transient status message replaces the hint area but keeps page info', () => {
  const state = setStatus(readyState(11, { selected: 0 }), 'Opened owner/repo-1 in Little Zen', 'success');
  const footer = linesOf(renderApp({ state, width: 100, height: 45, color: false })).at(-1);
  assert.ok(footer.includes('Opened owner/repo-1 in Little Zen'));
  assert.ok(footer.includes('1–10 of 11 · p.1/2'));
  assert.ok(!footer.includes('↑↓ move'));

  const long = setStatus(readyState(1), 'x'.repeat(300), 'error');
  const longFooter = linesOf(renderApp({ state: long, width: 80, height: 30, color: false })).at(-1);
  assert.ok(visibleWidth(longFooter) <= 80);
});

test('browser choice changes the Enter hint', () => {
  const zenFooter = linesOf(renderApp({ state: readyState(3, { browser: 'zen' }), width: 110, height: 30, color: false })).at(-1);
  assert.ok(zenFooter.includes('Enter Little Zen'));

  const defaultFooter = linesOf(renderApp({ state: readyState(3, { browser: 'default' }), width: 110, height: 30, color: false })).at(-1);
  assert.ok(defaultFooter.includes('Enter open'));
  assert.ok(!defaultFooter.includes('Enter Little Zen'));
});

/* -------------------------------------------------------------------------- */
/* Colors                                                                      */
/* -------------------------------------------------------------------------- */

test('color mode highlights the active period tab and selected item', () => {
  const daily = readyState(3);
  const dailyFrame = renderApp({ state: daily, width: 100, height: 30, color: true });
  assert.ok(dailyFrame.includes('\x1b[1;38;2;13;17;23;48;2;63;185;80m Daily \x1b[0m'));
  assert.ok(dailyFrame.includes('\x1b[2m Weekly \x1b[0m'));
  assert.ok(dailyFrame.includes('\x1b[2m Monthly \x1b[0m'));

  const weekly = readyState(3, { period: 'weekly' });
  const weeklyFrame = renderApp({ state: weekly, width: 100, height: 30, color: true });
  assert.ok(weeklyFrame.includes('\x1b[1;38;2;13;17;23;48;2;63;185;80m Weekly \x1b[0m'));
  assert.ok(weeklyFrame.includes('\x1b[2m Daily \x1b[0m'));
  assert.ok(weeklyFrame.includes('\x1b[2m Monthly \x1b[0m'));

  // Stripping SGR codes gives the same visual columns as color:false.
  assert.equal(stripAnsi(dailyFrame), renderApp({ state: daily, width: 100, height: 30, color: false }));
});

test('narrow widths still show every period tab on a second header row', () => {
  const state = readyState(3);
  const lines = linesOf(renderApp({ state, width: 56, height: 30, color: false }));
  const [brandRow, periodRow] = lines;
  assert.ok(brandRow.includes('GitHub Trending'));
  assert.ok(brandRow.includes('Trending'));
  assert.ok(brandRow.includes('Catalogue'));
  assert.ok(brandRow.includes('Downloads'));
  assert.ok(periodRow.includes('Daily'));
  assert.ok(periodRow.includes('Weekly'));
  assert.ok(periodRow.includes('Monthly'));
  assert.ok(visibleWidth(brandRow) <= 56);
  assert.ok(visibleWidth(periodRow) <= 56);
  // The first body row follows the second header row and the rule.
  assert.match(lines[2], /^─+$/);
  assert.ok(lines[3].includes('owner/repo-1'));
});

test('narrow description and title truncation stay within width', () => {
  const state = readyState(2);
  const lines = linesOf(renderApp({ state, width: 56, height: 30, color: false }));
  for (const line of lines) assert.ok(visibleWidth(line) <= 56);
  // Stats shed low-priority parts first when the title line gets tight.
  const title = lines.find((line) => line.includes('owner/repo-1'));
  assert.ok(title.startsWith('▌'));
});

/* -------------------------------------------------------------------------- */
/* Tabs, catalogue, downloads and prompts                                     */
/* -------------------------------------------------------------------------- */

const LIBRARY = 'C:\\Users\\me\\Projects\\github';

function makeCatalogue(count = 3) {
  return Array.from({ length: count }, (_, index) => ({
    id: `acme/pkg-${index + 1}`,
    owner: 'acme',
    name: `pkg-${index + 1}`,
    fullName: `acme/pkg-${index + 1}`,
    url: `https://github.com/acme/pkg-${index + 1}`,
    description: `Package ${index + 1}`,
    language: index === 1 ? 'Python' : 'TypeScript',
    stars: 1000 + index * 500,
    tags: index === 2 ? [] : ['python', 'trending', 'cli'],
    downloadedAt: 1000,
    updatedAt: null,
    path: `acme/pkg-${index + 1}`,
    available: index !== 1,
  }));
}

function makeJobList() {
  return [
    {
      id: 'job-1', kind: 'download', owner: 'acme', name: 'one', fullName: 'acme/one',
      dest: `${LIBRARY}\\acme\\one`, status: 'cloning', phase: 'Receiving objects', percent: 42, error: null,
    },
    {
      id: 'job-2', kind: 'download', owner: 'acme', name: 'two', fullName: 'acme/two',
      dest: `${LIBRARY}\\acme\\two`, status: 'queued', phase: 'Queued', percent: null, error: null,
    },
    {
      id: 'job-3', kind: 'download', owner: 'acme', name: 'three', fullName: 'acme/three',
      dest: `${LIBRARY}\\acme\\three`, status: 'done', phase: 'Cloned', percent: 100, error: null,
    },
    {
      id: 'job-4', kind: 'update', owner: 'acme', name: 'four', fullName: 'acme/four',
      dest: `${LIBRARY}\\acme\\four`, status: 'failed', phase: 'Failed', error: "fatal: repository 'https://github.com/acme/four/' not found", percent: null,
    },
    {
      id: 'job-5', kind: 'download', owner: 'acme', name: 'five', fullName: 'acme/five',
      dest: `${LIBRARY}\\acme\\five`, status: 'cancelled', phase: 'Cancelled', percent: null, error: null,
    },
  ];
}

function viewState(view, { count = 3, entries = makeCatalogue(count), jobs = makeJobList(), selected = 0 } = {}) {
  let state = createState({ libraryDir: LIBRARY });
  state = fetchSucceeded(fetchStarted(state, 'daily'), 'daily', {
    items: makeItems(count),
    fetchedAt: new Date(2026, 0, 1, 12, 34).getTime(),
  });
  state = setCatalogue(state, entries);
  state = setJobs(state, jobs);
  return {
    ...state,
    view,
    catalogueSelected: view === 'catalogue' ? selected : 0,
    downloadsSelected: view === 'downloads' ? selected : 0,
  };
}

test('header shows the three tabs and active view is highlighted in color', () => {
  const state = viewState('trending');
  const wide = linesOf(renderApp({ state, width: 100, height: 30, color: false }));
  assert.equal(wide.length, 30);
  assert.match(wide[0], /◆ GitHub Trending/);
  assert.match(wide[0], /Trending\s+Catalogue\s+Downloads/);
  assert.match(wide[0], /Daily\s+Weekly\s+Monthly/);
  assert.ok(wide[0].endsWith('Monthly '));
  assert.ok(visibleWidth(wide[0]) <= 100);

  const colored = renderApp({ state, width: 100, height: 30, color: true });
  assert.ok(colored.includes('\x1b[1;38;2;13;17;23;48;2;63;185;80m Trending \x1b[0m'));
  assert.ok(colored.includes('\x1b[2m Catalogue \x1b[0m'));
  assert.ok(colored.includes('\x1b[2m Downloads \x1b[0m'));

  const cat = viewState('catalogue');
  const catColored = renderApp({ state: cat, width: 100, height: 30, color: true });
  assert.ok(catColored.includes('\x1b[1;38;2;13;17;23;48;2;63;185;80m Catalogue \x1b[0m'));
  assert.ok(catColored.includes('\x1b[2m Trending \x1b[0m'));
  assert.ok(!stripAnsi(catColored).includes('Daily'), 'period pills belong to Trending only');

  const dls = viewState('downloads');
  const dlColored = renderApp({ state: dls, width: 100, height: 30, color: true });
  assert.ok(dlColored.includes('\x1b[1;38;2;13;17;23;48;2;63;185;80m Downloads \x1b[0m'));
});

test('header switches from one row to two around the 81-column threshold', () => {
  const state = viewState('trending');
  const at81 = linesOf(renderApp({ state, width: 81, height: 20, color: false }));
  assert.match(at81[0], /GitHub Trending.*Trending.*Catalogue.*Downloads.*Daily.*Weekly.*Monthly/);
  assert.match(at81[1], /^─+$/);

  const at80 = linesOf(renderApp({ state, width: 80, height: 20, color: false }));
  assert.match(at80[0], /GitHub Trending.*Trending.*Catalogue.*Downloads/);
  assert.doesNotMatch(at80[0], /Daily/);
  assert.match(at80[1], /\s+Daily\s+Weekly\s+Monthly\s*$/);
  assert.equal(linesOf(renderApp({ state, width: 80, height: 20, color: false })).length, 20);

  // Non-trending views keep the two-row header at narrow widths (row 2 blank)
  // so the body does not jump when switching tabs.
  const cat = linesOf(renderApp({ state: viewState('catalogue'), width: 80, height: 20, color: false }));
  assert.match(cat[0], /GitHub Trending.*Trending.*Catalogue.*Downloads/);
  assert.equal(cat[1], '');
  assert.match(cat[2], /^─+$/);
});

test('catalogue view lists packages with tags, folders, stats and missing badges', () => {
  const state = viewState('catalogue', { selected: 1, jobs: [] });
  const lines = linesOf(renderApp({ state, width: 100, height: 30, color: false }));
  const plain = lines.join('\n');

  assert.equal(lines.length, 30);
  assert.ok(plain.includes('acme/pkg-1'));
  assert.ok(plain.includes('acme/pkg-2'));
  assert.ok(plain.includes('acme/pkg-3'));
  assert.ok(plain.includes('#python  #trending  #cli'));
  assert.ok(plain.includes('No tags — press t to add'));
  assert.ok(plain.includes('● TypeScript'));
  assert.ok(plain.includes('★ 1,000'));
  assert.ok(plain.includes('missing'), 'package whose folder disappeared gets a badge');
  assert.ok(plain.includes('→ ' + `${LIBRARY}\\acme\\pkg-1`));
  assert.ok(!plain.includes('https://github.com/acme'), 'catalogue shows folders, not URLs');

  const barLines = lines.filter((line) => line.startsWith('▌'));
  assert.equal(barLines.length, 3, 'selection bar covers the three item rows');
  assert.match(barLines[0], /2\s+acme\/pkg-2/);
  assert.ok(barLines[0].includes('missing'));

  const footer = lines.at(-1);
  assert.ok(footer.includes('↑↓ move'));
  assert.ok(footer.includes('Enter folder'));
  assert.ok(footer.includes('u update'));
  assert.ok(footer.includes('1–3 of 3 · 1 missing'));
  for (const line of lines) assert.ok(visibleWidth(line) <= 100);
});

test('empty catalogue explains where packages go and how to download one', () => {
  const state = viewState('catalogue', { entries: [], jobs: [] });
  const frame = renderApp({ state, width: 100, height: 30, color: false });
  const lines = linesOf(frame);
  assert.equal(lines.length, 30);
  assert.ok(frame.includes('No downloaded repositories yet'));
  assert.ok(frame.includes('press d on a repository to download it'));
  assert.ok(frame.includes(LIBRARY));
  assert.ok(frame.includes('Shift+D opens the downloads queue.'));
  assert.match(lines.at(-1), /q quit|Catalogue|tabs/);
});

test('downloads view renders progress, queue, done, failed and cancelled jobs', () => {
  const state = viewState('downloads', { selected: 0 });
  const lines = linesOf(renderApp({ state, width: 100, height: 50, spinnerFrame: 3, color: false }));
  const plain = lines.join('\n');

  assert.equal(lines.length, 50);
  assert.ok(plain.includes('⠸ Downloading  acme/one'));
  assert.ok(plain.includes('42%'));
  assert.ok(plain.includes('Receiving objects'));
  assert.ok(plain.includes('████'));
  assert.ok(plain.includes('░'));
  assert.ok(plain.includes('○ Queued  acme/two'));
  assert.ok(plain.includes('Waiting in the download queue…'));
  assert.ok(plain.includes('✔ Downloaded  acme/three'));
  assert.ok(plain.includes('Added to your catalogue — press Enter to open the folder.'));
  assert.ok(plain.includes('✖ Failed  acme/four'));
  assert.ok(plain.includes("fatal: repository 'https://github.com/acme/four/' not found"));
  assert.ok(plain.includes('– Cancelled  acme/five'));
  assert.ok(plain.includes('Cancelled — any partial clone was removed.'));
  assert.ok(plain.includes(`→ ${LIBRARY}\\acme\\one`));

  const barLines = lines.filter((line) => line.startsWith('▌'));
  assert.equal(barLines.length, 3);
  assert.match(barLines[0], /1\s+⠸ Downloading\s+acme\/one/);

  const footer = lines.at(-1);
  assert.ok(footer.includes('↑↓ move'));
  assert.ok(footer.includes('x cancel'));
  assert.ok(footer.includes('Enter folder'));
  assert.ok(footer.includes('1 active · 1 queued · 3 finished'));
  for (const line of lines) assert.ok(visibleWidth(line) <= 100);
});

test('empty downloads view explains how to queue a download', () => {
  const state = viewState('downloads', { jobs: [] });
  const frame = renderApp({ state, width: 100, height: 30, color: false });
  assert.equal(linesOf(frame).length, 30);
  assert.ok(frame.includes('Nothing in the download queue'));
  assert.ok(frame.includes('Press d on a trending repository to download it.'));
  assert.ok(frame.includes('Shift+D reopens this tab, Tab cycles views.'));
});

test('an active job shows a summary in other views until a status message replaces it', () => {
  const base = viewState('trending', { selected: 2 });
  const trendingFooter = linesOf(renderApp({ state: base, width: 100, height: 30, spinnerFrame: 4, color: false })).at(-1);
  assert.ok(trendingFooter.includes('⠼ Downloading acme/one… 42%'));
  assert.ok(trendingFooter.includes('D downloads'));
  assert.ok(!trendingFooter.includes('↑↓ move'), 'active job summary replaces hints');

  // In the Downloads view itself the footer shows hints and counts instead.
  const dlState = viewState('downloads');
  const dlFooter = linesOf(renderApp({ state: dlState, width: 100, height: 30, spinnerFrame: 4, color: false })).at(-1);
  assert.ok(dlFooter.includes('↑↓ move'));
  assert.ok(!dlFooter.includes('Downloading acme/one…'));

  // Catalogue also shows the summary.
  const catFooter = linesOf(renderApp({ state: { ...base, view: 'catalogue' }, width: 100, height: 30, spinnerFrame: 4, color: false })).at(-1);
  assert.ok(catFooter.includes('⠼ Downloading acme/one… 42%'));

  // A transient status wins over the summary.
  const withStatus = setStatus(base, 'Queued acme/six for download.', 'info');
  const statusFooter = linesOf(renderApp({ state: withStatus, width: 100, height: 30, spinnerFrame: 4, color: false })).at(-1);
  assert.ok(statusFooter.includes('Queued acme/six for download.'));
  assert.ok(!statusFooter.includes('⠼ Downloading'));

  // A queued-only job still gets the spinner.
  const queuedOnly = viewState('trending', { jobs: [makeJobList()[1]] });
  const queuedFooter = linesOf(renderApp({ state: queuedOnly, width: 100, height: 30, spinnerFrame: 4, color: false })).at(-1);
  assert.ok(queuedFooter.includes('⠼ Queued: acme/two…'));
});

test('download and remove prompts show the target folder and y/n hints', () => {
  const repo = makeItems(3)[1];
  const download = setPrompt(viewState('trending', { selected: 1 }), { type: 'download', repo });
  const dFrame = renderApp({ state: download, width: 60, height: 16, color: false });
  const dLines = linesOf(dFrame);
  assert.equal(dLines.length, 16);
  assert.ok(dFrame.includes('Download owner/repo-2?'));
  assert.ok(dFrame.includes('Clones the repository into:'));
  assert.ok(dFrame.includes(`${LIBRARY}\\owner\\repo-2`));
  assert.ok(dFrame.includes('[y] Yes, download'));
  assert.ok(dFrame.includes('[n] No'));
  assert.ok(dFrame.includes('▌ [y] Yes, download'), 'Yes is highlighted by default');
  assert.ok(!dFrame.includes('▌ [n] No'));
  assert.ok(dLines.at(-1).includes('←→ select'));
  assert.ok(dLines.at(-1).includes('Enter confirm'));
  assert.ok(dLines.at(-1).includes('y yes'));
  assert.ok(dLines.at(-1).includes('n no'));
  assert.ok(!dFrame.includes('↑↓ move'));

  const remove = setPrompt(viewState('catalogue', { selected: 0 }), {
    type: 'remove',
    entry: makeCatalogue(3)[0],
  });
  const rFrame = renderApp({ state: remove, width: 60, height: 16, color: false });
  assert.equal(linesOf(rFrame).length, 16);
  assert.ok(rFrame.includes('Remove acme/pkg-1?'));
  assert.ok(rFrame.includes('Deletes this folder and its catalogue entry:'));
  assert.ok(rFrame.includes(`${LIBRARY}\\acme\\pkg-1`));
  assert.ok(rFrame.includes('[y] Yes, delete'));
  assert.ok(rFrame.includes('[n] No'));
  assert.ok(rFrame.includes('▌ [n] No'), 'removal highlights No by default');
  assert.ok(!rFrame.includes('▌ [y] Yes, delete'));
  assert.ok(rFrame.includes('←→ select'));
  assert.ok(rFrame.includes('Enter confirm'));
});

test('confirm prompts move the highlight marker and color with the selected choice', () => {
  const repo = makeItems(1)[0];
  const entry = makeCatalogue(1)[0];

  const downloadNo = setPrompt(viewState('trending'), { type: 'download', repo, choice: 'no' });
  const dNoFrame = renderApp({ state: downloadNo, width: 72, height: 16, color: false });
  assert.ok(dNoFrame.includes('  [y] Yes, download'));
  assert.ok(dNoFrame.includes('▌ [n] No'));
  assert.ok(!dNoFrame.includes('▌ [y] Yes, download'));

  const removeYes = setPrompt(viewState('catalogue'), { type: 'remove', entry, choice: 'yes' });
  const rYesFrame = renderApp({ state: removeYes, width: 72, height: 16, color: false });
  assert.ok(rYesFrame.includes('▌ [y] Yes, delete'));
  assert.ok(rYesFrame.includes('  [n] No'));
  assert.ok(!rYesFrame.includes('▌ [n] No'));

  // Colors: the highlighted label gets the accent background (green for
  // download/No, red for the destructive Yes) and the marker keeps its color.
  const downloadYes = setPrompt(viewState('trending'), { type: 'download', repo, choice: 'yes' });
  const dColor = renderApp({ state: downloadYes, width: 72, height: 16, color: true });
  assert.ok(dColor.includes('\x1b[1;38;2;63;185;80m▌ \x1b[0m'));
  assert.ok(dColor.includes('\x1b[1;38;2;13;17;23;48;2;63;185;80m[y] Yes, download\x1b[0m'));
  assert.ok(stripAnsi(dColor) === renderApp({ state: downloadYes, width: 72, height: 16, color: false }));

  const rColor = renderApp({ state: removeYes, width: 72, height: 16, color: true });
  assert.ok(rColor.includes('\x1b[1;38;2;248;81;73m▌ \x1b[0m'));
  assert.ok(rColor.includes('\x1b[1;38;2;13;17;23;48;2;248;81;73m[y] Yes, delete\x1b[0m'));

  const rNo = setPrompt(viewState('catalogue'), { type: 'remove', entry, choice: 'no' });
  const rNoColor = renderApp({ state: rNo, width: 72, height: 16, color: true });
  assert.ok(rNoColor.includes('\x1b[1;38;2;13;17;23;48;2;63;185;80m[n] No\x1b[0m'));
});

test('tags prompt renders the editable input and stays inside the smallest terminal', () => {
  const longValue = 'typescript, trending, a-really-long-tag-name-that-keeps-going-and-going';
  const state = setPrompt(viewState('catalogue', { selected: 0 }), {
    type: 'tags',
    entry: makeCatalogue(3)[0],
    value: longValue,
  });
  const frame = renderApp({ state, width: 56, height: 12, color: false });
  const lines = linesOf(frame);
  assert.equal(lines.length, 12);
  assert.ok(frame.includes('Tags for acme/pkg-1'));
  assert.ok(frame.includes('Press Enter to save.'));
  assert.ok(frame.includes('> '));
  assert.ok(frame.includes('▌'), 'cursor is shown after the input');
  // The visible value is truncated from the start so the end stays in view.
  assert.ok(frame.includes('going'));
  assert.ok(!frame.includes('typescript, trending, a-really-long-tag-name-that-keeps-going-and-going'));
  for (const line of lines) assert.ok(visibleWidth(line) <= 56);
  const footer = lines.at(-1);
  assert.ok(footer.includes('Enter save'));
  assert.ok(footer.includes('Esc cancel'));

  const empty = setPrompt(viewState('catalogue'), {
    type: 'tags',
    entry: makeCatalogue(3)[0],
    value: '',
  });
  const emptyLines = linesOf(renderApp({ state: empty, width: 70, height: 20, color: false }));
  assert.ok(emptyLines.join('\n').includes('> ▌'));
});

test('catalogue, downloads and prompt frames never exceed terminal bounds', () => {
  const states = [
    viewState('catalogue', { selected: 0 }),
    viewState('catalogue', { selected: 2 }),
    viewState('catalogue', { entries: [] }),
    viewState('downloads', { selected: 0 }),
    viewState('downloads', { selected: 4 }),
    viewState('downloads', { jobs: [] }),
    viewState('downloads', { jobs: makeJobList().slice(0, 1).map((job) => ({ ...job, percent: 100, phase: 'Resolving deltas', status: 'cloning' })) }),
    setPrompt(viewState('trending'), { type: 'download', repo: makeItems(1)[0] }),
    setPrompt(viewState('trending'), { type: 'download', repo: makeItems(1)[0], choice: 'no' }),
    setPrompt(viewState('catalogue'), { type: 'remove', entry: makeCatalogue(1)[0] }),
    setPrompt(viewState('catalogue'), { type: 'remove', entry: makeCatalogue(1)[0], choice: 'yes' }),
    setPrompt(viewState('catalogue'), { type: 'tags', entry: makeCatalogue(1)[0], value: 'ai, agents, q' }),
    setStatus(viewState('downloads'), 'Downloaded acme/one into ' + LIBRARY, 'success'),
  ];
  const widths = [56, 60, 72, 80, 81, 100, 140];
  const heights = [12, 16, 24, 30, 50];
  for (const state of states) {
    for (const width of widths) {
      for (const height of heights) {
        const frame = renderApp({ state, width, height, color: false, spinnerFrame: 5 });
        const lines = linesOf(frame);
        assert.equal(lines.length, height, `height mismatch (${state.view}) at ${width}x${height}`);
        for (const line of lines) {
          assert.ok(
            visibleWidth(line) <= width,
            `line overflows ${width} cols (${state.view}): ${visibleWidth(line)} > ${width} in ${JSON.stringify(line)}`,
          );
        }
      }
    }
  }
});
