/**
 * Pure application state and keyboard reducer.
 * Keeping this free of I/O makes navigation, tabs, dialogs and caching easy to
 * unit test. Side effects are returned as action objects for app.js to run.
 */

import {
  PERIODS,
  TOPIC_PAGE_SIZE,
  TOPIC_SORTS,
  DEFAULT_TOPIC_SORT,
  nextTrendingLanguages,
  normalizeTopicSlug,
} from './trending.js';
import { normalizeTag, parseTags } from './tags.js';
import { parseRepoInput } from './library.js';

export const PAGE_SIZE = 10;
export const CACHE_TTL_MS = 5 * 60 * 1000;
export const STATUS_TTL_MS = 3500;
export const VIEWS = ['trending', 'catalogue', 'downloads'];

export const CATALOGUE_TABS = ['downloaded', 'starred'];
export const DEFAULT_CATALOGUE_TAB = 'downloaded';

export const CATALOGUE_SORTS = [
  { id: 'downloaded', label: 'Recent' },
  { id: 'updated', label: 'Updated' },
  { id: 'name', label: 'Name' },
  { id: 'stars', label: 'Stars' },
  { id: 'language', label: 'Language' },
];
export const DEFAULT_CATALOGUE_SORT = 'downloaded';

export function isStarredOnly(entry) {
  return Boolean(entry?.starred) && entry?.downloadedAt == null && entry?.available !== true;
}

export function isDownloadedEntry(entry) {
  return !isStarredOnly(entry);
}

export function catalogueSortLabel(id) {
  return (
    CATALOGUE_SORTS.find((sort) => sort.id === id)?.label ??
    CATALOGUE_SORTS.find((sort) => sort.id === DEFAULT_CATALOGUE_SORT).label
  );
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Filter catalogue entries by a free-text query. */
export function filterCatalogue(entries, query) {
  const list = Array.isArray(entries) ? entries : [];
  const raw = String(query ?? '').trim().toLowerCase();
  if (!raw) return list.slice();
  const terms = raw.split(/\s+/).filter(Boolean);
  return list.filter((entry) => {
    const tags = Array.isArray(entry.tags) ? entry.tags : [];
    const haystack = [
      entry.fullName,
      entry.owner,
      entry.name,
      entry.language ?? '',
      entry.description ?? '',
      ...tags,
    ]
      .join('\n')
      .toLowerCase();
    return terms.every((term) => {
      if (term.startsWith('#')) {
        const wanted = normalizeTag(term.slice(1));
        if (!wanted) return true;
        return tags.some((tag) => String(tag).toLowerCase().startsWith(wanted));
      }
      return haystack.includes(term);
    });
  });
}

function compareText(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''), 'en', { sensitivity: 'base' });
}

