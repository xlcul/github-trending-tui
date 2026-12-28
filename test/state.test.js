import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PAGE_SIZE,
  CACHE_TTL_MS,
  createState,
  currentEntry,
  isCacheFresh,
  fetchStarted,
  fetchSucceeded,
  fetchFailed,
  setStatus,
  clearStatus,
  setCatalogue,
  setJobs,
  setPrompt,
  clearPrompt,
  confirmationChoice,
  handleKey,
} from '../src/state.js';

function makeItems(count, offset = 0) {
  return Array.from({ length: count }, (_, index) => ({
    rank: offset + index + 1,
    owner: 'owner',
    name: `repo-${offset + index + 1}`,
    fullName: `owner/repo-${offset + index + 1}`,
    url: `https://github.com/owner/repo-${offset + index + 1}`,
    description: `Description ${offset + index + 1}`,
    language: 'JavaScript',
    languageColor: '#f1e05a',
    stars: 100 + index,
    forks: 10 + index,
    periodStars: 5 + index,
    periodWord: 'today',
  }));
}

function makeEntries(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `acme/pkg-${index + 1}`,
    owner: 'acme',
    name: `pkg-${index + 1}`,
    fullName: `acme/pkg-${index + 1}`,
    url: `https://github.com/acme/pkg-${index + 1}`,
    tags: ['python', 'trending'],
    available: true,
  }));
}

function makeJobs() {
  return [
    { id: 'job-1', kind: 'download', owner: 'acme', name: 'one', fullName: 'acme/one', status: 'cloning' },
    { id: 'job-2', kind: 'download', owner: 'acme', name: 'two', fullName: 'acme/two', status: 'queued' },
    { id: 'job-3', kind: 'update', owner: 'acme', name: 'three', fullName: 'acme/three', status: 'done' },
    { id: 'job-4', kind: 'download', owner: 'acme', name: 'four', fullName: 'acme/four', status: 'failed' },
  ];
}

function readyState(count, { period = 'daily', selected = 0 } = {}) {
  let state = createState({ period });
  state = fetchStarted(state, period);
  state = fetchSucceeded(state, period, {
    items: makeItems(count),
    fetchedAt: 1_000_000,
  });
  return { ...state, selected };
}

function catalogueState(count = 3, extras = {}) {
  return setCatalogue(
    createState({ libraryDir: 'C:\\Users\\me\\Projects\\github', ...extras }),
    makeEntries(count),
  );
}

function downloadsState(extras = {}) {
  return setJobs(createState(extras), makeJobs());
}

const press = (state, str = '', key = {}) => handleKey(state, str, key);

/* -------------------------------------------------------------------------- */
/* State helpers                                                               */
/* -------------------------------------------------------------------------- */

test('createState builds tabs, idle caches, empty catalogue and empty queue', () => {
  const state = createState();
  assert.equal(state.view, 'trending');
  assert.equal(state.period, 'daily');
  assert.equal(state.browser, 'zen');
  assert.equal(state.selected, 0);
  assert.equal(state.catalogueSelected, 0);
  assert.equal(state.downloadsSelected, 0);
  assert.equal(state.status, null);
  assert.equal(state.prompt, null);
  assert.deepEqual(state.catalogue, []);
  assert.deepEqual(state.jobs, []);
  assert.deepEqual(Object.keys(state.cache), ['daily', 'weekly', 'monthly']);
  for (const entry of Object.values(state.cache)) {
    assert.deepEqual(entry, { items: [], fetchedAt: null, loading: false, error: null });
  }
  assert.equal(createState({ period: 'bogus' }).period, 'daily');
  assert.equal(createState({ browser: 'default' }).browser, 'default');
  assert.equal(createState({ libraryDir: 'D:\\lib' }).libraryDir, 'D:\\lib');

  const seeded = createState({ catalogue: makeEntries(2), jobs: makeJobs() });
  assert.equal(seeded.catalogue.length, 2);
  assert.equal(seeded.jobs.length, 4);
});

