import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PAGE_SIZE,
  CACHE_TTL_MS,
  CATALOGUE_SORTS,
  DEFAULT_CATALOGUE_SORT,
  catalogueSortLabel,
  filterCatalogue,
  sortCatalogue,
  visibleCatalogue,
  createTopicState,
  topicSearchRequested,
  topicFetchStarted,
  topicFetchSucceeded,
  topicFetchFailed,
  appendMoreTopicSucceeded,
  appendMoreTopicFailed,
  closeTopic,
  currentTrendingSource,
  appendMoreStarted,
  appendMoreSucceeded,
  appendMoreFailed,
  appendMoreCancelled,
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
import { TOPIC_PAGE_SIZE, TRENDING_LANGUAGES } from '../src/trending.js';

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
    assert.deepEqual(entry, {
      items: [],
      fetchedAt: null,
      loading: false,
      error: null,
      loadingMore: false,
      moreError: null,
      exhausted: false,
      languagesFetched: [],
    });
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
  const exhausted = readyState(5, { selected: 4 });
  exhausted.cache.daily.exhausted = true;
  assert.equal(press(exhausted, 'j').state.selected, 4);
  assert.equal(press(state, 'x').action, null);
});

test('pressing down or j on the last loaded trending item automatically fetches more', () => {
  const state = readyState(5, { selected: 4 });
  const down = press(state, '', { name: 'down' });
  assert.equal(down.action?.type, 'fetch-more');
  assert.equal(down.action?.period, 'daily');
  assert.equal(down.state.selected, 5);
  assert.equal(down.state.cache.daily.loadingMore, true);

  // Repeated down while already loading is ignored.
  assert.equal(press(down.state, 'j').action, null);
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

  // Three full pages: going forward twice lands on page 3, same offset.
  let full = press(readyState(30, { selected: 3 }), 'l');
  full = press(full.state, 'l');
  assert.equal(full.state.selected, 23);
  assert.equal(press(full.state, 'h').state.selected, 13);
  assert.equal(press(press(full.state, 'h').state, 'h').state.selected, 3);

  // The last loaded page of 23 items is page 3 (index 20 only), so a jump to
  // offset 3 clamps to index 22 (page 3, offset 2). Moving past it is not
  // possible yet: it asks for a lazy batch and remembers the target row
  // (page 4, offset 2 => index 32).
  const page3 = press(press(state, 'l').state, 'l');
  assert.equal(page3.state.selected, 22, 'clamped to the last item of the last page');
  result = press(page3.state, 'l');
  assert.equal(result.state.selected, 32);
  assert.deepEqual(result.action, {
    type: 'fetch-more',
    period: 'daily',
    languages: ['python', 'typescript', 'javascript'],
  });
  assert.equal(result.state.cache.daily.loadingMore, true);
  assert.equal(result.state.cache.daily.items.length, 23, 'items arrive asynchronously');

  // While the batch is in flight another forward press does nothing, k steps
  // back to the last loaded item and h goes back a page at the same offset.
  const again = press(result.state, 'l');
  assert.equal(again.action, null);
  assert.equal(again.state, result.state);
  assert.equal(press(result.state, 'k').state.selected, 22);
  const back = press(result.state, 'h');
  assert.equal(back.state.selected, 22, 'clamped to the last loaded item');
  assert.equal(back.action, null);

  assert.equal(press(state, '', { name: 'right' }).state.selected, 13);
  assert.equal(press(readyState(30, { selected: 15 }), '', { name: 'pagedown' }).state.selected, 25);
  assert.equal(press(readyState(30, { selected: 15 }), '', { name: 'pageup' }).state.selected, 5);
  assert.equal(press(state, 'n').state.selected, 13);
  assert.equal(press(readyState(23, { selected: 13 }), 'p').state.selected, 3);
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

test('Ctrl+D and Shift+D open the download-from-URL prompt from any view', () => {
  for (const [str, key] of [
    ['D', {}],
    ['d', { name: 'd', shift: true }],
    ['', { name: 'd', ctrl: true }],
  ]) {
    for (const view of ['trending', 'catalogue', 'downloads']) {
      const base = { ...readyState(2), view };
      const opened = press(base, str, key);
      assert.equal(opened.action, null);
      assert.equal(opened.state.view, view, 'the modal does not switch tabs');
      assert.deepEqual(opened.state.prompt, {
        type: 'add',
        value: '',
        error: null,
        mode: 'download',
      });
    }
  }

  // Selecting the auto-pasted clipboard text replaces it on the first edit.
  const prefilled = {
    ...readyState(2),
    prompt: {
      type: 'add',
      value: 'https://github.com/acme/widget',
      error: null,
      mode: 'download',
      selected: true,
    },
  };
  assert.equal(press(prefilled, '', { name: 'backspace' }).state.prompt.value, '');
  assert.equal(press(prefilled, 'm').state.prompt.value, 'm');
  assert.equal(press(prefilled, 'm').state.prompt.selected, false);
  assert.equal(
    press({ ...prefilled, prompt: { ...prefilled.prompt, value: 'microsoft/vscode' } }, '', { name: 'return' }).action.repo.fullName,
    'microsoft/vscode',
  );

  // Full URLs and owner/repo both flow through add-repo; invalid text keeps
  // the prompt open with an error; Esc cancels.
  const fullUrl = press(
    { ...prefilled, prompt: { ...prefilled.prompt, value: 'https://github.com/acme/widget.git' } },
    '',
    { name: 'return' },
  );
  assert.equal(fullUrl.state.prompt, null);
  assert.deepEqual(fullUrl.action, {
    type: 'add-repo',
    repo: {
      owner: 'acme',
      name: 'widget',
      fullName: 'acme/widget',
      url: 'https://github.com/acme/widget',
    },
  });
  const invalid = press({ ...prefilled, prompt: { ...prefilled.prompt, value: 'not a repo' } }, '', { name: 'return' });
  assert.equal(invalid.action, null);
  assert.match(invalid.state.prompt.error, /Use owner\/repo/);
  assert.equal(press(prefilled, '', { name: 'escape' }).state.prompt, null);

  // Lowercase d in the catalogue is not a download shortcut for a package
  // that is already on disk: it only reminds the user to update it.
  const cat = catalogueState(3, { jobs: makeJobs() });
  const catView = { ...cat, view: 'catalogue' };
  const lower = press(catView, 'd');
  assert.equal(lower.state.view, 'catalogue');
  assert.equal(lower.state, catView);
  assert.match(lower.action.text, /is already downloaded .* press u to update it\.$/);
  assert.equal(lower.action.tone, 'info');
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
  assert.equal(press(state, 'U').action?.type, 'update-all');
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

/* -------------------------------------------------------------------------- */
/* Catalogue filtering and sorting                                             */
/* -------------------------------------------------------------------------- */

function repoEntry(overrides) {
  const [owner, name] = overrides.id.split('/');
  return {
    id: overrides.id,
    owner,
    name,
    fullName: overrides.id,
    url: `https://github.com/${overrides.id}`,
    description: '',
    language: null,
    stars: null,
    tags: [],
    available: true,
    downloadedAt: null,
    updatedAt: null,
    ...overrides,
  };
}

function catalogueFixtures() {
  return [
    repoEntry({
      id: 'acme/zeta',
      description: 'Machine learning toolkit',
      language: 'Python',
      stars: 50,
      downloadedAt: 300,
      updatedAt: null,
      tags: ['ai', 'ml'],
    }),
    repoEntry({
      id: 'beta/alpha',
      description: 'Command line helper',
      language: 'TypeScript',
      stars: 500,
      downloadedAt: 200,
      updatedAt: 500,
      tags: ['web', 'cli'],
      available: false,
    }),
    repoEntry({
      id: 'acme/beta',
      description: 'Tiny HTTP server',
      language: 'Go',
      stars: 500,
      downloadedAt: 100,
      updatedAt: 500,
      tags: ['server', 'cli'],
    }),
    repoEntry({
      id: 'delta/gamma',
      description: 'No language project',
      language: null,
      stars: null,
      downloadedAt: null,
      updatedAt: null,
      tags: ['docs'],
    }),
  ];
}

const ids = (entries) => entries.map((entry) => entry.id);

test('filterCatalogue matches name, owner, language, #tag and description', () => {
  const entries = catalogueFixtures();

  // Empty queries return a fresh copy of the whole list.
  const all = filterCatalogue(entries, '');
  assert.deepEqual(ids(all), ids(entries));
  assert.notEqual(all, entries);
  assert.deepEqual(ids(filterCatalogue(entries, '   ')), ids(entries));
  assert.deepEqual(ids(filterCatalogue(entries, null)), ids(entries));
  assert.deepEqual(filterCatalogue(null, 'ai'), []);

  assert.deepEqual(ids(filterCatalogue(entries, 'ZETA')), ['acme/zeta']);
  assert.deepEqual(ids(filterCatalogue(entries, 'beta')), ['beta/alpha', 'acme/beta']);
  assert.deepEqual(ids(filterCatalogue(entries, 'typescript')), ['beta/alpha']);
  assert.deepEqual(ids(filterCatalogue(entries, 'command')), ['beta/alpha']);
  assert.deepEqual(ids(filterCatalogue(entries, '#ai')), ['acme/zeta']);
  assert.deepEqual(ids(filterCatalogue(entries, '#CLI')), ['beta/alpha', 'acme/beta']);
  assert.deepEqual(ids(filterCatalogue(entries, '#c')), ['beta/alpha', 'acme/beta']);
  assert.deepEqual(filterCatalogue(entries, '#missing'), []);
  assert.deepEqual(ids(filterCatalogue(entries, '#')), ids(entries));

  // Multiple terms are ANDed, including a tag plus a text term.
  assert.deepEqual(ids(filterCatalogue(entries, 'acme python')), ['acme/zeta']);
  assert.deepEqual(ids(filterCatalogue(entries, 'cli server')), ['acme/beta']);
  assert.deepEqual(filterCatalogue(entries, 'acme web'), []);

  // Entries with missing optional fields never throw.
  assert.deepEqual(ids(filterCatalogue([{ id: 'x/y', fullName: 'x/y' }], 'x')), ['x/y']);
  assert.equal(entries.length, 4);
});

test('sortCatalogue supports every mode without mutating the input', () => {
  const entries = catalogueFixtures();
  const original = ids(entries);

  assert.equal(DEFAULT_CATALOGUE_SORT, 'downloaded');
  assert.deepEqual(
    CATALOGUE_SORTS.map((sort) => [sort.id, sort.label]),
    [
      ['downloaded', 'Recent'],
      ['updated', 'Updated'],
      ['name', 'Name'],
      ['stars', 'Stars'],
      ['language', 'Language'],
    ],
  );
  assert.equal(catalogueSortLabel('downloaded'), 'Recent');
  assert.equal(catalogueSortLabel('stars'), 'Stars');
  assert.equal(catalogueSortLabel('bogus'), 'Recent');

  // Recent: downloadedAt descending, nulls last.
  assert.deepEqual(ids(sortCatalogue(entries)), ['acme/zeta', 'beta/alpha', 'acme/beta', 'delta/gamma']);
  assert.deepEqual(ids(sortCatalogue(entries, 'downloaded')), ids(sortCatalogue(entries)));

  // Updated: updatedAt desc, ties broken by downloadedAt desc, nulls last.
  assert.deepEqual(ids(sortCatalogue(entries, 'updated')), ['beta/alpha', 'acme/beta', 'acme/zeta', 'delta/gamma']);

  // Name: case-insensitive alphabetical by fullName.
  assert.deepEqual(ids(sortCatalogue(entries, 'name')), ['acme/beta', 'acme/zeta', 'beta/alpha', 'delta/gamma']);

  // Stars: descending with a fullName tie-break, missing stars last.
  assert.deepEqual(ids(sortCatalogue(entries, 'stars')), ['acme/beta', 'beta/alpha', 'acme/zeta', 'delta/gamma']);

  // Language: alphabetical, missing language last, ties by fullName.
  assert.deepEqual(ids(sortCatalogue(entries, 'language')), ['acme/beta', 'acme/zeta', 'beta/alpha', 'delta/gamma']);

  // Unknown sort ids fall back to the default.
  assert.deepEqual(ids(sortCatalogue(entries, 'bogus')), ids(sortCatalogue(entries, 'downloaded')));
  assert.deepEqual(sortCatalogue(null, 'name'), []);
  assert.deepEqual(original, ['acme/zeta', 'beta/alpha', 'acme/beta', 'delta/gamma'], 'input was not mutated');
});

test('visibleCatalogue applies the state query and sort together', () => {
  const catalogue = catalogueFixtures();
  const base = setCatalogue(createState(), catalogue);

  assert.deepEqual(ids(visibleCatalogue(base)), ['acme/zeta', 'beta/alpha', 'acme/beta', 'delta/gamma']);
  assert.deepEqual(
    ids(visibleCatalogue({ ...base, catalogueQuery: '#cli', catalogueSort: 'name' })),
    ['acme/beta', 'beta/alpha'],
  );
  assert.deepEqual(
    ids(visibleCatalogue({ ...base, catalogueQuery: 'acme', catalogueSort: 'stars' })),
    ['acme/beta', 'acme/zeta'],
  );
  assert.deepEqual(visibleCatalogue({ ...base, catalogueQuery: 'nothing-matches' }), []);
  assert.deepEqual(ids(visibleCatalogue({ catalogue: catalogue, catalogueSort: 'stars' })), [
    'acme/beta',
    'beta/alpha',
    'acme/zeta',
    'delta/gamma',
  ]);
});

test('catalogue / filters live, Enter applies and Esc reverts the prompt', () => {
  const catalogue = catalogueFixtures();
  let state = {
    ...setCatalogue(createState(), catalogue),
    view: 'catalogue',
    catalogueSelected: 2,
  };

  let result = press(state, '/');
  assert.equal(result.action, null);
  assert.deepEqual(result.state.prompt, { type: 'filter', value: '', original: '' });
  state = result.state;

  // Typing filters the visible list immediately and resets the cursor.
  for (const ch of '#cli') state = press(state, ch).state;
  assert.equal(state.prompt.value, '#cli');
  assert.equal(state.catalogueQuery, '#cli');
  assert.equal(state.catalogueSelected, 0);
  assert.deepEqual(ids(visibleCatalogue(state)), ['beta/alpha', 'acme/beta']);

  // Control keys and escape sequences are ignored, not inserted.
  const ignored = press(state, '\x1b[C', { name: 'right' });
  assert.equal(ignored.state.prompt.value, '#cli');
  assert.equal(press(state, '\t', { name: 'tab' }).state, state);

  // Backspace updates the live query as well.
  state = press(state, '', { name: 'backspace' }).state;
  assert.equal(state.prompt.value, '#cl');
  assert.equal(state.catalogueQuery, '#cl');

  // Ctrl+U clears the input and shows everything again.
  state = press(state, '', { name: 'u', ctrl: true }).state;
  assert.equal(state.prompt.value, '');
  assert.equal(state.catalogueQuery, '');
  assert.equal(state.catalogueSelected, 0);

  // Enter trims the query and closes the prompt.
  state = press(state, 'x').state;
  state = press(state, 'y').state;
  assert.equal(state.catalogueQuery, 'xy');
  let applied = press(state, '', { name: 'return' });
  assert.equal(applied.action, null);
  assert.equal(applied.state.prompt, null);
  assert.equal(applied.state.catalogueQuery, 'xy');
  assert.deepEqual(visibleCatalogue(applied.state), []);

  // Reopening / prefills the active query. Esc reverts edits made in the prompt.
  let reopened = press({ ...applied.state, catalogueQuery: '#cli', catalogueSelected: 1 }, '/');
  assert.deepEqual(reopened.state.prompt, { type: 'filter', value: '#cli', original: '#cli' });
  reopened = press(reopened.state, 'x');
  assert.equal(reopened.state.catalogueQuery, '#clix');
  const reverted = press(reopened.state, '', { name: 'escape' });
  assert.equal(reverted.action, null);
  assert.equal(reverted.state.prompt, null);
  assert.equal(reverted.state.catalogueQuery, '#cli');
  assert.equal(reverted.state.catalogueSelected, 0);

  // A query with only spaces is applied as an empty filter.
  let spaced = press({ ...reopened.state, prompt: { type: 'filter', value: '   ', original: '' } }, '', { name: 'return' });
  assert.equal(spaced.state.catalogueQuery, '');
  assert.equal(spaced.state.prompt, null);
});

test('global Esc clears an active catalogue filter before leaving the tab', () => {
  const state = {
    ...setCatalogue(createState(), catalogueFixtures()),
    view: 'catalogue',
    catalogueQuery: '#cli',
    catalogueSelected: 1,
  };
  const cleared = press(state, '', { name: 'escape' });
  assert.equal(cleared.action, null);
  assert.equal(cleared.state.view, 'catalogue');
  assert.equal(cleared.state.catalogueQuery, '');
  assert.equal(cleared.state.catalogueSelected, 0);
  assert.equal(cleared.state.helpOpen, false);

  // With no filter left, Esc goes back to Trending.
  const back = press(cleared.state, '', { name: 'escape' });
  assert.equal(back.action, null);
  assert.equal(back.state.view, 'trending');
  // From Trending Esc quits.
  assert.deepEqual(press(back.state, '', { name: 'escape' }).action, { type: 'quit' });
});

test('catalogue s cycles sort modes and keeps the same package selected', () => {
  let state = {
    ...setCatalogue(createState(), catalogueFixtures()),
    view: 'catalogue',
    catalogueSelected: 2, // acme/beta in Recent order
  };
  assert.equal(visibleCatalogue(state)[2].id, 'acme/beta');

  const seen = [];
  for (const expectedSort of ['updated', 'name', 'stars', 'language', 'downloaded']) {
    const result = press(state, 's');
    assert.equal(result.action, null);
    state = result.state;
    assert.equal(state.catalogueSort, expectedSort);
    const selected = visibleCatalogue(state)[state.catalogueSelected];
    assert.equal(selected.id, 'acme/beta', `selection follows the package under ${expectedSort}`);
    seen.push(state.catalogueSort);
  }
  assert.deepEqual(seen, ['updated', 'name', 'stars', 'language', 'downloaded']);

  // Shift+S cycles too and works even when the catalogue is empty.
  assert.equal(press(state, 'S').state.catalogueSort, 'updated');
  const empty = press({ ...createState(), view: 'catalogue' }, 's');
  assert.equal(empty.action, null);
  assert.equal(empty.state.catalogueSort, 'updated');
  assert.equal(empty.state.catalogueSelected, 0);
});

test('catalogue a adds a repository from owner/repo or a GitHub URL', () => {
  const state = { ...catalogueState(1), view: 'catalogue', catalogueSelected: 0 };

  let result = press(state, 'a');
  assert.equal(result.action, null);
  assert.deepEqual(result.state.prompt, { type: 'add', value: '', error: null });
  let prompt = result.state;

  // Invalid input keeps the prompt open with an error.
  for (const ch of 'not a repo') prompt = press(prompt, ch).state;
  assert.equal(prompt.prompt.value, 'not a repo');
  const rejected = press(prompt, '', { name: 'return' });
  assert.equal(rejected.action, null);
  assert.equal(rejected.state.prompt.value, 'not a repo');
  assert.match(rejected.state.prompt.error, /Use owner\/repo/);

  // Typing again clears the error.
  prompt = press(rejected.state, '!');
  assert.equal(prompt.state.prompt.error, null);
  assert.equal(prompt.state.prompt.value, 'not a repo!');

  // A valid owner/repo closes the prompt and emits add-repo.
  prompt = { ...prompt.state, prompt: { ...prompt.state.prompt, value: '  microsoft/vscode  ' } };
  const added = press(prompt, '', { name: 'return' });
  assert.equal(added.state.prompt, null);
  assert.deepEqual(added.action, {
    type: 'add-repo',
    repo: {
      owner: 'microsoft',
      name: 'vscode',
      fullName: 'microsoft/vscode',
      url: 'https://github.com/microsoft/vscode',
    },
  });

  // A full GitHub URL (with .git) is accepted too.
  const urlPrompt = { ...state, prompt: { type: 'add', value: 'https://github.com/acme/widget.git', error: null } };
  assert.deepEqual(press(urlPrompt, '', { name: 'enter' }).action, {
    type: 'add-repo',
    repo: {
      owner: 'acme',
      name: 'widget',
      fullName: 'acme/widget',
      url: 'https://github.com/acme/widget',
    },
  });

  // Empty input is rejected as well, and Esc cancels without an action.
  const empty = press({ ...state, prompt: { type: 'add', value: '   ', error: null } }, '', { name: 'return' });
  assert.equal(empty.action, null);
  assert.match(empty.state.prompt.error, /Enter owner\/repo/);
  const cancelled = press(prompt, '', { name: 'escape' });
  assert.equal(cancelled.action, null);
  assert.equal(cancelled.state.prompt, null);

  // Backspace, Ctrl+U and the 300-character cap all apply to the add prompt.
  let editing = { ...state, prompt: { type: 'add', value: 'abc', error: null } };
  editing = press(editing, '', { name: 'backspace' }).state;
  assert.equal(editing.prompt.value, 'ab');
  editing = press(editing, '', { name: 'u', ctrl: true }).state;
  assert.equal(editing.prompt.value, '');
  const long = press({ ...state, prompt: { type: 'add', value: 'a'.repeat(300), error: null } }, 'b').state;
  assert.equal(long.prompt.value.length, 300);

  // '?' is ordinary text inside a prompt, not the help shortcut.
  const question = press({ ...state, prompt: { type: 'add', value: '', error: null } }, '?');
  assert.equal(question.state.helpOpen, false);
  assert.equal(question.state.prompt.value, '?');
});

test('catalogue d/R re-download a missing package and point at u for present ones', () => {
  const catalogue = catalogueFixtures();
  const state = { ...setCatalogue(createState(), catalogue), view: 'catalogue', catalogueSelected: 1 };
  const missing = visibleCatalogue(state)[1];
  assert.equal(missing.id, 'beta/alpha');
  assert.equal(missing.available, false);

  for (const key of ['d', 'R']) {
    const asked = press(state, key);
    assert.equal(asked.action, null);
    assert.deepEqual(asked.state.prompt, { type: 'download', repo: missing, choice: 'yes' });
    const confirmed = press(asked.state, 'y');
    assert.equal(confirmed.state.prompt, null);
    assert.deepEqual(confirmed.action, { type: 'download', repo: missing });
    // Enter activates the default Yes button as well.
    assert.deepEqual(press(asked.state, '', { name: 'return' }).action, { type: 'download', repo: missing });
  }

  // An entry that is still on disk is not downloaded again: notice + u hint.
  const present = { ...state, catalogueSelected: 0 };
  for (const key of ['d', 'R']) {
    const result = press(present, key);
    assert.equal(result.action.type, 'notice');
    assert.equal(result.action.tone, 'info');
    assert.equal(result.action.text, 'acme/zeta is already downloaded — press u to update it.');
    assert.equal(result.state, present);
  }

  // Shift+R does not fall through to another view action.
  assert.equal(press(state, 'r').action.type, 'refresh-catalogue');
});

/* -------------------------------------------------------------------------- */
/* Help overlay                                                                */
/* -------------------------------------------------------------------------- */

test('? opens the modal help overlay and ?/q/Esc close it', () => {
  for (const view of ['trending', 'catalogue', 'downloads']) {
    const base = { ...readyState(3), view };
    const opened = press(base, '?');
    assert.equal(opened.action, null);
    assert.equal(opened.state.helpOpen, true);
    assert.equal(opened.state.helpScroll, 0);
    assert.equal(opened.state.view, view, 'opening help keeps the view');

    // Help is modal: unrelated keys do not reach the view or close the overlay.
    for (const [str, key] of [['x', {}], ['D', {}], ['', { name: 'tab' }], ['r', {}], ['n', {}]]) {
      const modal = press(opened.state, str, key);
      assert.equal(modal.action, null, `${str || key.name} is swallowed by help`);
      assert.equal(modal.state, opened.state);
    }

    // ?, q and Esc each close it and reset the scroll.
    const scrolled = press(opened.state, 'j').state;
    assert.equal(scrolled.helpScroll, 1);
    for (const [str, key, label] of [['?', {}, '?'], ['q', {}, 'q'], ['Q', {}, 'Q'], ['', { name: 'escape' }, 'Esc']]) {
      const closed = press(scrolled, str, key);
      assert.equal(closed.action, null, `${label} does not quit`);
      assert.equal(closed.state.helpOpen, false);
      assert.equal(closed.state.helpScroll, 0);
      assert.equal(closed.state.view, view);
      assert.equal(closed.state.selected, base.selected);
    }
  }
});

test('help scrolls with j/k, arrows, PgUp/PgDn, g/G, Home/End and space', () => {
  const open = press(readyState(2), '?').state;

  assert.equal(press(open, 'j').state.helpScroll, 1);
  assert.equal(press(press(open, 'j').state, 'J').state.helpScroll, 2);
  assert.equal(press(open, '', { name: 'down' }).state.helpScroll, 1);
  assert.equal(press(open, 'k').state.helpScroll, 0, 'k clamps at the top');
  assert.equal(press(press(open, 'j').state, '', { name: 'up' }).state.helpScroll, 0);

  assert.equal(press(open, '', { name: 'pagedown' }).state.helpScroll, 10);
  assert.equal(press(open, '', { name: 'right' }).state.helpScroll, 10);
  assert.equal(press(open, 'l').state.helpScroll, 10);
  assert.equal(press(open, ' ').state.helpScroll, 10);
  const ten = press(open, '', { name: 'pagedown' }).state;
  assert.equal(press(ten, '', { name: 'pageup' }).state.helpScroll, 0);
  assert.equal(press(ten, '', { name: 'left' }).state.helpScroll, 0);
  assert.equal(press(ten, 'h').state.helpScroll, 0);
  assert.equal(press(press(ten, '', { name: 'pagedown' }).state, 'H').state.helpScroll, 10);
  assert.equal(press(ten, 'k').state.helpScroll, 9);

  assert.equal(press(ten, 'G').state.helpScroll, 100000);
  assert.equal(press(ten, '', { name: 'end' }).state.helpScroll, 100000);
  assert.equal(press(ten, 'g').state.helpScroll, 0);
  assert.equal(press(ten, '', { name: 'home' }).state.helpScroll, 0);

  // Ctrl+C still quits from help.
  assert.deepEqual(press(open, '', { name: 'c', ctrl: true }).action, { type: 'quit' });
});

test('help is opened before prompts, and prompts receive keys while help is closed', () => {
  const promptState = {
    ...catalogueState(2),
    view: 'catalogue',
    prompt: { type: 'add', value: '', error: null },
  };
  const typed = press(promptState, '?');
  assert.equal(typed.state.helpOpen, false);
  assert.equal(typed.state.prompt.value, '?');

  // When both flags are set, help wins.
  const both = { ...promptState, helpOpen: true };
  const result = press(both, 'x');
  assert.equal(result.state.prompt.value, '', 'help does not edit the underlying prompt');
  assert.equal(result.action, null);
  const closed = press(both, '', { name: 'escape' });
  assert.equal(closed.state.helpOpen, false);
  assert.notEqual(closed.state.prompt, null, 'closing help leaves the prompt intact');
});

/* -------------------------------------------------------------------------- */
/* Topic search (Trending "s") and lazy paging                                 */
/* -------------------------------------------------------------------------- */

function topicItems(count, offset = 0) {
  return makeItems(count, offset).map((item) => ({
    ...item,
    periodStars: null,
    forks: null,
    periodWord: 'stars',
    topic: 'ai',
  }));
}

function topicReadyState({
  slug = 'ai',
  query = '#AI',
  count = 5,
  selected = 0,
  exhausted,
  pagesFetched = 1,
} = {}) {
  let state = readyState(3);
  state = topicSearchRequested(state, { slug, query });
  state = topicFetchStarted(state, { slug, query });
  state = topicFetchSucceeded(state, {
    slug,
    items: topicItems(count),
    fetchedAt: 2_000_000,
    pagesFetched,
    ...(exhausted === undefined ? {} : { exhausted }),
  });
  return { ...state, selected };
}

test('/ or S opens the topic prompt, validates the tag and requests a topic fetch', () => {
  let result = press(readyState(3), '/');
  assert.equal(result.action, null);
  assert.deepEqual(result.state.prompt, { type: 'topic', value: '', error: null });
  let state = result.state;

  // Enter on an empty or symbol-only tag keeps the prompt open with an error.
  const empty = press(state, '', { name: 'return' });
  assert.equal(empty.action, null);
  assert.match(empty.state.prompt.error, /Type a topic tag/);
  assert.equal(empty.state.topic.active, false);

  state = { ...empty.state, prompt: { ...empty.state.prompt, value: '!!!' } };
  const invalid = press(state, '', { name: 'return' });
  assert.equal(invalid.action, null);
  assert.match(invalid.state.prompt.error, /Type a topic tag/);
  assert.equal(invalid.state.topic.active, false);

  // Typing clears the error; Esc cancels.
  const edited = press(empty.state, 'a');
  assert.equal(edited.state.prompt.error, null);
  assert.equal(edited.state.prompt.value, 'a');
  const cancelled = press(edited.state, '', { name: 'escape' });
  assert.equal(cancelled.action, null);
  assert.equal(cancelled.state.prompt, null);

  // A typed tag is normalised to a slug but the raw query is kept for the prompt.
  let typed = { ...readyState(3), prompt: { type: 'topic', value: '', error: null } };
  for (const ch of '#AI Agents') typed = press(typed, ch).state;
  assert.equal(typed.prompt.value, '#AI Agents');
  const submitted = press(typed, '', { name: 'return' });
  assert.equal(submitted.state.prompt, null);
  assert.deepEqual(submitted.action, {
    type: 'fetch-topic',
    slug: 'ai-agents',
    query: '#AI Agents',
    sort: 'rising',
    force: false,
  });
  assert.equal(submitted.state.topic.active, true);
  assert.equal(submitted.state.topic.slug, 'ai-agents');
  assert.equal(submitted.state.topic.query, '#AI Agents');
  assert.equal(submitted.state.topic.sort, 'rising');
  assert.equal(submitted.state.topic.loading, false);
  assert.deepEqual(submitted.state.topic.items, []);
  assert.equal(submitted.state.selected, 0);

  // Ctrl+U clears the prompt and the 50-character cap applies.
  let editing = { ...readyState(3), prompt: { type: 'topic', value: 'abc', error: null } };
  editing = press(editing, '', { name: 'backspace' }).state;
  assert.equal(editing.prompt.value, 'ab');
  editing = press(editing, '', { name: 'u', ctrl: true }).state;
  assert.equal(editing.prompt.value, '');
  const long = press({ ...readyState(3), prompt: { type: 'topic', value: 'a'.repeat(50), error: null } }, 'b');
  assert.equal(long.state.prompt.value.length, 50);
});

test('topic fetch lifecycle helpers update only the matching topic', () => {
  const fresh = createTopicState();
  assert.deepEqual(fresh, {
    active: false,
    slug: '',
    query: '',
    sort: 'rising',
    items: [],
    fetchedAt: null,
    loading: false,
    error: null,
    loadingMore: false,
    moreError: null,
    pagesFetched: 0,
    exhausted: false,
  });

  let state = topicSearchRequested(createState(), { slug: 'ai', query: 'AI' });
  assert.equal(state.topic.active, true);
  assert.equal(state.topic.slug, 'ai');
  assert.equal(state.topic.query, 'AI');

  state = topicFetchStarted(state, { slug: 'ai', query: 'AI' });
  assert.equal(state.topic.loading, true);
  assert.equal(state.topic.error, null);
  assert.equal(state.topic.loadingMore, false);
  assert.equal(state.topic.exhausted, false);
  assert.equal(state.topic.pagesFetched, 0);

  // Results for a different tag are ignored.
  assert.equal(topicFetchSucceeded(state, { slug: 'other', items: topicItems(2) }), state);
  assert.equal(topicFetchFailed(state, { slug: 'other', error: 'nope' }), state);

  state = { ...state, selected: 9 };
  const short = topicFetchSucceeded(state, {
    slug: 'ai',
    items: topicItems(5),
    fetchedAt: 1234,
  });
  assert.equal(short.topic.loading, false);
  assert.equal(short.topic.fetchedAt, 1234);
  assert.equal(short.topic.items.length, 5);
  assert.equal(short.topic.pagesFetched, 1);
  assert.equal(short.topic.exhausted, true, 'a short first page means there are no more pages');
  assert.equal(short.selected, 4, 'selection is clamped to the new list');

  const full = topicFetchSucceeded(state, {
    slug: 'ai',
    items: topicItems(TOPIC_PAGE_SIZE),
    fetchedAt: 1234,
  });
  assert.equal(full.topic.exhausted, false, 'a full page of 20 may have more pages');
  assert.equal(full.selected, 9);

  const explicit = topicFetchSucceeded(state, {
    slug: 'ai',
    items: topicItems(TOPIC_PAGE_SIZE),
    fetchedAt: 1234,
    pagesFetched: 3,
    exhausted: true,
  });
  assert.equal(explicit.topic.pagesFetched, 3);
  assert.equal(explicit.topic.exhausted, true);

  // A refresh for the same tag keeps the old items visible until results land.
  const retained = topicFetchStarted({ ...full, selected: 12 }, { slug: 'ai', query: 'AI' });
  assert.equal(retained.topic.loading, true);
  assert.equal(retained.topic.items.length, TOPIC_PAGE_SIZE);
  assert.equal(retained.selected, 12);

  const failed = topicFetchFailed({ ...full, topic: { ...full.topic, loadingMore: true } }, { slug: 'ai', error: 'boom' });
  assert.equal(failed.topic.loading, false);
  assert.equal(failed.topic.loadingMore, false);
  assert.equal(failed.topic.error, 'boom');
  assert.equal(failed.topic.items.length, TOPIC_PAGE_SIZE, 'stale results stay cached on failure');
  assert.equal(topicFetchFailed(full, { slug: 'ai' }).topic.error, 'Unknown error');
});

test('appendMoreTopic helpers merge, rank, track pages and clamp selection', () => {
  const base = topicReadyState({ count: 20, selected: 23, pagesFetched: 2, exhausted: false });
  assert.equal(base.topic.exhausted, false);

  // Inactive or mismatched topics ignore appended pages.
  const inactive = { ...base, topic: { ...base.topic, active: false } };
  assert.equal(appendMoreTopicSucceeded(inactive, { slug: 'ai', items: topicItems(2) }), inactive);
  assert.equal(appendMoreTopicSucceeded(base, { slug: 'other', items: topicItems(2) }), base);
  assert.equal(appendMoreTopicFailed(base, { slug: 'other', error: 'x' }), base);

  const incoming = [
    { ...topicItems(1, 19)[0], fullName: 'OWNER/REPO-20', rank: 99 }, // duplicate, different case/rank
    ...topicItems(2, 20),
  ];
  const appended = appendMoreTopicSucceeded(base, {
    slug: 'ai',
    items: incoming,
    pagesFetched: 3,
    exhausted: true,
  });
  assert.equal(appended.topic.items.length, 22);
  assert.equal(appended.selected, 21, 'selection clamps to the last appended item');
  assert.deepEqual(appended.topic.items.map((item) => item.rank), Array.from({ length: 22 }, (_, i) => i + 1));
  assert.equal(appended.topic.items[19].fullName, 'owner/repo-20', 'the original entry wins');
  assert.equal(appended.topic.pagesFetched, 3);
  assert.equal(appended.topic.loadingMore, false);
  assert.equal(appended.topic.moreError, null);
  assert.equal(appended.topic.exhausted, true);

  // pagesFetched never moves backwards, and exhausted never resets to false.
  const lower = appendMoreTopicSucceeded(
    { ...base, selected: 5, topic: { ...base.topic, loadingMore: true, moreError: 'old', exhausted: true } },
    { slug: 'ai', items: topicItems(1, 20), pagesFetched: 1, exhausted: false },
  );
  assert.equal(lower.topic.pagesFetched, 2);
  assert.equal(lower.topic.exhausted, true);
  assert.equal(lower.topic.loadingMore, false);
  assert.equal(lower.topic.moreError, null);
  assert.equal(lower.selected, 5);

  // Non-finite pagesFetched leaves the previous count alone.
  const samePages = appendMoreTopicSucceeded(base, { slug: 'ai', items: [], pagesFetched: 'nope' });
  assert.equal(samePages.topic.pagesFetched, 2);
  assert.equal(samePages.topic.items.length, 20);

  const failed = appendMoreTopicFailed(
    { ...base, topic: { ...base.topic, loadingMore: true } },
    { slug: 'ai', error: 'timeout' },
  );
  assert.equal(failed.selected, 19, 'pending selection falls back to the last loaded item');
  assert.equal(failed.topic.loadingMore, false);
  assert.equal(failed.topic.moreError, 'timeout');
  assert.equal(failed.topic.items.length, 20);
  assert.equal(
    appendMoreTopicFailed({ ...base, topic: { ...base.topic, loadingMore: true } }, { slug: 'ai' }).topic.moreError,
    'Could not load more repositories.',
  );
});

test('closeTopic and currentTrendingSource switch between the topic and period lists', () => {
  const idle = readyState(3);
  assert.equal(closeTopic(idle), idle, 'closing an inactive topic is a no-op');
  assert.equal(currentTrendingSource(idle).isTopic, false);
  assert.equal(currentTrendingSource(idle).items.length, 3);

  const active = topicReadyState({ count: 4, selected: 2 });
  const source = currentTrendingSource(active);
  assert.equal(source.isTopic, true);
  assert.equal(source.slug, 'ai');
  assert.equal(source.items.length, 4);

  const closed = closeTopic(active);
  assert.equal(closed.topic.active, false);
  assert.equal(closed.topic.slug, 'ai', 'the last search is remembered for the next s prompt');
  assert.equal(closed.topic.items.length, 4);
  assert.equal(closed.selected, 2, 'closing does not move the cursor');
  assert.equal(currentTrendingSource(closed).isTopic, false);
  assert.equal(currentTrendingSource(closed).items.length, 3);

  // The fallback source has the same shape as a cache entry.
  const emptySource = currentTrendingSource({ period: 'daily', cache: {} });
  assert.equal(emptySource.isTopic, false);
  assert.deepEqual(emptySource.items, []);
  assert.equal(emptySource.loadingMore, false);
  assert.deepEqual(emptySource.languagesFetched, []);
});

test('topic mode drives navigation, download, refresh, prompt prefill and periods', () => {
  const base = topicReadyState({ count: 15, selected: 2 });
  const items = base.topic.items;

  // Navigation uses the topic items.
  assert.equal(press(base, 'j').state.selected, 3);
  assert.equal(press(base, 'k').state.selected, 1);
  assert.equal(press(base, 'l').state.selected, 12);
  assert.equal(press(base, '', { name: 'left' }).state.selected, 2);
  assert.equal(press(base, 'G').state.selected, 14);
  assert.equal(press(base, 'g').state.selected, 0);

  // Enter opens the topic repository and d asks to download it.
  assert.deepEqual(press(base, '', { name: 'return' }).action, {
    type: 'open',
    url: items[2].url,
    fullName: items[2].fullName,
  });
  const download = press(base, 'd');
  assert.equal(download.action, null);
  assert.equal(download.state.prompt.type, 'download');
  assert.equal(download.state.prompt.repo, items[2]);

  // r refreshes the same topic and s prefills the active query.
  assert.deepEqual(press(base, 'r').action, {
    type: 'fetch-topic',
    slug: 'ai',
    query: '#AI',
    sort: 'rising',
    force: true,
  });
  const starred = press(base, 's');
  assert.equal(starred.action?.type, 'toggle-star');
  assert.equal(starred.action?.repo, items[2]);

  const prompt = press(base, '/');
  assert.equal(prompt.action, null);
  assert.deepEqual(prompt.state.prompt, { type: 'topic', value: '#AI', error: null });

  // 1/2/3 and t switch between Rising, Active, and All-Time topic sorts while staying in Topic mode.
  const active = press(base, '2');
  assert.equal(active.state.topic.active, true);
  assert.equal(active.state.topic.sort, 'active');
  assert.equal(active.state.selected, 0);
  assert.deepEqual(active.action, {
    type: 'fetch-topic',
    slug: 'ai',
    query: '#AI',
    sort: 'active',
    force: true,
  });

  const cycled = press(base, 't');
  assert.equal(cycled.state.topic.active, true);
  assert.equal(cycled.state.topic.sort, 'active');
  const allTime = press(cycled.state, 't');
  assert.equal(allTime.state.topic.sort, 'stars');
  assert.deepEqual(allTime.action, {
    type: 'fetch-topic',
    slug: 'ai',
    query: '#AI',
    sort: 'stars',
    force: true,
  });
  const wrapped = press(allTime.state, 't');
  assert.equal(wrapped.state.topic.sort, 'rising');

  // Esc leaves the topic without quitting; a second Esc from Trending quits.
  const left = press(base, '', { name: 'escape' });
  assert.equal(left.action, null);
  assert.equal(left.state.topic.active, false);
  assert.deepEqual(press(left.state, '', { name: 'escape' }).action, { type: 'quit' });

  // 1 jumps back to rising sort and ? still opens help while a topic is active.
  assert.equal(press(allTime.state, '1').state.topic.sort, 'rising');
  assert.equal(press(base, '?').state.helpOpen, true);
});

test('paging past the last loaded trending page requests the next languages', () => {
  const state = readyState(10, { selected: 0 });
  let result = press(state, 'l');
  assert.equal(result.state.selected, 10);
  assert.deepEqual(result.action, {
    type: 'fetch-more',
    period: 'daily',
    languages: ['python', 'typescript', 'javascript'],
  });
  assert.equal(result.state.cache.daily.loadingMore, true);
  assert.equal(result.state.cache.daily.moreError, null);
  assert.equal(result.state.cache.daily.items.length, 10, 'the target row waits for data');

  // Pending navigation: down is ignored, up lands on the last loaded item.
  assert.equal(press(result.state, 'j').state, result.state);
  const up = press(result.state, 'k');
  assert.equal(up.action, null);
  assert.equal(up.state.selected, 9);
  const pendingLeft = press(result.state, 'h');
  assert.equal(pendingLeft.action, null);
  assert.equal(pendingLeft.state.selected, 0, 'back to page 1, same offset');

  // The first batch arrives: 10 new entries and three languages recorded.
  let loaded = appendMoreSucceeded(result.state, 'daily', {
    items: makeItems(10, 10),
    languages: ['Python', 'typescript', 'javascript', 'python'],
    exhausted: false,
  });
  assert.equal(loaded.cache.daily.items.length, 20);
  assert.equal(loaded.selected, 10, 'the pending row is now valid');
  assert.equal(loaded.cache.daily.loadingMore, false);
  assert.deepEqual(loaded.cache.daily.languagesFetched, ['python', 'typescript', 'javascript']);
  assert.equal(loaded.cache.daily.exhausted, false);

  // Next batch skips the languages already fetched.
  result = press(loaded, 'l');
  assert.equal(result.state.selected, 20);
  assert.deepEqual(result.action.languages, ['go', 'rust', 'java']);
  loaded = appendMoreSucceeded(result.state, 'daily', {
    items: makeItems(5, 20),
    languages: result.action.languages,
    exhausted: false,
  });
  assert.equal(loaded.cache.daily.items.length, 25);
  assert.deepEqual(loaded.cache.daily.languagesFetched, [
    'python',
    'typescript',
    'javascript',
    'go',
    'rust',
    'java',
  ]);
  assert.equal(loaded.selected, 20, 'landed on page 3, offset 0');

  result = press(loaded, 'l');
  assert.deepEqual(result.action.languages, ['c++', 'c#', 'php']);
});

test('lazy trending paging respects loading, exhausted and fully-fetched guards', () => {
  const base = readyState(10, { selected: 0 });

  // Already loadingMore: no duplicate action.
  const pending = press(base, 'l').state;
  const again = press(pending, 'l');
  assert.equal(again.action, null);
  assert.equal(again.state, pending);

  // Entry is loading a fresh list: no lazy fetch.
  const loadingBase = fetchStarted(base, 'daily');
  const loading = press(loadingBase, 'l');
  assert.equal(loading.action, null);
  assert.equal(loading.state, loadingBase);

  // Exhausted: moving forward on the last page does nothing.
  const exhaustedBase = readyState(10, { selected: 0 });
  const exhausted = appendMoreSucceeded(exhaustedBase, 'daily', {
    items: [],
    languages: ['python'],
    exhausted: true,
  });
  const lastPage = press(exhausted, 'l');
  assert.equal(lastPage.action, null);
  assert.equal(lastPage.state.selected, 0, 'never leaves the last loaded page');
  assert.equal(lastPage.state.cache.daily.exhausted, true);

  // Every language already fetched: also a no-op.
  const fetchedAll = {
    ...base,
    cache: { ...base.cache, daily: { ...base.cache.daily, languagesFetched: [...TRENDING_LANGUAGES] } },
  };
  const noneLeft = press(fetchedAll, 'l');
  assert.equal(noneLeft.action, null);
  assert.equal(noneLeft.state, fetchedAll);

  // An exhausted flag survives later non-exhausted batches.
  const kept = appendMoreSucceeded(exhausted, 'daily', {
    items: makeItems(2, 10),
    languages: ['go'],
    exhausted: false,
  });
  assert.equal(kept.cache.daily.exhausted, true);
});

test('appendMore trending helpers merge, track languages and clamp selection', () => {
  const base = readyState(5, { selected: 2 });

  assert.equal(appendMoreStarted(base, 'bogus'), base);
  const started = appendMoreStarted(base, 'daily');
  assert.equal(started.cache.daily.loadingMore, true);
  assert.equal(started.cache.daily.moreError, null);
  assert.equal(appendMoreStarted(started, 'daily'), started, 'already loading more');

  const incoming = [
    ...makeItems(2, 3), // repo-4 and repo-5 (repo-5 already exists too)
    { ...makeItems(1, 4)[0], fullName: 'OWNER/REPO-5', rank: 77 }, // duplicate, different case
    ...makeItems(2, 5), // repo-6 and repo-7
  ];
  const succeeded = appendMoreSucceeded(started, 'daily', {
    items: incoming,
    languages: ['Rust', 'rust', 'GO'],
  });
  assert.deepEqual(
    succeeded.cache.daily.items.map((item) => item.fullName),
    ['owner/repo-1', 'owner/repo-2', 'owner/repo-3', 'owner/repo-4', 'owner/repo-5', 'owner/repo-6', 'owner/repo-7'],
  );
  assert.deepEqual(
    succeeded.cache.daily.items.map((item) => item.rank),
    [1, 2, 3, 4, 5, 6, 7],
  );
  assert.deepEqual(succeeded.cache.daily.languagesFetched, ['rust', 'go']);
  assert.equal(succeeded.cache.daily.loadingMore, false);
  assert.equal(succeeded.cache.daily.moreError, null);
  assert.equal(succeeded.cache.daily.exhausted, false);

  // Languages already fetched are not added twice.
  const more = appendMoreSucceeded(succeeded, 'daily', {
    items: [],
    languages: ['go', 'RUST', 'python'],
  });
  assert.deepEqual(more.cache.daily.languagesFetched, ['rust', 'go', 'python']);

  // Pending selection beyond the merged list is clamped on the active period.
  const clamped = appendMoreSucceeded({ ...started, selected: 99 }, 'daily', {
    items: makeItems(1, 10),
    languages: [],
  });
  assert.equal(clamped.selected, 5, 'clamped to the last item (6 total)');
  assert.equal(clamped.cache.daily.items.length, 6);

  // Another period's selection is untouched.
  const other = appendMoreSucceeded({ ...started, period: 'weekly', selected: 99 }, 'daily', { items: [] });
  assert.equal(other.selected, 99);
  assert.equal(appendMoreSucceeded(base, 'bogus', { items: [] }), base);

  const failed = appendMoreFailed(
    { ...started, selected: 99, cache: { ...started.cache, daily: { ...started.cache.daily, loadingMore: true } } },
    'daily',
    'boom',
  );
  assert.equal(failed.cache.daily.loadingMore, false);
  assert.equal(failed.cache.daily.moreError, 'boom');
  assert.equal(failed.selected, 4, 'pending selection returns to the last loaded item');
  assert.equal(appendMoreFailed(base, 'bogus', 'x'), base);
  const defaultError = appendMoreFailed(base, 'daily');
  assert.equal(defaultError.cache.daily.moreError, 'Could not load more repositories.');
  assert.equal(defaultError.cache.daily.loadingMore, false);

  // Cancelling an aborted lazy batch clears its loading state without an error.
  const cancelled = appendMoreCancelled({ ...started, selected: 5 }, 'daily');
  assert.equal(cancelled.cache.daily.loadingMore, false);
  assert.equal(cancelled.cache.daily.moreError, null);
  assert.equal(cancelled.cache.daily.items.length, 5);
  assert.equal(cancelled.selected, 4, 'a pending selection returns to the last loaded item');
  assert.equal(appendMoreCancelled(cancelled, 'daily'), cancelled, 'already idle');
  assert.equal(appendMoreCancelled(base, 'bogus'), base);
  const otherPeriod = appendMoreCancelled({ ...started, period: 'weekly', selected: 9 }, 'daily');
  assert.equal(otherPeriod.cache.daily.loadingMore, false);
  assert.equal(otherPeriod.selected, 9, 'another period selection is untouched');

  // fetchStarted clears pending more state; fetchSucceeded resets the extras.
  const stale = {
    ...base,
    cache: {
      ...base.cache,
      daily: {
        ...base.cache.daily,
        loadingMore: true,
        moreError: 'old',
        exhausted: true,
        languagesFetched: ['python'],
      },
    },
  };
  const refreshed = fetchStarted(stale, 'daily');
  assert.equal(refreshed.cache.daily.loading, true);
  assert.equal(refreshed.cache.daily.loadingMore, false);
  assert.equal(refreshed.cache.daily.moreError, null);
  const fresh = fetchSucceeded(refreshed, 'daily', { items: makeItems(3), fetchedAt: 5 });
  assert.equal(fresh.cache.daily.loading, false);
  assert.equal(fresh.cache.daily.loadingMore, false);
  assert.equal(fresh.cache.daily.moreError, null);
  assert.equal(fresh.cache.daily.exhausted, false);
  assert.deepEqual(fresh.cache.daily.languagesFetched, []);
  assert.equal(fresh.selected, 2, 'selection clamped to the refreshed list');
});

test('topic paging past the last loaded page requests the next two topic pages', () => {
  const base = topicReadyState({
    count: TOPIC_PAGE_SIZE,
    selected: 13,
    pagesFetched: 1,
    exhausted: false,
  });

  // Page 2 is already loaded; l from it asks for pages 2 and 3.
  let result = press(base, 'l');
  assert.equal(result.state.selected, 23, 'targets page 3, offset 3');
  assert.equal(result.state.topic.loadingMore, true);
  assert.equal(result.state.topic.moreError, null);
  assert.deepEqual(result.action, {
    type: 'fetch-more-topic',
    slug: 'ai',
    query: '#AI',
    sort: 'rising',
    pages: [2, 3],
  });

  // While loading, forward navigation no-ops; up/left fall back to loaded rows.
  assert.equal(press(result.state, 'l').state, result.state);
  assert.equal(press(result.state, 'j').state, result.state);
  assert.equal(press(result.state, 'k').state.selected, 19);
  const back = press(result.state, 'h');
  assert.equal(back.action, null);
  assert.equal(back.state.selected, 13, 'back to page 2, same offset');

  // Append the two pages; the pending target row is now within range.
  const loaded = appendMoreTopicSucceeded(result.state, {
    slug: 'ai',
    items: topicItems(25, 20),
    pagesFetched: 4,
    exhausted: false,
  });
  assert.equal(loaded.topic.items.length, 45);
  assert.equal(loaded.selected, 23);
  assert.equal(loaded.topic.pagesFetched, 4);
  assert.equal(loaded.topic.loadingMore, false);
  assert.equal(loaded.topic.exhausted, false);

  // A newer pagesFetched count drives the next batch (5 and 6).
  const next = press({ ...loaded, selected: 43 }, 'l');
  assert.deepEqual(next.action.pages, [5, 6]);
  assert.equal(next.state.selected, 53);

  // Once exhausted, l on the final page is inert.
  const done = appendMoreTopicSucceeded(next.state, {
    slug: 'ai',
    items: topicItems(3, 45),
    pagesFetched: 6,
    exhausted: true,
  });
  assert.equal(done.topic.exhausted, true);
  const endState = { ...done, selected: done.topic.items.length - 1 };
  const atEnd = press(endState, 'l');
  assert.equal(atEnd.action, null);
  assert.equal(atEnd.state, endState);
});

test('Shift+U in Catalogue Downloaded list queues updates for all available downloaded repos', () => {
  const entries = [
    { id: 'acme/one', owner: 'acme', name: 'one', fullName: 'acme/one', url: 'https://github.com/acme/one', available: true, downloadedAt: 100, starred: false },
    { id: 'acme/two', owner: 'acme', name: 'two', fullName: 'acme/two', url: 'https://github.com/acme/two', available: false, downloadedAt: 200, starred: false },
    { id: 'acme/three', owner: 'acme', name: 'three', fullName: 'acme/three', url: 'https://github.com/acme/three', available: true, downloadedAt: 300, starred: true },
    { id: 'acme/star-only', owner: 'acme', name: 'star-only', fullName: 'acme/star-only', url: 'https://github.com/acme/star-only', available: false, downloadedAt: null, starred: true },
  ];
  const state = { ...createState({ catalogue: entries }), view: 'catalogue', catalogueTab: 'downloaded' };

  const res = press(state, 'U');
  assert.equal(res.action?.type, 'update-all');
  assert.deepEqual(
    res.action.entries.map((e) => e.id),
    ['acme/three', 'acme/one'],
  );

  // On Starred tab, Shift+U points user back to Downloaded (1).
  const onStarred = press({ ...state, catalogueTab: 'starred' }, 'U');
  assert.equal(onStarred.action?.type, 'notice');
  assert.match(onStarred.action.text, /Downloaded/);
});