function timestampValue(value) {
  if (value === null || value === undefined || value === '') return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function compareDescNullsLast(a, b) {
  const left = timestampValue(a);
  const right = timestampValue(b);
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return right - left;
}

/** Sort catalogue entries without mutating the input (ties keep their order). */
export function sortCatalogue(entries, sortId = DEFAULT_CATALOGUE_SORT) {
  const list = Array.isArray(entries) ? entries.slice() : [];
  const id = CATALOGUE_SORTS.some((sort) => sort.id === sortId)
    ? sortId
    : DEFAULT_CATALOGUE_SORT;
  if (id === 'downloaded') {
    return list.sort((a, b) =>
      compareDescNullsLast(a.downloadedAt ?? a.starredAt, b.downloadedAt ?? b.starredAt),
    );
  }
  if (id === 'updated') {
    return list.sort((a, b) => {
      const byUpdated = compareDescNullsLast(a.updatedAt, b.updatedAt);
      if (byUpdated !== 0) return byUpdated;
      return compareDescNullsLast(a.downloadedAt ?? a.starredAt, b.downloadedAt ?? b.starredAt);
    });
  }
  if (id === 'name') {
    return list.sort((a, b) => compareText(a.fullName, b.fullName));
  }
  if (id === 'stars') {
    return list.sort((a, b) => {
      const left = Number.isFinite(Number(a.stars)) && a.stars !== null && a.stars !== undefined ? Number(a.stars) : null;
      const right = Number.isFinite(Number(b.stars)) && b.stars !== null && b.stars !== undefined ? Number(b.stars) : null;
      if (left === null && right === null) return compareText(a.fullName, b.fullName);
      if (left === null) return 1;
      if (right === null) return -1;
      if (right !== left) return right - left;
      return compareText(a.fullName, b.fullName);
    });
  }
  // language
  return list.sort((a, b) => {
    const left = a.language ? String(a.language) : null;
    const right = b.language ? String(b.language) : null;
    if (left === null && right === null) return compareText(a.fullName, b.fullName);
    if (left === null) return 1;
    if (right === null) return -1;
    const byLanguage = compareText(left, right);
    if (byLanguage !== 0) return byLanguage;
    return compareText(a.fullName, b.fullName);
  });
}

/** Entries currently visible in the Catalogue: split by Downloaded/Starred tab, filtered, then sorted. */
export function visibleCatalogue(state) {
  const all = Array.isArray(state?.catalogue) ? state.catalogue : [];
  const tab = CATALOGUE_TABS.includes(state?.catalogueTab)
    ? state.catalogueTab
    : DEFAULT_CATALOGUE_TAB;
  const scoped =
    tab === 'starred'
      ? all.filter((entry) => Boolean(entry?.starred))
      : all.filter((entry) => isDownloadedEntry(entry));
  const query = state?.catalogueQuery ?? '';
  const sortId = state?.catalogueSort ?? DEFAULT_CATALOGUE_SORT;
  return sortCatalogue(filterCatalogue(scoped, query), sortId);
}

function withCatalogueQuery(state, query, { reset = false } = {}) {
  const next = { ...state, catalogueQuery: query };
  const visible = visibleCatalogue(next);
  const selected = reset ? 0 : clamp(state.catalogueSelected ?? 0, 0, Math.max(0, visible.length - 1));
  return { ...next, catalogueSelected: selected };
}

/* -------------------------------------------------------------------------- */
/* Topic search (Trending "s")                                                 */
/* -------------------------------------------------------------------------- */

export function createTopicState() {
  return {
    active: false,
    slug: '',
    query: '',
    sort: DEFAULT_TOPIC_SORT,
    items: [],
    fetchedAt: null,
    loading: false,
    error: null,
    loadingMore: false,
    moreError: null,
    pagesFetched: 0,
    exhausted: false,
  };
}

function emptyCacheEntry() {
  return {
    items: [],
    fetchedAt: null,
    loading: false,
    error: null,
    loadingMore: false,
    moreError: null,
    exhausted: false,
    languagesFetched: [],
  };
}

function topicState(state) {
  return state.topic && typeof state.topic === 'object' ? state.topic : createTopicState();
}

function normalizeTopicSort(sort, fallback = DEFAULT_TOPIC_SORT) {
  return TOPIC_SORTS.includes(sort) ? sort : fallback;
}

/**
 * Prepare a topic search when the user submits the prompt, before the fetch
 * starts. Results for a different tag or sort are cleared immediately; the
 * same tag + sort keeps its items until the refreshed ones arrive.
 */
export function topicSearchRequested(state, { slug, query = slug, sort } = {}) {
  const prev = topicState(state);
  const nextSort = normalizeTopicSort(sort, prev.sort || DEFAULT_TOPIC_SORT);
  const same = prev.slug === slug && (prev.sort || DEFAULT_TOPIC_SORT) === nextSort;
  const text = typeof query === 'string' && query.trim() ? query.trim() : slug;
  return {
    ...state,
    selected: same ? clamp(state.selected ?? 0, 0, Math.max(0, prev.items.length - 1)) : 0,
    topic: {
      ...prev,
      active: true,
      slug,
      query: text,
      sort: nextSort,
      items: same ? prev.items : [],
      fetchedAt: same ? prev.fetchedAt : null,
      loading: false,
      error: null,
      loadingMore: false,
      moreError: null,
      pagesFetched: 0,
      exhausted: false,
    },
  };
}

export function topicFetchStarted(state, { slug, query = slug, sort } = {}) {
  const prev = topicState(state);
  const nextSort = normalizeTopicSort(sort, prev.sort || DEFAULT_TOPIC_SORT);
  const same =
    prev.slug === slug &&
    (prev.sort || DEFAULT_TOPIC_SORT) === nextSort &&
    prev.items.length > 0;
  const text = typeof query === 'string' && query.trim() ? query.trim() : prev.query || slug;
  return {
    ...state,
    selected: same ? clamp(state.selected ?? 0, 0, prev.items.length - 1) : 0,
    topic: {
      ...prev,
      active: true,
      slug,
      query: text,
      sort: nextSort,
      items: same ? prev.items : [],
      fetchedAt: same ? prev.fetchedAt : null,
      loading: true,
      error: null,
      loadingMore: false,
      moreError: null,
      pagesFetched: 0,
      exhausted: false,
    },
  };
}

export function topicFetchSucceeded(
  state,
  { slug, sort, items, fetchedAt, pagesFetched = 1, exhausted } = {},
) {
  const prev = topicState(state);
  if (prev.slug !== slug) return state;
  if (sort && (prev.sort || DEFAULT_TOPIC_SORT) !== sort) return state;
  const nextItems = Array.isArray(items) ? items : [];
  const pageCount = Number.isFinite(Number(pagesFetched)) ? Number(pagesFetched) : 1;
  return {
    ...state,
    selected: clamp(state.selected ?? 0, 0, Math.max(0, nextItems.length - 1)),
    topic: {
      ...prev,
      sort: normalizeTopicSort(sort, prev.sort || DEFAULT_TOPIC_SORT),
      items: nextItems,
      fetchedAt: fetchedAt ?? Date.now(),
      loading: false,
      error: null,
      loadingMore: false,
      moreError: null,
      pagesFetched: pageCount,
      exhausted: exhausted ?? nextItems.length < TOPIC_PAGE_SIZE,
    },
  };
}

export function topicFetchFailed(state, { slug, error } = {}) {
  const prev = topicState(state);
  if (prev.slug !== slug) return state;
  return {
    ...state,
    topic: { ...prev, loading: false, loadingMore: false, error: error || 'Unknown error' },
  };
}

function mergeRepoItems(existing, incoming) {
  const merged = Array.isArray(existing) ? existing.slice() : [];
  const seen = new Set(merged.map((item) => String(item?.fullName ?? '').toLowerCase()));
  for (const item of Array.isArray(incoming) ? incoming : []) {
    const key = String(item?.fullName ?? '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged.map((item, index) =>
    item.rank === index + 1 ? item : { ...item, rank: index + 1 },
  );
}

/** Append lazily loaded repositories to the active topic search. */
export function appendMoreTopicSucceeded(
  state,
  { slug, items = [], pagesFetched, exhausted = false } = {},
) {
  const prev = topicState(state);
  if (!prev.active || prev.slug !== slug) return state;
  const merged = mergeRepoItems(prev.items, items);
  const pageNumber = Number(pagesFetched);
  const nextPages = Number.isFinite(pageNumber)
    ? Math.max(prev.pagesFetched ?? 1, Math.floor(pageNumber))
    : (prev.pagesFetched ?? 1);
  return {
    ...state,
    selected: clamp(state.selected ?? 0, 0, Math.max(0, merged.length - 1)),
    topic: {
      ...prev,
      items: merged,
      pagesFetched: nextPages,
      loadingMore: false,
      moreError: null,
      exhausted: Boolean(exhausted) || Boolean(prev.exhausted),
    },
  };
}

export function appendMoreTopicFailed(state, { slug, error } = {}) {
  const prev = topicState(state);
  if (prev.slug !== slug) return state;
  return {
    ...state,
    selected: clamp(state.selected ?? 0, 0, Math.max(0, prev.items.length - 1)),
    topic: {
      ...prev,
      loadingMore: false,
      moreError: error || 'Could not load more repositories.',
    },
  };
}

/** Leave topic search and show the normal period list again. */
export function closeTopic(state) {
  const prev = topicState(state);
  if (!prev.active) return state;
  return { ...state, topic: { ...prev, active: false } };
}

/** The list the Trending view currently shows: topic results or the period cache. */
export function currentTrendingSource(state) {
  const topic = topicState(state);
  if (topic.active) return { ...topic, isTopic: true };
  const entry = state.cache?.[state.period] ?? emptyCacheEntry();
  return { ...entry, isTopic: false };
}

export function createState({
  period = 'daily',
  browser = 'zen',
  libraryDir = '',
  catalogue = [],
  jobs = [],
  catalogueQuery = '',
  catalogueSort = DEFAULT_CATALOGUE_SORT,
  catalogueTab = DEFAULT_CATALOGUE_TAB,
} = {}) {
  const startPeriod = PERIODS.includes(period) ? period : 'daily';
  return {
    view: 'trending',
    period: startPeriod,
    selected: 0,
    catalogueSelected: 0,
    downloadsSelected: 0,
    catalogueQuery: typeof catalogueQuery === 'string' ? catalogueQuery : '',
    catalogueSort: CATALOGUE_SORTS.some((sort) => sort.id === catalogueSort)
      ? catalogueSort
      : DEFAULT_CATALOGUE_SORT,
    catalogueTab: CATALOGUE_TABS.includes(catalogueTab) ? catalogueTab : DEFAULT_CATALOGUE_TAB,
    helpOpen: false,
    helpScroll: 0,
    browser: browser === 'default' ? 'default' : 'zen',
    status: null, // { text, tone: 'info'|'success'|'error' }
    prompt: null, // { type: 'download'|'remove'|'tags'|'filter'|'add'|'topic', ... }
    libraryDir: typeof libraryDir === 'string' ? libraryDir : '',
    cache: Object.fromEntries(PERIODS.map((id) => [id, emptyCacheEntry()])),
    topic: createTopicState(),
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
  return withCache(state, period, {
    ...entry,
    loading: true,
    error: null,
    loadingMore: false,
    moreError: null,
  });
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
    loadingMore: false,
    moreError: null,
    exhausted: false,
    languagesFetched: [],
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

/** Mark the period as lazily loading another batch of repositories. */
export function appendMoreStarted(state, period) {
  const entry = state.cache?.[period];
  if (!entry || entry.loadingMore) return state;
  return withCache(state, period, { ...entry, loadingMore: true, moreError: null });
}

/** Append a lazily loaded batch of repositories to a period cache entry. */
export function appendMoreSucceeded(
  state,
  period,
  { items = [], languages = [], exhausted = false } = {},
) {
  const entry = state.cache?.[period];
  if (!entry) return state;
  const merged = mergeRepoItems(entry.items, items);
  const fetched = Array.isArray(entry.languagesFetched) ? entry.languagesFetched : [];
  const added = [];
  for (const language of Array.isArray(languages) ? languages : []) {
    const key = String(language).toLowerCase();
    if (key && !fetched.includes(key) && !added.includes(key)) added.push(key);
  }
  const next = withCache(state, period, {
    ...entry,
    items: merged,
    languagesFetched: [...fetched, ...added],
    loadingMore: false,
    moreError: null,
    exhausted: Boolean(exhausted) || Boolean(entry.exhausted),
  });
  if (state.period === period && next.selected >= merged.length) {
    return { ...next, selected: Math.max(0, merged.length - 1) };
  }
  return next;
}

export function appendMoreFailed(state, period, message) {
  const entry = state.cache?.[period];
  if (!entry) return state;
  const next = withCache(state, period, {
    ...entry,
    loadingMore: false,
    moreError: message || 'Could not load more repositories.',
  });
  if (state.period === period && next.selected >= (entry.items?.length ?? 0)) {
    return { ...next, selected: Math.max(0, (entry.items?.length ?? 0) - 1) };
  }
  return next;
}

/** Clear a lazy batch that was aborted (for example after a period switch). */
export function appendMoreCancelled(state, period) {
  const entry = state.cache?.[period];
  if (!entry || !entry.loadingMore) return state;
  const next = withCache(state, period, { ...entry, loadingMore: false, moreError: null });
  if (state.period === period && next.selected >= (entry.items?.length ?? 0)) {
    return { ...next, selected: Math.max(0, (entry.items?.length ?? 0) - 1) };
  }
  return next;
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
  const next = { ...state, catalogue };
  const visible = visibleCatalogue(next);
  return {
    ...next,
    catalogueSelected: clamp(state.catalogueSelected ?? 0, 0, Math.max(0, visible.length - 1)),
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

/**
 * Apply a text-editing key to a prompt value. Returns the updated prompt, or
 * null when the key does not edit text. Printable input only: control
 * characters (Tab, arrow escape sequences, Delete, …) are ignored.
 */
function editPromptValue(prompt, str, key, maxLength) {
  const name = String(key.name || '');
  const current = prompt.value ?? '';
  // Text pasted from the clipboard starts fully selected; the first edit
  // replaces it just like a native input selection.
  const selected = Boolean(prompt.selected);
  let value;
  if (name === 'backspace') {
    value = selected ? '' : [...current].slice(0, -1).join('');
  } else if (key.ctrl && name === 'u') {
    value = '';
  } else if (
    typeof str === 'string' &&
    str.length > 0 &&
    !key.ctrl &&
    !key.meta &&
    !/[\x00-\x1f\x7f]/.test(str)
  ) {
    const base = selected ? '' : current;
    value = [...(base + str)].slice(0, maxLength).join('');
  } else {
    return null;
  }
  return { ...prompt, value, selected: false };
}

function handlePromptKey(state, str, key) {
  const prompt = state.prompt;
  const name = String(key.name || '');
  const noop = { state, action: null };
  if (key.ctrl && name === 'c') return { state, action: { type: 'quit' } };
  const isEnter = name === 'return' || name === 'enter';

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
    if (isEnter) {
      return confirmationChoice(prompt) === 'yes' ? confirm() : cancel();
    }
    return noop;
  }

  if (prompt.type === 'tags') {
    if (name === 'escape') return { state: { ...state, prompt: null }, action: null };
    if (isEnter) {
      return {
        state: { ...state, prompt: null },
        action: { type: 'set-tags', id: prompt.entry.id, tags: parseTags(prompt.value) },
      };
    }
    const edited = editPromptValue(prompt, str, key, 120);
    if (!edited) return noop;
    return { state: { ...state, prompt: edited }, action: null };
  }

  if (prompt.type === 'filter') {
    if (name === 'escape') {
      // Revert to the query that was active when the prompt opened.
      const reverted = withCatalogueQuery(state, prompt.original ?? '', { reset: false });
      return { state: { ...reverted, prompt: null }, action: null };
    }
    if (isEnter) {
      const query = String(prompt.value ?? '').trim();
      const applied = withCatalogueQuery(state, query, { reset: false });
      return { state: { ...applied, prompt: null }, action: null };
    }
    const edited = editPromptValue(prompt, str, key, 120);
    if (!edited) return noop;
    // Live filtering: the visible list updates as the user types.
    const filtered = withCatalogueQuery(state, edited.value, { reset: true });
    return { state: { ...filtered, prompt: edited }, action: null };
  }

  if (prompt.type === 'add') {
    if (name === 'escape') return { state: { ...state, prompt: null }, action: null };
    if (isEnter) {
      const result = parseRepoInput(prompt.value ?? '');
      if (!result.ok) {
        return {
          state: { ...state, prompt: { ...prompt, error: result.error } },
          action: null,
        };
      }
      return {
        state: { ...state, prompt: null },
        action: { type: 'add-repo', repo: result.repo },
      };
    }
    const edited = editPromptValue(prompt, str, key, 300);
    if (!edited) return noop;
    return { state: { ...state, prompt: { ...edited, error: null } }, action: null };
  }

  if (prompt.type === 'topic') {
    if (name === 'escape') return { state: { ...state, prompt: null }, action: null };
    if (isEnter) {
      const raw = String(prompt.value ?? '').trim();
      const slug = normalizeTopicSlug(raw);
      if (!slug) {
        return {
          state: {
            ...state,
            prompt: { ...prompt, error: 'Type a topic tag, e.g. ai or react.' },
          },
          action: null,
        };
      }
      const sort = normalizeTopicSort(state.topic?.sort, DEFAULT_TOPIC_SORT);
      const next = { ...topicSearchRequested(state, { slug, query: raw, sort }), prompt: null };
      return {
        state: next,
        action: { type: 'fetch-topic', slug, query: raw, sort, force: false },
      };
    }
    const edited = editPromptValue(prompt, str, key, 50);
    if (!edited) return noop;
    return { state: { ...state, prompt: { ...edited, error: null } }, action: null };
  }

  return { state: { ...state, prompt: null }, action: null };
}

function handleHelpKey(state, str, key) {
  const name = String(key.name || '');
  const noop = { state, action: null };
  const close = () => ({ state: { ...state, helpOpen: false, helpScroll: 0 }, action: null });
  if (str === '?' || str === 'q' || str === 'Q' || name === 'escape') return close();

  const scroll = Number.isFinite(Number(state.helpScroll)) ? Number(state.helpScroll) : 0;
  if (name === 'down' || str === 'j' || str === 'J') {
    return { state: { ...state, helpScroll: scroll + 1 }, action: null };
  }
  if (name === 'up' || str === 'k' || str === 'K') {
    return { state: { ...state, helpScroll: Math.max(0, scroll - 1) }, action: null };
  }
  if (
    name === 'pagedown' || name === 'right' || name === 'space' ||
    str === 'l' || str === 'L' || str === ' '
  ) {
    return { state: { ...state, helpScroll: scroll + 10 }, action: null };
  }
  if (name === 'pageup' || name === 'left' || str === 'h' || str === 'H') {
    return { state: { ...state, helpScroll: Math.max(0, scroll - 10) }, action: null };
  }
  if (name === 'home' || str === 'g') return { state: { ...state, helpScroll: 0 }, action: null };
  // The app/renderer clamps this to the last page of content; the app stores
  // the clamped offset back into state so k/PgUp can step back from the end.
  if (name === 'end' || str === 'G') return { state: { ...state, helpScroll: 100000 }, action: null };
  return noop;
}

function handleTrendingKey(state, str, key) {
  const name = String(key.name || '');
  const topic = state.topic?.active ? state.topic : null;
  const entry = topic ?? state.cache[state.period];
  const items = entry?.items ?? [];
  const count = items.length;
  const hasItems = count > 0;
  const noop = { state, action: null };

  // s stars/unstars the selected repository (adds to Catalogue Starred without cloning).
  if (str === 's') {
    if (!hasItems) return noop;
    const repo = items[clamp(state.selected, 0, count - 1)];
    return { state, action: { type: 'toggle-star', repo } };
  }

  // / (or Shift+S) opens the GitHub topic ("search by tag") prompt. While a topic
  // search is active it is prefilled so the user can adjust the tag.
  if (str === '/' || str === 'S') {
    const value = topic ? String(state.topic.query || state.topic.slug || '') : '';
    return {
      state: { ...state, prompt: { type: 'topic', value, error: null } },
      action: null,
    };
  }

  // When browsing a topic, 1/2/3 and t switch between Rising, Active, and
  // All-Time sort modes (Esc returns to Trending). In normal Trending, 1/2/3
  // and t switch Daily / Weekly / Monthly periods.
  if (topic) {
    const currentSort = normalizeTopicSort(topic.sort, DEFAULT_TOPIC_SORT);
    let nextSort = null;
    if (str === '1') nextSort = 'rising';
    else if (str === '2') nextSort = 'active';
    else if (str === '3') nextSort = 'stars';
    else if (str === 't' || str === 'T') {
      const idx = TOPIC_SORTS.indexOf(currentSort);
      nextSort = TOPIC_SORTS[(idx + 1) % TOPIC_SORTS.length];
    }
    if (nextSort) {
      if (nextSort === currentSort) return noop;
      const next = topicSearchRequested(state, {
        slug: topic.slug,
        query: topic.query || topic.slug,
        sort: nextSort,
      });
      return {
        state: next,
        action: {
          type: 'fetch-topic',
          slug: topic.slug,
          query: topic.query || topic.slug,
          sort: nextSort,
          force: true,
        },
      };
    }
  } else {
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
  }

  if (str === 'r' || str === 'R') {
    if (topic) {
      const sort = normalizeTopicSort(topic.sort, DEFAULT_TOPIC_SORT);
      return {
        state,
        action: {
          type: 'fetch-topic',
          slug: state.topic.slug,
          query: state.topic.query || state.topic.slug,
          sort,
          force: true,
        },
      };
    }
    return {
      state,
      action: { type: 'fetch', period: state.period, force: true },
    };
  }

  // Lowercase d asks to download the selected repository. Ctrl+D / Shift+D
  // (handled globally) open the download-from-URL prompt.
  if (str === 'd') {
    if (!hasItems) return noop;
    const repo = items[clamp(state.selected, 0, count - 1)];
    return {
      state: { ...state, prompt: { type: 'download', repo, choice: 'yes' } },
      action: null,
    };
  }

  if (name === 'return' || name === 'enter') {
    if (!hasItems) return noop;
    const repo = items[clamp(state.selected, 0, count - 1)];
    return {
      state,
      action: { type: 'open', url: repo.url, fullName: repo.fullName },
    };
  }

  if (!hasItems) return noop;

  const lastIndex = count - 1;
  const rawSelected = Number.isFinite(Number(state.selected)) ? Number(state.selected) : 0;
  // While the next page is loading, selected already points at the target row
  // beyond the currently loaded items.
  const pendingPage = rawSelected > lastIndex;
  const selected = clamp(rawSelected, 0, lastIndex);
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const loadedPage = Math.min(pages - 1, Math.floor(selected / PAGE_SIZE));
  const page = pendingPage ? Math.floor(rawSelected / PAGE_SIZE) : loadedPage;
  const offset = pendingPage ? rawSelected % PAGE_SIZE : selected - loadedPage * PAGE_SIZE;

  const moveTo = (index) => {
    const target = clamp(index, 0, lastIndex);
    return target === state.selected ? noop : { state: { ...state, selected: target }, action: null };
  };

  const requestMore = (targetIndex) => {
    if (topic) {
      if (topic.loadingMore || topic.exhausted) return noop;
      const startPage = Math.max(1, Number(topic.pagesFetched) || 1) + 1;
      const sort = normalizeTopicSort(topic.sort, DEFAULT_TOPIC_SORT);
      return {
        state: {
          ...state,
          selected: targetIndex,
          topic: { ...topic, loadingMore: true, moreError: null },
        },
        action: {
          type: 'fetch-more-topic',
          slug: topic.slug,
          query: topic.query || topic.slug,
          sort,
          pages: [startPage, startPage + 1],
        },
      };
    }
    if (entry.loadingMore || entry.exhausted || entry.loading) return noop;
    const languages = nextTrendingLanguages(entry.languagesFetched ?? []);
    if (languages.length === 0) return noop;
    const started = appendMoreStarted(state, state.period);
    return {
      state: { ...started, selected: targetIndex },
      action: { type: 'fetch-more', period: state.period, languages },
    };
  };

  if (name === 'down' || str === 'j' || str === 'J') {
    if (pendingPage) return noop;
    if (selected < lastIndex) return moveTo(selected + 1);
    return requestMore(count);
  }
  if (name === 'up' || str === 'k' || str === 'K') {
    return pendingPage ? moveTo(lastIndex) : moveTo(selected - 1);
  }

  if (
    name === 'right' || name === 'pagedown' || str === 'l' || str === 'L' || str === 'n'
  ) {
    if (pendingPage) return noop;
    const nextPage = page + 1;
    if (nextPage < pages) return moveTo(nextPage * PAGE_SIZE + offset);

    // Moving past the last loaded page: lazily retrieve the next 2-5 pages
    // (20-50 entries) in one batch and land on the matching row afterwards.
    return requestMore(nextPage * PAGE_SIZE + offset);
  }

  if (
    name === 'left' || name === 'pageup' || str === 'h' || str === 'H' || str === 'p'
  ) {
    const prevPage = Math.max(page - 1, 0);
    const target = pendingPage
      ? clamp(prevPage * PAGE_SIZE + offset, 0, lastIndex)
      : prevPage * PAGE_SIZE + offset;
    return moveTo(target);
  }

  if (name === 'home' || str === 'g') return moveTo(0);
  if (name === 'end' || str === 'G') return moveTo(lastIndex);

  return noop;
}

function handleCatalogueKey(state, str, key) {
  const name = String(key.name || '');
  const entries = visibleCatalogue(state);
  const count = entries.length;
  const total = state.catalogue.length;
  const hasItems = count > 0;
  const noop = { state, action: null };

  // Catalogue-wide keys work even when nothing is visible.
  if (str === '1' || str === '2') {
    const nextTab = str === '1' ? 'downloaded' : 'starred';
    if (nextTab === (state.catalogueTab ?? DEFAULT_CATALOGUE_TAB)) return noop;
    return {
      state: { ...state, catalogueTab: nextTab, catalogueSelected: 0 },
      action: null,
    };
  }
  if (str === 'a' || str === 'A') {
    return {
      state: { ...state, prompt: { type: 'add', value: '', error: null } },
      action: null,
    };
  }
  if (str === '/') {
    const query = state.catalogueQuery ?? '';
    return {
      state: { ...state, prompt: { type: 'filter', value: query, original: query } },
      action: null,
    };
  }
  if (str === 's' || str === 'S') {
    const selected = hasItems ? clamp(state.catalogueSelected ?? 0, 0, count - 1) : 0;
    const current = entries[selected];
    const index = CATALOGUE_SORTS.findIndex(
      (sort) => sort.id === (state.catalogueSort ?? DEFAULT_CATALOGUE_SORT),
    );
    const nextSort = CATALOGUE_SORTS[(index + 1) % CATALOGUE_SORTS.length].id;
    const next = { ...state, catalogueSort: nextSort };
    const visible = visibleCatalogue(next);
    let nextSelected = 0;
    if (current) {
      // Keep the same package selected when the order changes.
      const found = visible.findIndex((item) => item.id === current.id);
      nextSelected = found >= 0 ? found : clamp(selected, 0, Math.max(0, visible.length - 1));
    }
    return { state: { ...next, catalogueSelected: nextSelected }, action: null };
  }
  if (str === 'r' && total > 0) {
    return { state, action: { type: 'refresh-catalogue' } };
  }

  if (!hasItems) return noop;

  const selected = clamp(state.catalogueSelected ?? 0, 0, count - 1);
  const entry = entries[selected];
  const starredOnly = isStarredOnly(entry);

  const moveTo = (index) => {
    const target = clamp(index, 0, count - 1);
    return target === selected ? noop : { state: { ...state, catalogueSelected: target }, action: null };
  };

  if (name === 'down' || str === 'j' || str === 'J') return moveTo(selected + 1);
  if (name === 'up' || str === 'k' || str === 'K') return moveTo(selected - 1);
  if (name === 'pagedown' || str === 'l' || str === 'L') return moveTo(selected + PAGE_SIZE);
  if (name === 'pageup' || str === 'h' || str === 'H') return moveTo(selected - PAGE_SIZE);
  if (name === 'home' || str === 'g') return moveTo(0);
  if (name === 'end' || str === 'G') return moveTo(count - 1);

  if (name === 'return' || name === 'enter' || str === 'o' || str === 'O') {
    if (starredOnly) {
      return { state, action: { type: 'open', url: entry.url, fullName: entry.fullName } };
    }
    return { state, action: { type: 'open-folder', entry } };
  }
  if (str === 'U') {
    const tab = CATALOGUE_TABS.includes(state.catalogueTab)
      ? state.catalogueTab
      : DEFAULT_CATALOGUE_TAB;
    if (tab !== 'downloaded') {
      return {
        state,
        action: {
          type: 'notice',
          text: 'Switch to Downloaded (1) to update all downloaded repos.',
          tone: 'info',
        },
      };
    }
    const targets = entries.filter((item) => isDownloadedEntry(item) && item.available !== false);
    if (targets.length === 0) {
      return {
        state,
        action: {
          type: 'notice',
          text: 'No downloaded repositories on disk to update.',
          tone: 'info',
        },
      };
    }
    return { state, action: { type: 'update-all', entries: targets } };
  }
  if (str === 'u') {
    if (starredOnly) {
      return {
        state,
        action: { type: 'notice', text: `${entry.fullName} is starred only — press d to clone it.`, tone: 'info' },
      };
    }
    return { state, action: { type: 'update', entry } };
  }
  if (str === 'x' || str === 'X' || name === 'delete') {
    if (starredOnly) {
      return { state, action: { type: 'toggle-star', repo: entry } };
    }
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
  // d and Shift+R download a starred-only repo or re-download a missing folder.
  if (str === 'd' || str === 'R') {
    if (starredOnly || entry.available === false) {
      return {
        state: { ...state, prompt: { type: 'download', repo: entry, choice: 'yes' } },
        action: null,
      };
    }
    return {
      state,
      action: {
        type: 'notice',
        text: `${entry.fullName} is already downloaded — press u to update it.`,
        tone: 'info',
      },
    };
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
  if (name === 'pagedown' || str === 'l' || str === 'L') return moveTo(selected + PAGE_SIZE);
  if (name === 'pageup' || str === 'h' || str === 'H') return moveTo(selected - PAGE_SIZE);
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

  // The help overlay is modal: any key goes to it before dialogs or views.
  if (state.helpOpen) return handleHelpKey(state, str, key);
  if (state.prompt) return handlePromptKey(state, str, key);

  // ? opens the help overlay from any view (when no dialog is open).
  if (str === '?') return { state: { ...state, helpOpen: true, helpScroll: 0 }, action: null };

  // Ctrl+D or Shift+D opens the download-from-URL prompt from any tab. The
  // TUI layers fill in clipboard text and highlight it when the modal mounts.
  if (
    (key.ctrl && name.toLowerCase() === 'd') ||
    str === 'D' ||
    (key.shift && name.toLowerCase() === 'd')
  ) {
    return {
      state: {
        ...state,
        prompt: { type: 'add', value: '', error: null, mode: 'download' },
      },
      action: null,
    };
  }
  // Tab / Shift+Tab cycle the top-level tabs.
  if (name === 'tab') return switchView(state, nextView(state.view, key.shift ? -1 : 1));

  if (str === 'q' || str === 'Q') return { state, action: { type: 'quit' } };
  if (name === 'escape') {
    // Esc clears an active catalogue filter first, then leaves topic search,
    // then goes back to Trending (where Esc quits).
    if (state.view === 'catalogue' && state.catalogueQuery) {
      return { state: withCatalogueQuery(state, '', { reset: true }), action: null };
    }
    if (state.view === 'trending' && state.topic?.active) {
      return { state: closeTopic(state), action: null };
    }
    if (state.view !== 'trending') return switchView(state, 'trending');
    return { state, action: { type: 'quit' } };
  }

  if (state.view === 'catalogue') return handleCatalogueKey(state, str, key);
  if (state.view === 'downloads') return handleDownloadsKey(state, str, key);
  return handleTrendingKey(state, str, key);
}