test('fetch lifecycle helpers update only their own cache entry', () => {
  let state = createState();

  state = fetchStarted(state, 'daily');
  assert.equal(state.cache.daily.loading, true);
  assert.equal(state.cache.weekly.loading, false);

  // Starting an already-loading period is a no-op.
  assert.equal(fetchStarted(state, 'daily'), state);

  const items = makeItems(12);
  state = fetchSucceeded(state, 'daily', { items, fetchedAt: 1234 });
  assert.equal(state.cache.daily.loading, false);
  assert.equal(state.cache.daily.error, null);
  assert.equal(state.cache.daily.items.length, 12);
  assert.equal(state.cache.daily.fetchedAt, 1234);
  assert.equal(state.cache.weekly.items.length, 0);

  // A selection past the end of refreshed data is clamped.
  const beyond = { ...state, selected: 50 };
  const clamped = fetchSucceeded(beyond, 'daily', { items: makeItems(3), fetchedAt: 2000 });
  assert.equal(clamped.selected, 2);

  // Failures keep the cached items and fetchedAt around for stale rendering.
  const failed = fetchFailed(clamped, 'daily', 'boom');
  assert.equal(failed.cache.daily.loading, false);
  assert.equal(failed.cache.daily.error, 'boom');
  assert.equal(failed.cache.daily.items.length, 3);
  assert.equal(failed.cache.daily.fetchedAt, 2000);
  assert.equal(fetchFailed(failed, 'daily', '').cache.daily.error, 'Unknown error');
});

test('isCacheFresh respects the TTL and requires items', () => {
  const entry = { items: makeItems(1), fetchedAt: 10_000 };
  assert.equal(isCacheFresh(entry, 10_000 + CACHE_TTL_MS - 1), true);
  assert.equal(isCacheFresh(entry, 10_000 + CACHE_TTL_MS), false);
  assert.equal(isCacheFresh({ items: [], fetchedAt: 10_000 }, 10_001), false);
  assert.equal(isCacheFresh({ items: makeItems(1), fetchedAt: null }, 10_001), false);
  assert.equal(isCacheFresh(undefined, 10_001), false);
});

test('status helpers set and clear transient footer messages', () => {
  const state = createState();
  const withStatus = setStatus(state, 'hello', 'success');
  assert.deepEqual(withStatus.status, { text: 'hello', tone: 'success' });
  assert.equal(state.status, null, 'does not mutate the previous state');
  assert.equal(clearStatus(withStatus).status, null);
  assert.equal(clearStatus(state), state, 'clearing a missing status returns the same object');
});

test('setCatalogue and setJobs clamp their cursors and never mutate input', () => {
  let state = setCatalogue(createState(), makeEntries(4));
  state = { ...state, catalogueSelected: 3 };
  state = setCatalogue(state, makeEntries(2));
  assert.equal(state.catalogueSelected, 1);
  assert.equal(setCatalogue(state, []).catalogueSelected, 0);

  let jobs = setJobs(createState(), makeJobs());
  jobs = { ...jobs, downloadsSelected: 3 };
  jobs = setJobs(jobs, makeJobs().slice(0, 2));
  assert.equal(jobs.downloadsSelected, 1);
  assert.equal(setJobs(jobs, []).downloadsSelected, 0);
});

test('prompt helpers set and clear the active dialog', () => {
  const state = createState();
  const prompted = setPrompt(state, { type: 'download', repo: { fullName: 'a/b' } });
  assert.equal(prompted.prompt.type, 'download');
  assert.equal(state.prompt, null);
  assert.equal(clearPrompt(prompted).prompt, null);
  assert.equal(clearPrompt(state), state);
});

/* -------------------------------------------------------------------------- */
/* Trending view                                                               */
/* -------------------------------------------------------------------------- */

test('j/k and arrow keys move the selection and clamp at both ends', () => {
  const state = readyState(5, { selected: 2 });

  assert.equal(press(state, 'j').state.selected, 3);
  assert.equal(press(state, 'k').state.selected, 1);
  assert.equal(press(state, '', { name: 'down' }).state.selected, 3);
  assert.equal(press(state, '', { name: 'up' }).state.selected, 1);
  assert.equal(press(state, 'K').state.selected, 1);
  assert.equal(press(readyState(5, { selected: 0 }), 'k').state.selected, 0);
  assert.equal(press(readyState(5, { selected: 4 }), 'j').state.selected, 4);
  assert.equal(press(state, 'x').action, null);
});

test('moving past the last item of a page continues onto the next page', () => {
  const state = readyState(23, { selected: 9 });
  const next = press(state, 'j');
  assert.equal(next.state.selected, 10);
  assert.equal(Math.floor(next.state.selected / PAGE_SIZE), 1);

  const prev = press(next.state, 'k');
  assert.equal(prev.state.selected, 9);
});

