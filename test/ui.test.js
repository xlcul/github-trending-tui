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
  maxHelpScroll,
  renderApp,
} from '../src/ui.js';
import {
  createState,
  fetchStarted,
  fetchSucceeded,
  fetchFailed,
  appendMoreStarted,
  appendMoreSucceeded,
  appendMoreFailed,
  topicSearchRequested,
  topicFetchStarted,
  topicFetchSucceeded,
  topicFetchFailed,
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

  // Non-trending views keep the two-row header at narrow widths; row 2 holds
  // the catalogue filter/sort chip instead of the period pills.
  const cat = linesOf(renderApp({ state: viewState('catalogue'), width: 80, height: 20, color: false }));
  assert.match(cat[0], /GitHub Trending.*Trending.*Catalogue.*Downloads/);
  assert.match(cat[1], /^\s+sort Recent$/);
  assert.equal(visibleWidth(cat[1]), 80);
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
  assert.ok(footer.includes('Enter open'));
  assert.ok(footer.includes('u/U update'));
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
  assert.ok(frame.includes('Ctrl+D or Shift+D downloads a repository by URL.'));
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
  assert.ok(frame.includes('Tab cycles views; Ctrl+D downloads a repository by URL.'));
});

test('an active job shows a summary in other views until a status message replaces it', () => {
  const base = viewState('trending', { selected: 2 });
  const trendingFooter = linesOf(renderApp({ state: base, width: 100, height: 30, spinnerFrame: 4, color: false })).at(-1);
  assert.ok(trendingFooter.includes('⠼ Downloading acme/one… 42%'));
  assert.ok(trendingFooter.includes('Tab downloads'));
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

/* -------------------------------------------------------------------------- */
/* Help overlay, catalogue filter/sort, text prompts, topic search and lazy   */
/* loading in the renderer                                                     */
/* -------------------------------------------------------------------------- */

function catFixture() {
  return [
    {
      id: 'acme/zeta', owner: 'acme', name: 'zeta', fullName: 'acme/zeta',
      url: 'https://github.com/acme/zeta', description: 'Machine learning toolkit',
      language: 'Python', stars: 50, tags: ['ai', 'ml'],
      downloadedAt: 300, updatedAt: null, path: 'acme\\zeta', available: true,
    },
    {
      id: 'beta/alpha', owner: 'beta', name: 'alpha', fullName: 'beta/alpha',
      url: 'https://github.com/beta/alpha', description: 'Command line helper',
      language: 'TypeScript', stars: 500, tags: ['cli', 'web'],
      downloadedAt: 200, updatedAt: 500, path: 'beta\\alpha', available: false,
    },
    {
      id: 'acme/beta', owner: 'acme', name: 'beta', fullName: 'acme/beta',
      url: 'https://github.com/acme/beta', description: 'Tiny HTTP server',
      language: 'Go', stars: 500, tags: ['cli', 'server'],
      downloadedAt: 100, updatedAt: 500, path: 'acme\\beta', available: true,
    },
  ];
}

function topicUiItems(count) {
  return makeItems(count).map((item) => ({
    ...item,
    forks: null,
    periodStars: null,
    periodWord: 'stars',
    topic: 'ai',
  }));
}

function topicUiState(count = 20) {
  let state = viewState('trending', { jobs: [] });
  state = topicSearchRequested(state, { slug: 'ai', query: 'AI' });
  state = topicFetchStarted(state, { slug: 'ai', query: 'AI' });
  state = topicFetchSucceeded(state, {
    slug: 'ai',
    items: topicUiItems(count),
    fetchedAt: new Date(2026, 0, 1, 12, 34).getTime(),
  });
  return state;
}

test('help overlay lists every key for the current view and the global keys', () => {
  const expectations = {
    trending: [
      'Keys — Trending',
      'Move between repositories',
      'Daily/Weekly/Monthly (or Rising/Active/All-Time in Topic)',
      'Open the repository in Little Zen',
      'Star / unstar repository (bookmarks to Catalogue without cloning)',
      'Download the selected repository (asks first)',
      'Search repositories by GitHub topic tag',
      'Leave a topic search and return to Trending',
    ],
    catalogue: [
      'Keys — Catalogue',
      'Switch between Downloaded and ★ Starred lists',
      'Open folder (or Little Zen for starred-only repos)',
      'Update selected package / update all downloaded packages',
      'Remove downloaded package (asks first) or unstar',
      'Clone a starred-only or missing package',
      'Add a repository by owner/repo or GitHub URL',
      'Filter by name, owner, language, #tag or description',
      'Cycle sort: Recent, Updated, Name, Stars, Language',
      'Reload the catalogue from disk',
    ],
    downloads: [
      'Keys — Downloads',
      'Cancel the selected queued or running job',
      'Open the folder of a finished download',
    ],
  };
  const shared = [
    'Every tab',
    'Cycle Trending, Catalogue and Downloads',
    'Download a repository by GitHub URL or owner/repo (pastes clipboard)',
    'Open or close this help',
    'Quit (Ctrl+C also works inside dialogs)',
    'Dialogs and text prompts',
    'Choose Yes or No in a confirmation',
    'Activate the highlighted choice, save input or run a search',
    'Answer a confirmation directly',
    'Delete the last character in a text prompt',
    'Clear a text prompt',
    'Cancel a dialog without changing anything',
  ];

  for (const [view, expected] of Object.entries(expectations)) {
    const state = { ...viewState(view), helpOpen: true, helpScroll: 0 };
    const frame = renderApp({ state, width: 100, height: 70, color: false });
    const lines = linesOf(frame);
    const plain = lines.join('\n');
    assert.equal(lines.length, 70);
    for (const text of [...expected, ...shared]) {
      assert.ok(plain.includes(text), `${view} help should mention ${JSON.stringify(text)}`);
    }
    // The title and last entry are visible when the terminal is tall enough.
    assert.ok(plain.includes(expected[0]));
    assert.ok(plain.includes('Cancel a dialog without changing anything'));
    // View-specific sections are not mixed in from other views.
    if (view !== 'catalogue') assert.ok(!plain.includes('Keys — Catalogue'));
    if (view !== 'trending') assert.ok(!plain.includes('Search repositories by GitHub topic tag'));
    if (view !== 'downloads') assert.ok(!plain.includes('Cancel the selected queued or running job'));

    const footer = lines.at(-1);
    assert.ok(footer.includes('?/Esc close'));
    assert.ok(footer.includes('↑↓ scroll'));
    assert.ok(footer.includes('PgUp/PgDn page'));
    assert.ok(footer.includes('g/G top/end'));
    assert.match(footer, /lines 1–\d+ of \d+/);
    for (const line of lines) assert.ok(visibleWidth(line) <= 100);
  }
});

test('help overlay fits the smallest terminal', () => {
  for (const view of ['trending', 'catalogue', 'downloads']) {
    const state = { ...viewState(view), helpOpen: true, helpScroll: 0 };
    const frame = renderApp({ state, width: MIN_WIDTH, height: MIN_HEIGHT, color: false });
    const lines = linesOf(frame);
    assert.equal(lines.length, MIN_HEIGHT);
    assert.ok(lines.join('\n').includes(`Keys — ${view[0].toUpperCase()}${view.slice(1)}`));
    const footer = lines.at(-1);
    assert.ok(footer.includes('?/Esc close'));
    assert.match(footer, /lines 1–\d+ of \d+/);
    for (const line of lines) assert.ok(visibleWidth(line) <= MIN_WIDTH);
    // The help scroll clamp accounts for the two-row narrow header.
    assert.ok(maxHelpScroll({ view, width: MIN_WIDTH, rows: MIN_HEIGHT }) > 0);
  }
});

test('help overlay scrolls to the last page and maxHelpScroll reports the clamp', () => {
  const base = { ...viewState('catalogue'), helpOpen: true, helpScroll: 0 };
  const max = maxHelpScroll({ view: 'catalogue', width: 80, rows: 20 });
  assert.ok(max > 0);
  assert.equal(maxHelpScroll({ view: 'catalogue', width: 100, rows: 70 }), 0, 'tall terminal shows everything');
  assert.ok(
    maxHelpScroll({ view: 'catalogue', width: MIN_WIDTH, rows: 12 }) >
      maxHelpScroll({ view: 'catalogue', width: 100, rows: 20 }),
    'narrower/smaller terminals need more scroll room',
  );
  assert.equal(maxHelpScroll({ view: 'trending', width: 100, rows: 40 }), 0);
  assert.ok(maxHelpScroll({ view: 'trending', width: 80, rows: 20 }) > 0);

  // Offset 0 shows the title and first entries.
  const first = linesOf(renderApp({ state: base, width: 80, height: 20, color: false }));
  assert.ok(first.join('\n').includes('Keys — Catalogue'));
  assert.ok(first.join('\n').includes('Add a repository by owner/repo or GitHub URL'));
  assert.match(first.at(-1), new RegExp(`lines 1–\\d+ of ${max + 13}`));

  // 100000 (what G/End produce) renders clamped to the last page.
  const last = linesOf(renderApp({ state: { ...base, helpScroll: 100000 }, width: 80, height: 20, color: false }));
  const lastPlain = last.join('\n');
  const total = max + 13;
  assert.ok(lastPlain.includes('Cancel a dialog without changing anything'));
  assert.ok(lastPlain.includes('Clear a text prompt'));
  assert.ok(!lastPlain.includes('Add a repository by owner/repo or GitHub URL'), 'early entries scrolled out of view');
  assert.ok(lastPlain.includes('Keys — Catalogue'), 'the overlay title stays pinned');
  assert.ok(last.at(-1).includes(`lines ${max + 1}–${total} of ${total}`));
  for (const line of last) assert.ok(visibleWidth(line) <= 80);
});

test('catalogue header shows the filter/sort chip and the footer reports hidden entries', () => {
  let state = viewState('catalogue', { entries: catFixture(), selected: 0, jobs: [] });
  state = { ...state, catalogueQuery: '#cli', catalogueSort: 'stars' };

  const lines = linesOf(renderApp({ state, width: 100, height: 24, color: false }));
  const plain = lines.join('\n');
  assert.ok(lines[0].includes('filter "#cli" · sort Stars'));
  assert.ok(lines[0].includes('Catalogue'));
  assert.ok(!lines[0].includes('Daily'), 'period pills never appear outside Trending');
  assert.ok(plain.includes('beta/alpha'));
  assert.ok(plain.includes('acme/beta'));
  assert.ok(!plain.includes('acme/zeta'), 'filtered-out entries are hidden');
  assert.ok(plain.includes('missing'), 'only the visible missing package is flagged');

  const footer = lines.at(-1);
  assert.ok(footer.includes('Esc clear filter'));
  assert.ok(footer.includes('↑↓ move'));
  assert.ok(footer.includes('1–2 of 2 · 1 hidden · 1 missing'));
  for (const line of lines) assert.ok(visibleWidth(line) <= 100);

  // Without a filter the chip only shows the sort mode.
  const unfiltered = linesOf(renderApp({
    state: { ...state, catalogueQuery: '', catalogueSort: 'name' },
    width: 100,
    height: 24,
    color: false,
  }));
  assert.ok(unfiltered[0].includes('sort Name'));
  assert.ok(!unfiltered[0].includes('filter "'));
  assert.ok(!unfiltered.at(-1).includes('Esc clear filter'));
  assert.ok(unfiltered.at(-1).includes('1–3 of 3 · 1 missing'));
  // Name order: acme/beta, acme/zeta, beta/alpha.
  assert.ok(unfiltered.join('\n').indexOf('acme/beta') < unfiltered.join('\n').indexOf('acme/zeta'));

  // Every sort mode has its label in the chip.
  for (const [sort, label] of [
    ['downloaded', 'Recent'],
    ['updated', 'Updated'],
    ['name', 'Name'],
    ['stars', 'Stars'],
    ['language', 'Language'],
  ]) {
    const header = linesOf(renderApp({
      state: { ...state, catalogueQuery: '', catalogueSort: sort },
      width: 100,
      height: 24,
      color: false,
    }))[0];
    assert.ok(header.includes(`sort ${label}`), `sort ${sort} shows ${label}`);
  }

  // At narrow widths the chip moves to the right of the second header row.
  const narrow = linesOf(renderApp({ state, width: 80, height: 20, color: false }));
  assert.match(narrow[1], /\s+filter "#cli" · sort Stars$/);
  assert.equal(visibleWidth(narrow[1]), 80);
});

test('catalogue shows a no-matches panel when the filter hides everything', () => {
  const state = {
    ...viewState('catalogue', { entries: catFixture(), selected: 0, jobs: [] }),
    catalogueQuery: 'zzz',
  };
  const frame = renderApp({ state, width: 100, height: 30, color: false });
  const lines = linesOf(frame);
  const plain = lines.join('\n');
  assert.ok(plain.includes('No packages match "zzz".'));
  assert.ok(plain.includes('Try another search, or press Esc to clear the filter.'));
  assert.ok(plain.includes('Use #tag to match a tag, or / to edit the filter.'));
  assert.ok(plain.includes('Press a to add a repository, s to change the sort.'));
  assert.ok(lines[0].includes('filter "zzz" · sort Recent'));
  const footer = lines.at(-1);
  assert.ok(footer.includes('Esc clear filter'));
  assert.ok(footer.includes('0–0 of 0 · 3 hidden'));
  for (const line of lines) assert.ok(visibleWidth(line) <= 100);
});

test('filter, add and topic prompts share the text prompt layout', () => {
  const catalogue = viewState('catalogue', { entries: catFixture() });

  // Filter prompt with a live match count.
  let lines = linesOf(renderApp({
    state: setPrompt(catalogue, { type: 'filter', value: '#cli', original: '' }),
    width: 100,
    height: 24,
    color: false,
  }));
  let plain = lines.join('\n');
  assert.ok(plain.includes('Filter catalogue'));
  assert.ok(plain.includes('Match name, owner, language, #tag or description. Enter keeps it, Esc reverts.'));
  assert.ok(plain.includes('> #cli▌'));
  assert.ok(plain.includes('2 of 3 packages match.'));
  assert.ok(lines.at(-1).includes('Enter apply'));
  assert.ok(lines.at(-1).includes('Esc revert'));
  assert.ok(lines.at(-1).includes('Ctrl+U clear'));

  lines = linesOf(renderApp({
    state: setPrompt(catalogue, { type: 'filter', value: '', original: '' }),
    width: 100,
    height: 24,
    color: false,
  }));
  assert.ok(lines.join('\n').includes('3 packages in the catalogue.'));
  const single = viewState('catalogue', { entries: catFixture().slice(0, 1) });
  assert.ok(
    linesOf(renderApp({
      state: setPrompt(single, { type: 'filter', value: '', original: '' }),
      width: 100,
      height: 24,
      color: false,
    })).join('\n').includes('1 package in the catalogue.'),
  );

  // Add prompt with a validation error painted red.
  const addState = setPrompt(catalogue, {
    type: 'add',
    value: 'not a repo',
    error: 'Use owner/repo (for example microsoft/vscode).',
  });
  lines = linesOf(renderApp({ state: addState, width: 100, height: 24, color: false }));
  plain = lines.join('\n');
  assert.ok(plain.includes('Add a repository'));
  assert.ok(plain.includes('Enter owner/repo or a GitHub URL (e.g. microsoft/vscode).'));
  assert.ok(plain.includes('> not a repo▌'));
  assert.ok(plain.includes('Use owner/repo (for example microsoft/vscode).'));
  assert.ok(lines.at(-1).includes('Enter add'));
  assert.ok(lines.at(-1).includes('Esc cancel'));
  const colored = renderApp({ state: addState, width: 100, height: 24, color: true });
  assert.ok(colored.includes('\x1b[1;38;2;248;81;73mUse owner/repo'), 'error message is bold red');

  // Download-from-URL prompt highlights clipboard text and submits with Enter.
  const downloadPrompt = setPrompt(viewState('trending'), {
    type: 'add',
    value: 'https://github.com/acme/widget',
    error: null,
    mode: 'download',
    selected: true,
  });
  lines = linesOf(renderApp({ state: downloadPrompt, width: 100, height: 24, color: false }));
  plain = lines.join('\n');
  assert.ok(plain.includes('Download a repository'));
  assert.ok(plain.includes('Enter a GitHub URL or owner/repo.'));
  assert.ok(plain.includes('Clipboard text is preselected'));
  assert.ok(plain.includes('> https://github.com/acme/widget'));
  assert.ok(plain.includes('Clipboard text selected'));
  assert.ok(lines.at(-1).includes('Enter download'));
  assert.ok(lines.at(-1).includes('Esc cancel'));
  const downloadColored = renderApp({ state: downloadPrompt, width: 100, height: 24, color: true });
  assert.ok(
    downloadColored.includes('\x1b[1;38;2;13;17;23;48;2;88;166;255mhttps://github.com/acme/widget'),
    'clipboard text is highlighted',
  );

  // Topic prompt previews the normalised slug, or shows the error.
  const topicPrompt = setPrompt(viewState('trending'), { type: 'topic', value: '#AI Agents', error: null });
  lines = linesOf(renderApp({ state: topicPrompt, width: 100, height: 24, color: false }));
  plain = lines.join('\n');
  assert.ok(plain.includes('Search GitHub by tag'));
  assert.ok(plain.includes('Type a topic tag, e.g. ai, cli or react. Enter browses github.com/topics.'));
  assert.ok(plain.includes('> #AI Agents▌'));
  assert.ok(plain.includes('Topic: #ai-agents'));
  assert.ok(lines.at(-1).includes('Enter search'));

  const topicError = setPrompt(viewState('trending'), {
    type: 'topic',
    value: '!!!',
    error: 'Type a topic tag, e.g. ai or react.',
  });
  plain = linesOf(renderApp({ state: topicError, width: 100, height: 24, color: false })).join('\n');
  assert.ok(plain.includes('Type a topic tag, e.g. ai or react.'));
  assert.ok(!plain.includes('Topic: #'), 'no slug preview for an invalid tag');

  const topicEmpty = setPrompt(viewState('trending'), { type: 'topic', value: '', error: null });
  plain = linesOf(renderApp({ state: topicEmpty, width: 100, height: 24, color: false })).join('\n');
  assert.ok(!plain.includes('Topic: #'));

  // All three prompts fit the smallest terminal.
  for (const state of [addState, downloadPrompt, topicPrompt, topicError, topicEmpty,
    setPrompt(catalogue, { type: 'filter', value: '#cli', original: '' })]) {
    const small = linesOf(renderApp({ state, width: MIN_WIDTH, height: MIN_HEIGHT, color: false }));
    assert.equal(small.length, MIN_HEIGHT);
    assert.ok(small.some((line) => line.includes('> ')));
    for (const line of small) assert.ok(visibleWidth(line) <= MIN_WIDTH);
  }
});

test('topic search results render like trending items with a topic chip and Esc hint', () => {
  const state = topicUiState(20);
  const lines = linesOf(renderApp({ state, width: 100, height: 50, color: false }));
  const plain = lines.join('\n');
  assert.ok(lines[0].includes('topic #ai'));
  assert.ok(!lines[0].includes('Daily'), 'the topic chip replaces the period pills');
  assert.ok(lines[0].includes('Trending'));
  assert.ok(plain.includes('owner/repo-1'));
  assert.ok(plain.includes('owner/repo-10'));
  assert.ok(!plain.includes('owner/repo-11'), 'page 1 only shows the first 10 items');
  assert.ok(plain.includes('★ 1,234'));
  assert.ok(plain.includes('● TypeScript'));
  assert.ok(!plain.includes('forks'), 'topic items have no fork count');
  const footer = lines.at(-1);
  assert.ok(footer.includes('Esc trending'));
  assert.ok(footer.includes('1–10 of 20 · p.1/2+'), 'a trailing + signals more pages can load');
  for (const line of lines) assert.ok(visibleWidth(line) <= 100);

  // Second page and exhausted topics drop the +.
  const second = linesOf(renderApp({ state: { ...state, selected: 10 }, width: 100, height: 50, color: false }));
  assert.ok(second.at(-1).includes('11–20 of 20 · p.2/2+'));
  assert.ok(second.join('\n').includes('owner/repo-20'));
  assert.ok(!second.join('\n').includes('owner/repo-10 '));
  const done = { ...state, topic: { ...state.topic, exhausted: true } };
  const doneFooter = linesOf(renderApp({ state: { ...done, selected: 10 }, width: 100, height: 50, color: false })).at(-1);
  assert.ok(doneFooter.includes('11–20 of 20 · p.2/2'));
  assert.ok(!doneFooter.includes('p.2/2+'));

  // Narrow terminals right-align the chip on the second header row.
  const narrow = linesOf(renderApp({ state, width: MIN_WIDTH, height: 16, color: false }));
  assert.match(narrow[1], /\s+topic #ai$/);
  assert.equal(visibleWidth(narrow[1]), MIN_WIDTH);
  assert.ok(narrow.at(-1).includes('Esc trending'));
  for (const line of narrow) assert.ok(visibleWidth(line) <= MIN_WIDTH);
});

test('topic loading, empty, error and loading-more states explain what is happening', () => {
  const idle = viewState('trending', { jobs: [] });
  const started = topicFetchStarted(
    topicSearchRequested(idle, { slug: 'ai', query: 'AI' }),
    { slug: 'ai', query: 'AI' },
  );

  // Loading first page.
  let frame = renderApp({ state: started, width: 100, height: 30, spinnerFrame: 4, color: false });
  let plain = frame;
  assert.ok(plain.includes('Fetching GitHub topic #ai…'));
  assert.ok(linesOf(frame)[0].includes('topic #ai'));
  let footer = linesOf(frame).at(-1);
  assert.ok(footer.includes('Loading #ai…'));
  assert.ok(!footer.includes('Esc trending'), 'the spinner replaces the hints while loading');

  // Error.
  const failed = topicFetchFailed(started, { slug: 'ai', error: 'GitHub responded with HTTP 503.' });
  frame = renderApp({ state: failed, width: 100, height: 30, color: false });
  plain = frame;
  assert.ok(plain.includes("▲ Couldn't load #ai"));
  assert.ok(plain.includes('GitHub responded with HTTP 503.'));
  assert.ok(plain.includes('Press r to retry, or Esc to go back to Trending.'));

  // Empty result.
  const empty = topicFetchSucceeded(started, { slug: 'ai', items: [], fetchedAt: 1234 });
  frame = renderApp({ state: empty, width: 100, height: 30, color: false });
  plain = frame;
  assert.ok(plain.includes('No repositories for #ai.'));
  assert.ok(plain.includes('Try another tag with s, or press Esc to go back to Trending.'));

  // Loading more pages keeps the current list and shows a spinner in the footer.
  const loaded = topicUiState(20);
  const loadingMore = {
    ...loaded,
    selected: 23,
    topic: { ...loaded.topic, loadingMore: true },
  };
  frame = renderApp({ state: loadingMore, width: 100, height: 45, spinnerFrame: 2, color: false });
  footer = linesOf(frame).at(-1);
  assert.ok(frame.includes('owner/repo-20'));
  assert.ok(footer.includes('⠹ Loading more #ai…'));
  assert.ok(footer.includes('11–20 of 20 · p.2/2+'));

  // A failed lazy batch falls back to a retry hint in the footer.
  const moreFailed = { ...loaded, topic: { ...loaded.topic, moreError: 'timeout' } };
  footer = linesOf(renderApp({ state: moreFailed, width: 100, height: 30, color: false })).at(-1);
  assert.ok(footer.includes('▲ timeout  (l to retry)'));
  assert.ok(!footer.includes('Loading more'));
});

test('trending footer marks loadable pages with + and shows lazy loading states', () => {
  let state = viewState('trending', { count: 11, jobs: [] });
  let footer = linesOf(renderApp({ state, width: 100, height: 45, color: false })).at(-1);
  assert.ok(footer.includes('1–10 of 11 · p.1/2+'), 'more pages can be loaded on demand');

  // Exhausted lists drop the trailing +.
  const exhausted = {
    ...state,
    cache: { ...state.cache, daily: { ...state.cache.daily, exhausted: true } },
  };
  footer = linesOf(renderApp({ state: exhausted, width: 100, height: 45, color: false })).at(-1);
  assert.ok(footer.includes('1–10 of 11 · p.1/2'));
  assert.ok(!footer.includes('p.1/2+'));

  // While a lazy batch is in flight the footer shows a spinner and keeps page info.
  const loadingMore = appendMoreStarted(state, 'daily');
  footer = linesOf(renderApp({ state: loadingMore, width: 100, height: 45, spinnerFrame: 0, color: false })).at(-1);
  assert.ok(footer.includes('⠋ Loading more daily trending…'));
  assert.ok(footer.includes('1–10 of 11 · p.1/2+'));

  // A failed lazy batch surfaces the error with a retry hint.
  const failedMore = appendMoreFailed(state, 'daily', 'GitHub responded with HTTP 503.');
  footer = linesOf(renderApp({ state: failedMore, width: 100, height: 45, color: false })).at(-1);
  assert.ok(footer.includes('▲ GitHub responded with HTTP 503.  (l to retry)'));
  assert.ok(!footer.includes('Loading more'));

  // Appending updates the total and page count and clears the error.
  const appended = appendMoreSucceeded(failedMore, 'daily', {
    items: makeItems(5).map((item, index) => ({ ...item, fullName: `owner/extra-${index + 1}` })),
    languages: ['python'],
  });
  footer = linesOf(renderApp({ state: appended, width: 100, height: 45, color: false })).at(-1);
  assert.ok(footer.includes('1–10 of 16 · p.1/2+'));
  assert.ok(!footer.includes('(l to retry)'));
});

test('help, filter, topic and lazy-loading frames never exceed terminal bounds', () => {
  const loadingMore = appendMoreStarted(viewState('trending', { count: 11 }), 'daily');
  const topic = topicUiState(20);
  const states = [
    { ...viewState('trending'), helpOpen: true },
    { ...viewState('catalogue', { entries: catFixture() }), helpOpen: true, helpScroll: 100000 },
    { ...viewState('downloads'), helpOpen: true, helpScroll: 4 },
    { ...viewState('catalogue', { entries: catFixture() }), catalogueQuery: '#cli', catalogueSort: 'stars' },
    { ...viewState('catalogue', { entries: catFixture() }), catalogueQuery: 'zzz' },
    setPrompt(viewState('catalogue', { entries: catFixture() }), { type: 'filter', value: '#cli', original: '' }),
    setPrompt(viewState('catalogue', { entries: catFixture() }), { type: 'add', value: 'bad', error: 'Use owner/repo (for example microsoft/vscode).' }),
    setPrompt(viewState('trending'), { type: 'topic', value: '#AI Agents', error: null }),
    setPrompt(viewState('trending'), { type: 'topic', value: '', error: 'Type a topic tag, e.g. ai or react.' }),
    loadingMore,
    { ...loadingMore, cache: { ...loadingMore.cache, daily: { ...loadingMore.cache.daily, moreError: 'timeout' } } },
    topic,
    { ...topic, selected: 10, topic: { ...topic.topic, loadingMore: true } },
    { ...topic, topic: { ...topic.topic, error: 'boom', items: [] } },
    topicFetchStarted(topicSearchRequested(viewState('trending'), { slug: 'ai' }), { slug: 'ai' }),
    topicFetchFailed(topicSearchRequested(viewState('trending'), { slug: 'ai' }), { slug: 'ai', error: 'boom' }),
    topicFetchSucceeded(topicFetchStarted(topicSearchRequested(viewState('trending'), { slug: 'ai' }), { slug: 'ai' }), { slug: 'ai', items: [], fetchedAt: 1 }),
  ];
  const widths = [56, 60, 72, 80, 81, 100, 140];
  const heights = [12, 16, 24, 30, 50];
  for (const state of states) {
    for (const width of widths) {
      for (const height of heights) {
        const frame = renderApp({ state, width, height, color: false, spinnerFrame: 5 });
        const lines = linesOf(frame);
        assert.equal(lines.length, height, `height mismatch at ${width}x${height}`);
        for (const line of lines) {
          assert.ok(
            visibleWidth(line) <= width,
            `line overflows ${width} cols at ${width}x${height}: ${visibleWidth(line)} > ${width} in ${JSON.stringify(line)}`,
          );
        }
      }
    }
  }
});
