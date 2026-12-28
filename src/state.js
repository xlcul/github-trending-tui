/**
 * Pure application state and keyboard reducer.
 * Keeping this free of I/O makes navigation, tabs, dialogs and caching easy to
 * unit test. Side effects are returned as action objects for app.js to run.
 */

import { PERIODS } from './trending.js';
import { parseTags } from './tags.js';

export const PAGE_SIZE = 10;
export const CACHE_TTL_MS = 5 * 60 * 1000;
export const STATUS_TTL_MS = 3500;
export const VIEWS = ['trending', 'catalogue', 'downloads'];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function createState({
  period = 'daily',
  browser = 'zen',
  libraryDir = '',
  catalogue = [],
  jobs = [],
} = {}) {
  const startPeriod = PERIODS.includes(period) ? period : 'daily';
  return {
    view: 'trending',
    period: startPeriod,
    selected: 0,
    catalogueSelected: 0,
    downloadsSelected: 0,
    browser: browser === 'default' ? 'default' : 'zen',
    status: null, // { text, tone: 'info'|'success'|'error' }
    prompt: null, // { type: 'download'|'remove'|'tags', ... }
    libraryDir: typeof libraryDir === 'string' ? libraryDir : '',
    cache: Object.fromEntries(
      PERIODS.map((id) => [
        id,
        { items: [], fetchedAt: null, loading: false, error: null },
      ]),
    ),
    catalogue: Array.isArray(catalogue) ? catalogue.slice() : [],
    jobs: Array.isArray(jobs) ? jobs.slice() : [],
  };
}

export function currentEntry(state) {
  return state.cache[state.period];
}

export function isCacheFresh(entry, now = Date.now(), ttlMs = CACHE_TTL_MS) {
  return (
    entry?.fetchedAt != null &&
    entry.items?.length > 0 &&
    now - entry.fetchedAt < ttlMs
  );
}

function withCache(state, period, entry) {
  return { ...state, cache: { ...state.cache, [period]: entry } };
}

export function fetchStarted(state, period) {
  const entry = state.cache[period];
  if (!entry || entry.loading) return state;
  return withCache(state, period, { ...entry, loading: true, error: null });
}

export function fetchSucceeded(state, period, { items, fetchedAt }) {
  const entry = state.cache[period];
  if (!entry) return state;
  const next = withCache(state, period, {
    ...entry,
    items,
    fetchedAt,
    loading: false,
    error: null,
  });
  if (state.period === period && next.selected >= items.length) {
    return { ...next, selected: Math.max(0, items.length - 1) };
  }
  return next;
}

export function fetchFailed(state, period, message) {
  const entry = state.cache[period];
  if (!entry) return state;
  return withCache(state, period, {
    ...entry,
    loading: false,
    error: message || 'Unknown error',
  });
}

export function setStatus(state, text, tone = 'info') {
  return { ...state, status: { text, tone } };
}

export function clearStatus(state) {
  return state.status ? { ...state, status: null } : state;
}

/** Replace the catalogue snapshot, clamping the catalogue cursor. */
export function setCatalogue(state, entries) {
  const catalogue = Array.isArray(entries) ? entries.slice() : [];
  return {
    ...state,
    catalogue,
    catalogueSelected: clamp(state.catalogueSelected ?? 0, 0, Math.max(0, catalogue.length - 1)),
  };
}

/** Replace the download-jobs snapshot, clamping the downloads cursor. */
export function setJobs(state, jobs) {
  const list = Array.isArray(jobs) ? jobs.slice() : [];
  return {
    ...state,
    jobs: list,
    downloadsSelected: clamp(state.downloadsSelected ?? 0, 0, Math.max(0, list.length - 1)),
  };
}

export function setPrompt(state, prompt) {
  return { ...state, prompt: prompt ?? null };
}

export function clearPrompt(state) {
  return state.prompt ? { ...state, prompt: null } : state;
}

/* -------------------------------------------------------------------------- */
/* Keyboard reducer                                                            */
/* -------------------------------------------------------------------------- */

function switchView(state, view) {
  if (!VIEWS.includes(view) || view === state.view) return { state, action: null };
  const next = { ...state, view };
  if (view === 'downloads') next.downloadsSelected = 0;
  return { state: next, action: null };
}

function nextView(view, delta) {
  const index = VIEWS.indexOf(view);
  return VIEWS[(index + delta + VIEWS.length) % VIEWS.length];
}

/** Which button is highlighted in a download/remove confirmation. */
export function confirmationChoice(prompt) {
  if (prompt?.choice === 'yes' || prompt?.choice === 'no') return prompt.choice;
  // Safe defaults: downloads default to Yes, destructive removals to No.
  return prompt?.type === 'remove' ? 'no' : 'yes';
}

function confirmationAction(prompt) {
  return prompt.type === 'download'
    ? { type: 'download', repo: prompt.repo }
    : { type: 'remove', entry: prompt.entry };
}