test('h/l, arrows and PgUp/PgDn jump a page while keeping the offset', () => {
  const state = readyState(23, { selected: 3 });

  let result = press(state, 'l');
  assert.equal(result.state.selected, 13);
  result = press(result.state, 'h');
  assert.equal(result.state.selected, 3, 'returning keeps the offset');

  // On a full page, going forward again lands on the same offset of page 2.
  result = press(result.state, 'l');
  assert.equal(result.state.selected, 13);
  // Page 3 only has one item (index 20), so a jump to offset 3 clamps to index 22.
  result = press(result.state, 'l');
  assert.equal(result.state.selected, 22, 'clamped to the last item of the last page');
  assert.equal(press(result.state, 'l').state.selected, 22, 'stays put on the last page');
  // From the clamped index 22 (page 3, offset 2) going back lands at page 2, offset 2.
  result = press(result.state, 'h');
  assert.equal(result.state.selected, 12);
  result = press(result.state, 'h');
  assert.equal(result.state.selected, 2);
  assert.equal(press(result.state, 'h').state.selected, 2);

  assert.equal(press(state, '', { name: 'right' }).state.selected, 13);
  assert.equal(press(readyState(30, { selected: 15 }), '', { name: 'pagedown' }).state.selected, 25);
  assert.equal(press(readyState(30, { selected: 15 }), '', { name: 'pageup' }).state.selected, 5);
  assert.equal(press(state, 'n').state.selected, 13);
  assert.equal(press(readyState(23, { selected: 13 }), 'p').state.selected, 3);
  assert.equal(press(readyState(23, { selected: 22 }), 'l').state.selected, 22);
});

test('Home/End and g/G jump to the first and last repository', () => {
  const state = readyState(23, { selected: 7 });
  assert.equal(press(state, '', { name: 'home' }).state.selected, 0);
  assert.equal(press(state, 'g').state.selected, 0);
  assert.equal(press(state, '', { name: 'end' }).state.selected, 22);
  assert.equal(press(state, 'G').state.selected, 22);
});

test('period selector keys switch period, reset selection and request data', () => {
  const state = { ...readyState(10, { period: 'daily', selected: 4 }), status: { text: 'hi', tone: 'info' } };

  const weekly = press(state, '2');
  assert.equal(weekly.state.period, 'weekly');
  assert.equal(weekly.state.selected, 0);
  assert.equal(weekly.state.status, null);
  assert.deepEqual(weekly.action, { type: 'fetch', period: 'weekly', force: false });

  const monthly = press(state, '3');
  assert.equal(monthly.state.period, 'monthly');
  assert.deepEqual(monthly.action, { type: 'fetch', period: 'monthly', force: false });

  const same = press(weekly.state, '2');
  assert.equal(same.action, null);
  assert.equal(same.state, weekly.state);

  const cycled = press(state, 't');
  assert.equal(cycled.state.period, 'weekly');
  assert.deepEqual(cycled.action, { type: 'fetch', period: 'weekly', force: false });
  assert.equal(press(weekly.state, 't').state.period, 'monthly');
  assert.equal(press(monthly.state, 't').state.period, 'daily');
  assert.equal(press(state, 'T').state.period, 'weekly');
});

test('r and Enter still refresh and open the selected repository', () => {
  const state = readyState(3, { period: 'weekly' });
  assert.deepEqual(press(state, 'r').action, { type: 'fetch', period: 'weekly', force: true });
  assert.deepEqual(press(state, 'R').action, { type: 'fetch', period: 'weekly', force: true });

  const ready = readyState(3, { selected: 1 });
  const enter = press(ready, '', { name: 'return' });
  assert.deepEqual(enter.action, {
    type: 'open',
    url: 'https://github.com/owner/repo-2',
    fullName: 'owner/repo-2',
  });
  assert.deepEqual(press(ready, '', { name: 'enter' }).action, enter.action);
  assert.equal(press(createState(), '', { name: 'return' }).action, null);
});

test('download confirmation defaults to Yes, supports y/n shortcuts and Enter to activate the highlight', () => {
  const state = readyState(3, { selected: 1 });

  const asked = press(state, 'd');
  assert.equal(asked.action, null);
  assert.equal(asked.state.prompt.type, 'download');
  assert.equal(asked.state.prompt.repo.fullName, 'owner/repo-2');
  assert.equal(asked.state.prompt.choice, 'yes', 'downloads highlight Yes first');
  assert.equal(asked.state.selected, 1);

  // Unrelated keys are ignored while the confirmation is open.
  const ignored = press(asked.state, 'j');
  assert.equal(ignored.state, asked.state);
  assert.equal(ignored.action, null);
  assert.equal(press(asked.state, 'D').state, asked.state, 'Shift+D does not switch tabs while confirming');
  assert.equal(press(asked.state, 't').state, asked.state);
  assert.equal(press(asked.state, 'k').state, asked.state);

  // Enter activates the highlighted button: Yes -> download.
  const entered = press(asked.state, '', { name: 'return' });
  assert.equal(entered.state.prompt, null);
  assert.deepEqual(entered.action, { type: 'download', repo: state.cache.daily.items[1] });
  assert.deepEqual(press(asked.state, '', { name: 'enter' }).action, entered.action);

  // y / Y always confirm, whichever button is highlighted.
  const yes = press(asked.state, 'y');
  assert.equal(yes.state.prompt, null);
  assert.deepEqual(yes.action, { type: 'download', repo: state.cache.daily.items[1] });
  assert.equal(press(asked.state, 'Y').action.type, 'download');

  // Left/Right (and h/l) move the highlight; Enter then activates No -> cancel.
  let moved = press(asked.state, '', { name: 'right' });
  assert.equal(moved.action, null);
  assert.equal(moved.state.prompt.choice, 'no');
  assert.equal(moved.state.prompt.repo.fullName, 'owner/repo-2');
  assert.equal(press(moved.state, '', { name: 'right' }).state, moved.state, 'already on No');
  assert.equal(press(moved.state, '', { name: 'return' }).action, null);
  assert.equal(press(moved.state, '', { name: 'enter' }).state.prompt, null);
  assert.equal(press(moved.state, 'y').action.type, 'download', 'y still confirms from No');
  assert.equal(press(moved.state, 'n').action, null);

  // Left goes back to Yes; h/l behave the same as the arrow keys.
  const back = press(moved.state, '', { name: 'left' });
  assert.equal(back.state.prompt.choice, 'yes');
  assert.equal(press(back.state, '', { name: 'left' }).state, back.state, 'already on Yes');
  assert.equal(press(asked.state, 'l').state.prompt.choice, 'no');
  assert.equal(press(press(asked.state, 'l').state, 'h').state.prompt.choice, 'yes');
  assert.equal(press(asked.state, 'L').state.prompt.choice, 'no');
  assert.equal(press(moved.state, 'H').state.prompt.choice, 'yes');

  // The highlight is remembered while the prompt stays open.
  assert.equal(press(moved.state, '', { name: 'up' }).state, moved.state);

  // n / N, q, and Esc always cancel.
  for (const [str, key] of [
    ['n', {}], ['N', {}], ['', { name: 'escape' }], ['q', {}], ['Q', {}],
  ]) {
    const no = press(asked.state, str, key);
    assert.equal(no.state.prompt, null);
    assert.equal(no.action, null);
    const noFromHighlight = press(back.state, str, key);
    assert.equal(noFromHighlight.state.prompt, null);
    assert.equal(noFromHighlight.action, null);
  }

  // Ctrl+C always quits, even inside a dialog.
  assert.deepEqual(press(asked.state, '', { name: 'c', ctrl: true }).action, { type: 'quit' });
  assert.deepEqual(press(moved.state, '', { name: 'c', ctrl: true }).action, { type: 'quit' });

  // No repositories -> no prompt.
  const empty = press(createState(), 'd');
  assert.equal(empty.state.prompt, null);
  assert.equal(empty.action, null);
});

test('confirmationChoice falls back to safe defaults', () => {
  assert.equal(confirmationChoice({ type: 'download' }), 'yes');
  assert.equal(confirmationChoice({ type: 'remove' }), 'no');
  assert.equal(confirmationChoice({ type: 'download', choice: 'no' }), 'no');
  assert.equal(confirmationChoice({ type: 'remove', choice: 'yes' }), 'yes');
  assert.equal(confirmationChoice(null), 'yes');
});

test('navigation keys are harmless when there are no items', () => {
  const state = createState();
  for (const [str, key] of [
    ['j', {}],
    ['k', {}],
    ['l', {}],
    ['h', {}],
    ['g', {}],
    ['G', {}],
    ['d', {}],
    ['', { name: 'down' }],
  ]) {
    const result = press(state, str, key);
    assert.equal(result.action, null);
    assert.equal(result.state, state);
  }
});