function handlePromptKey(state, str, key) {
  const prompt = state.prompt;
  const name = String(key.name || '');
  const noop = { state, action: null };
  if (key.ctrl && name === 'c') return { state, action: { type: 'quit' } };

  if (prompt.type === 'download' || prompt.type === 'remove') {
    const confirm = () => ({
      state: { ...state, prompt: null },
      action: confirmationAction(prompt),
    });
    const cancel = () => ({ state: { ...state, prompt: null }, action: null });

    // Direct answers always work, no matter which button is highlighted.
    if (str === 'y' || str === 'Y') return confirm();
    if (str === 'n' || str === 'N' || str === 'q' || str === 'Q' || name === 'escape') {
      return cancel();
    }

    // Left/Right (and h/l) move the highlight between Yes (left) and No (right).
    const left = name === 'left' || str === 'h' || str === 'H';
    const right = name === 'right' || str === 'l' || str === 'L';
    if (left || right) {
      const next = left ? 'yes' : 'no';
      if (next === confirmationChoice(prompt)) return noop;
      return { state: { ...state, prompt: { ...prompt, choice: next } }, action: null };
    }

    // Enter activates the highlighted button.
    if (name === 'return' || name === 'enter') {
      return confirmationChoice(prompt) === 'yes' ? confirm() : cancel();
    }
    return noop;
  }

  if (prompt.type === 'tags') {
    if (name === 'escape') return { state: { ...state, prompt: null }, action: null };
    if (name === 'return' || name === 'enter') {
      return {
        state: { ...state, prompt: null },
        action: { type: 'set-tags', id: prompt.entry.id, tags: parseTags(prompt.value) },
      };
    }
    const current = prompt.value ?? '';
    let value;
    if (name === 'backspace') {
      value = [...current].slice(0, -1).join('');
    } else if (key.ctrl && name === 'u') {
      value = '';
    } else if (
      typeof str === 'string' &&
      str.length > 0 &&
      !key.ctrl &&
      !key.meta &&
      !/[\x00-\x1f\x7f]/.test(str)
    ) {
      // Control characters (Tab, arrow escape sequences, Delete, …) are not
      // text; only printable input is appended to the tag list.
      value = [...(current + str)].slice(0, 120).join('');
    } else {
      return noop;
    }
    return { state: { ...state, prompt: { ...prompt, value } }, action: null };
  }

  return { state: { ...state, prompt: null }, action: null };
}

function handleTrendingKey(state, str, key) {
  const name = String(key.name || '');
  const entry = state.cache[state.period];
  const count = entry.items.length;
  const hasItems = count > 0;
  const noop = { state, action: null };

  // Time period selector: 1/2/3 pick directly, t cycles forward.
  let nextPeriod = null;
  if (str === '1') nextPeriod = 'daily';
  else if (str === '2') nextPeriod = 'weekly';
  else if (str === '3') nextPeriod = 'monthly';
  else if (str === 't' || str === 'T') {
    const index = PERIODS.indexOf(state.period);
    nextPeriod = PERIODS[(index + 1) % PERIODS.length];
  }

  if (nextPeriod) {
    if (nextPeriod === state.period) return noop;
    const next = { ...state, period: nextPeriod, selected: 0, status: null };
    return { state: next, action: { type: 'fetch', period: nextPeriod, force: false } };
  }

  if (str === 'r' || str === 'R') {
    return {
      state,
      action: { type: 'fetch', period: state.period, force: true },
    };
  }

  // Lowercase d asks to download the selected repository. Shift+D (handled
  // globally) jumps to the downloads tab.
  if (str === 'd') {
    if (!hasItems) return noop;
    const repo = entry.items[clamp(state.selected, 0, count - 1)];
    return {
      state: { ...state, prompt: { type: 'download', repo, choice: 'yes' } },
      action: null,
    };
  }

  if (name === 'return' || name === 'enter') {
    if (!hasItems) return noop;
    const repo = entry.items[clamp(state.selected, 0, count - 1)];
    return {
      state,
      action: { type: 'open', url: repo.url, fullName: repo.fullName },
    };
  }

  if (!hasItems) return noop;

  const selected = clamp(state.selected, 0, count - 1);
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.min(pages - 1, Math.floor(selected / PAGE_SIZE));
  const offset = selected - page * PAGE_SIZE;

  const moveTo = (index) => {
    const target = clamp(index, 0, count - 1);
    return target === state.selected ? noop : { state: { ...state, selected: target }, action: null };
  };

  if (name === 'down' || str === 'j' || str === 'J') return moveTo(selected + 1);
  if (name === 'up' || str === 'k' || str === 'K') return moveTo(selected - 1);

  if (
    name === 'right' || name === 'pagedown' || str === 'l' || str === 'L' || str === 'n'
  ) {
    const nextPage = Math.min(page + 1, pages - 1);
    return moveTo(nextPage * PAGE_SIZE + offset);
  }

  if (
    name === 'left' || name === 'pageup' || str === 'h' || str === 'H' || str === 'p'
  ) {
    const prevPage = Math.max(page - 1, 0);
    return moveTo(prevPage * PAGE_SIZE + offset);
  }

  if (name === 'home' || str === 'g') return moveTo(0);
  if (name === 'end' || str === 'G') return moveTo(count - 1);

  return noop;
}