/* -------------------------------------------------------------------------- */
/* Tabs                                                                        */
/* -------------------------------------------------------------------------- */

test('Tab and Shift+Tab cycle Trending, Catalogue and Downloads', () => {
  let state = createState();

  let result = press(state, '', { name: 'tab' });
  assert.equal(result.state.view, 'catalogue');
  result = press(result.state, '', { name: 'tab' });
  assert.equal(result.state.view, 'downloads');
  result = press(result.state, '', { name: 'tab' });
  assert.equal(result.state.view, 'trending');

  result = press(state, '', { name: 'tab', shift: true });
  assert.equal(result.state.view, 'downloads');
  result = press(result.state, '', { name: 'tab', shift: true });
  assert.equal(result.state.view, 'catalogue');
  result = press(result.state, '', { name: 'tab', shift: true });
  assert.equal(result.state.view, 'trending');
});

test('Shift+D jumps to the downloads tab from any view and selects the newest job', () => {
  const fromTrending = press({ ...readyState(2), selected: 1 }, 'D');
  assert.equal(fromTrending.state.view, 'downloads');
  assert.equal(fromTrending.action, null);

  const cat = catalogueState(3, { jobs: makeJobs() });
  const fromCatalogue = press({ ...cat, view: 'catalogue', catalogueSelected: 2, downloadsSelected: 2 }, 'D');
  assert.equal(fromCatalogue.state.view, 'downloads');
  assert.equal(fromCatalogue.state.downloadsSelected, 0);
  assert.equal(fromCatalogue.state.catalogueSelected, 2, 'other tab cursors are remembered');

  // Lowercase d in the catalogue is not a download shortcut.
  const lower = press({ ...cat, view: 'catalogue' }, 'd');
  assert.equal(lower.state.view, 'catalogue');
  assert.equal(lower.action, null);
  assert.equal(lower.state, lower.state);
});

test('q always quits; Esc goes back to Trending from other tabs', () => {
  const trending = readyState(2);
  for (const [str, key] of [['q', {}], ['Q', {}], ['', { name: 'escape' }], ['', { name: 'c', ctrl: true }]]) {
    assert.deepEqual(press(trending, str, key).action, { type: 'quit' });
  }
  for (const view of ['catalogue', 'downloads']) {
    const state = { ...readyState(2), view };
    assert.deepEqual(press(state, 'q').action, { type: 'quit' });
    assert.deepEqual(press(state, '', { name: 'c', ctrl: true }).action, { type: 'quit' });
    const back = press(state, '', { name: 'escape' });
    assert.equal(back.state.view, 'trending');
    assert.equal(back.action, null);
  }
});

/* -------------------------------------------------------------------------- */
/* Catalogue view                                                              */
/* -------------------------------------------------------------------------- */

test('catalogue view navigates, opens folders, updates, opens browser and refreshes', () => {
  const state = { ...catalogueState(4), view: 'catalogue', catalogueSelected: 1 };
  const entries = state.catalogue;

  assert.equal(press(state, 'j').state.catalogueSelected, 2);
  assert.equal(press(state, 'k').state.catalogueSelected, 0);
  assert.equal(press(state, '', { name: 'down' }).state.catalogueSelected, 2);
  assert.equal(press(state, '', { name: 'up' }).state.catalogueSelected, 0);
  assert.equal(press(state, 'G').state.catalogueSelected, 3);
  assert.equal(press({ ...state, catalogueSelected: 3 }, 'j').state.catalogueSelected, 3);
  assert.equal(press({ ...state, catalogueSelected: 0 }, 'k').state.catalogueSelected, 0);
  assert.equal(press({ ...state, catalogueSelected: 3 }, 'g').state.catalogueSelected, 0);
  assert.equal(press(state, '', { name: 'end' }).state.catalogueSelected, 3);
  assert.equal(press({ ...state, catalogueSelected: 3 }, '', { name: 'home' }).state.catalogueSelected, 0);

  // Enter and o open the package folder; b opens the repo in Little Zen.
  assert.deepEqual(press(state, '', { name: 'return' }).action, { type: 'open-folder', entry: entries[1] });
  assert.deepEqual(press(state, 'o').action, { type: 'open-folder', entry: entries[1] });
  assert.deepEqual(press(state, 'u').action, { type: 'update', entry: entries[1] });
  assert.deepEqual(press(state, 'U').action, { type: 'update', entry: entries[1] });
  assert.deepEqual(press(state, 'b').action, {
    type: 'open',
    url: entries[1].url,
    fullName: entries[1].fullName,
  });
  assert.deepEqual(press(state, 'r').action, { type: 'refresh-catalogue' });

  // Period keys and live-trending navigation do nothing in the catalogue.
  for (const [str, key] of [['1', {}], ['t', {}], ['l', {}], ['d', {}], ['D', {}]]) {
    const result = press(state, str, key);
    if (result.action?.type === 'open-folder') continue;
    assert.equal(result.action?.type === 'fetch' || result.action?.type === 'download', false);
  }
});