function handleCatalogueKey(state, str, key) {
  const name = String(key.name || '');
  const entries = state.catalogue;
  const count = entries.length;
  const hasItems = count > 0;
  const noop = { state, action: null };
  if (!hasItems) return noop;

  const selected = clamp(state.catalogueSelected ?? 0, 0, count - 1);
  const entry = entries[selected];

  const moveTo = (index) => {
    const target = clamp(index, 0, count - 1);
    return target === selected ? noop : { state: { ...state, catalogueSelected: target }, action: null };
  };

  if (name === 'down' || str === 'j' || str === 'J') return moveTo(selected + 1);
  if (name === 'up' || str === 'k' || str === 'K') return moveTo(selected - 1);
  if (name === 'home' || str === 'g') return moveTo(0);
  if (name === 'end' || str === 'G') return moveTo(count - 1);

  if (name === 'return' || name === 'enter' || str === 'o' || str === 'O') {
    return { state, action: { type: 'open-folder', entry } };
  }
  if (str === 'u' || str === 'U') {
    return { state, action: { type: 'update', entry } };
  }
  if (str === 'x' || str === 'X' || name === 'delete') {
    return {
      state: { ...state, prompt: { type: 'remove', entry, choice: 'no' } },
      action: null,
    };
  }
  if (str === 't' || str === 'T') {
    return {
      state: {
        ...state,
        prompt: { type: 'tags', entry, value: (entry.tags ?? []).join(', ') },
      },
      action: null,
    };
  }
  if (str === 'b' || str === 'B') {
    return { state, action: { type: 'open', url: entry.url, fullName: entry.fullName } };
  }
  if (str === 'r' || str === 'R') {
    return { state, action: { type: 'refresh-catalogue' } };
  }

  return noop;
}

function handleDownloadsKey(state, str, key) {
  const name = String(key.name || '');
  const jobs = state.jobs;
  const count = jobs.length;
  const noop = { state, action: null };
  if (count === 0) return noop;

  const selected = clamp(state.downloadsSelected ?? 0, 0, count - 1);
  const job = jobs[selected];

  const moveTo = (index) => {
    const target = clamp(index, 0, count - 1);
    return target === selected ? noop : { state: { ...state, downloadsSelected: target }, action: null };
  };

  if (name === 'down' || str === 'j' || str === 'J') return moveTo(selected + 1);
  if (name === 'up' || str === 'k' || str === 'K') return moveTo(selected - 1);
  if (name === 'home' || str === 'g') return moveTo(0);
  if (name === 'end' || str === 'G') return moveTo(count - 1);

  if (name === 'return' || name === 'enter' || str === 'o' || str === 'O') {
    if (job.status !== 'done') return noop;
    return {
      state,
      action: {
        type: 'open-folder',
        entry: { owner: job.owner, name: job.name, fullName: job.fullName },
      },
    };
  }
  if (str === 'x' || str === 'X' || name === 'delete') {
    if (job.status === 'queued' || job.status === 'cloning' || job.status === 'updating') {
      return { state, action: { type: 'cancel-download', jobId: job.id } };
    }
  }

  return noop;
}

/**
 * Reduce a keypress to the next state plus an optional side effect.
 *
 * @param {object} state
 * @param {string} str   the printable character (or escape sequence) from keypress
 * @param {object} key   the parsed key object from readline keypress events
 * @returns {{ state: object, action: null | object }}
 */
export function handleKey(state, str, key = {}) {
  const name = String(key.name || '');
  if (key.ctrl && name === 'c') return { state, action: { type: 'quit' } };

  if (state.prompt) return handlePromptKey(state, str, key);

  // Shift+D opens the downloads tab from anywhere.
  if (str === 'D') return switchView(state, 'downloads');
  // Tab / Shift+Tab cycle the top-level tabs.
  if (name === 'tab') return switchView(state, nextView(state.view, key.shift ? -1 : 1));

  if (str === 'q' || str === 'Q') return { state, action: { type: 'quit' } };
  if (name === 'escape') {
    if (state.view !== 'trending') return switchView(state, 'trending');
    return { state, action: { type: 'quit' } };
  }

  if (state.view === 'catalogue') return handleCatalogueKey(state, str, key);
  if (state.view === 'downloads') return handleDownloadsKey(state, str, key);
  return handleTrendingKey(state, str, key);
}