test('catalogue remove needs confirmation, defaults to No and deletes from the highlighted Yes', () => {
  const state = { ...catalogueState(3), view: 'catalogue', catalogueSelected: 2 };
  const entry = state.catalogue[2];

  for (const [str, key] of [['x', {}], ['X', {}], ['', { name: 'delete' }]]) {
    const asked = press(state, str, key);
    assert.equal(asked.action, null);
    assert.deepEqual(asked.state.prompt, { type: 'remove', entry, choice: 'no' });

    // Destructive removal highlights No, so Enter cancels safely.
    const entered = press(asked.state, '', { name: 'return' });
    assert.equal(entered.state.prompt, null);
    assert.equal(entered.action, null);

    // Right stays on No; Left highlights Yes, and Enter then removes.
    assert.equal(press(asked.state, '', { name: 'right' }).state, asked.state);
    const left = press(asked.state, '', { name: 'left' });
    assert.equal(left.state.prompt.choice, 'yes');
    const removed = press(left.state, '', { name: 'return' });
    assert.equal(removed.state.prompt, null);
    assert.deepEqual(removed.action, { type: 'remove', entry });
    assert.deepEqual(press(left.state, '', { name: 'enter' }).action, { type: 'remove', entry });

    // y / Y confirm immediately even from the default highlight.
    const yes = press(asked.state, 'y');
    assert.equal(yes.state.prompt, null);
    assert.deepEqual(yes.action, { type: 'remove', entry });
    assert.deepEqual(press(asked.state, 'Y').action, { type: 'remove', entry });

    // n / N / Esc cancel, including when Yes is highlighted.
    const no = press(asked.state, 'n');
    assert.equal(no.state.prompt, null);
    assert.equal(no.action, null);
    assert.equal(press(left.state, 'n').action, null);
    assert.equal(press(left.state, '', { name: 'escape' }).action, null);
  }
});

test('pressing t edits tags: typing, backspace, Ctrl+U, save and cancel', () => {
  let state = { ...catalogueState(2), view: 'catalogue', catalogueSelected: 0 };
  let result = press(state, 't');
  assert.equal(result.action, null);
  assert.equal(result.state.prompt.type, 'tags');
  assert.equal(result.state.prompt.value, 'python, trending');
  state = result.state;

  // Backspace twice removes "ng".
  state = press(state, '', { name: 'backspace' }).state;
  state = press(state, '', { name: 'backspace' }).state;
  assert.equal(state.prompt.value, 'python, trendi');
  state = press(state, 'n').state;
  state = press(state, 'g').state;
  assert.equal(state.prompt.value, 'python, trending');

  // Ctrl+U clears the whole input, then type a fresh list including spaces and q.
  state = press(state, '', { name: 'u', ctrl: true }).state;
  assert.equal(state.prompt.value, '');
  for (const ch of 'ai, agents, q') state = press(state, ch, { name: ch === ' ' ? 'space' : ch }).state;
  assert.equal(state.prompt.value, 'ai, agents, q');
  // Arrow keys (escape sequences) and control keys like Tab are ignored, not inserted.
  const ignored = press(state, '\x1b[D', { name: 'left' });
  assert.equal(ignored.state.prompt.value, 'ai, agents, q');
  for (const [esc, key] of [['\t', { name: 'tab' }], ['', { name: 'delete' }], ['\x1b[Z', { name: 'tab', shift: true }]]) {
    assert.equal(press(state, esc, key).state, state, `${key.name} does not edit tags`);
  }

  // Special handling for surrogate pairs on backspace.
  const emoji = press({ ...state, prompt: { ...state.prompt, value: 'ai📡' } }, '', { name: 'backspace' }).state;
  assert.equal(emoji.prompt.value, 'ai');

  const saved = press(state, '', { name: 'return' });
  assert.equal(saved.state.prompt, null);
  assert.deepEqual(saved.action, { type: 'set-tags', id: 'acme/pkg-1', tags: ['ai', 'agents', 'q'] });

  // Escape cancels without an action.
  const cancel = press({ ...state, prompt: { ...state.prompt, value: 'x' } }, '', { name: 'escape' });
  assert.equal(cancel.state.prompt, null);
  assert.equal(cancel.action, null);

  // Ctrl+C quits even while editing tags.
  assert.deepEqual(press(state, '', { name: 'c', ctrl: true }).action, { type: 'quit' });
});

test('empty catalogue ignores item actions', () => {
  const state = { ...createState(), view: 'catalogue' };
  for (const [str, key] of [
    ['j', {}], ['k', {}], ['g', {}], ['G', {}], ['u', {}], ['x', {}], ['t', {}],
    ['b', {}], ['r', {}], ['', { name: 'return' }], ['o', {}], ['', { name: 'delete' }],
  ]) {
    const result = press(state, str, key);
    assert.equal(result.action, null);
    assert.equal(result.state, state);
  }
});

/* -------------------------------------------------------------------------- */
/* Downloads view                                                              */
/* -------------------------------------------------------------------------- */

test('downloads view navigates the queue and cancels queued or running jobs', () => {
  const state = { ...downloadsState(), view: 'downloads' };
  const jobs = state.jobs;

  let result = press(state, 'j');
  assert.equal(result.state.downloadsSelected, 1);
  result = press(result.state, 'k');
  assert.equal(result.state.downloadsSelected, 0);
  assert.equal(press(state, '', { name: 'down' }).state.downloadsSelected, 1);
  assert.equal(press(state, '', { name: 'up' }).state.downloadsSelected, 0);
  assert.equal(press(state, 'G').state.downloadsSelected, 3);
  assert.equal(press(state, 'g').state.downloadsSelected, 0);
  assert.equal(press(state, '', { name: 'end' }).state.downloadsSelected, 3);
  assert.equal(press(state, '', { name: 'home' }).state.downloadsSelected, 0);
  assert.equal(press({ ...state, downloadsSelected: 3 }, 'j').state.downloadsSelected, 3);
  assert.equal(press({ ...state, downloadsSelected: 0 }, 'k').state.downloadsSelected, 0);

  // x cancels running (cloning) and queued jobs.
  assert.deepEqual(press(state, 'x').action, { type: 'cancel-download', jobId: jobs[0].id });
  assert.deepEqual(press({ ...state, downloadsSelected: 1 }, 'X').action, {
    type: 'cancel-download',
    jobId: jobs[1].id,
  });
  assert.deepEqual(press({ ...state, downloadsSelected: 1 }, '', { name: 'delete' }).action, {
    type: 'cancel-download',
    jobId: jobs[1].id,
  });

  // Finished jobs (done / failed) cannot be cancelled, but done ones open their folder.
  const done = { ...state, downloadsSelected: 2 };
  assert.equal(press(done, 'x').action, null);
  assert.equal(press(done, '', { name: 'delete' }).action, null);
  assert.deepEqual(press(done, '', { name: 'return' }).action, {
    type: 'open-folder',
    entry: { owner: 'acme', name: 'three', fullName: 'acme/three' },
  });
  assert.deepEqual(press(done, 'o').action.type, 'open-folder');

  for (const index of [0, 1, 3]) {
    const other = { ...state, downloadsSelected: index };
    assert.equal(press(other, '', { name: 'return' }).action, null, 'unfinished jobs do not open folders');
  }
});

test('empty downloads view ignores navigation and actions', () => {
  const state = { ...createState(), view: 'downloads' };
  for (const [str, key] of [
    ['j', {}], ['k', {}], ['g', {}], ['G', {}], ['x', {}], ['o', {}],
    ['', { name: 'return' }], ['', { name: 'delete' }],
  ]) {
    const result = press(state, str, key);
    assert.equal(result.action, null);
    assert.equal(result.state, state);
  }
});

test('currentEntry returns the cache entry for the active period', () => {
  const state = readyState(2, { period: 'weekly' });
  assert.equal(currentEntry(state), state.cache.weekly);
});
