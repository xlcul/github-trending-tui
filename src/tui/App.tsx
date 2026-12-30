import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { KeyEvent, ScrollBoxRenderable } from '@opentui/core';
import {
  useKeyboard,
  useRenderer,
  useTerminalDimensions,
} from '@opentui/react';

import {
  fetchTrending,
  fetchTrendingMore,
  fetchTopic,
  fetchRepoTopics,
  nextTrendingLanguages,
  TRENDING_MORE_MAX_BATCHES,
  PERIOD_META,
  DEFAULT_TOPIC_SORT,
} from '../trending.js';
import { normalizeTags } from '../tags.js';
import { openUrl, openFolderInExplorer } from '../browser.js';
import {
  resolveLibraryDir,
  listCatalogue,
  makeCatalogueEntry,
  addCatalogueEntry,
  toggleStarredRepo,
  touchCatalogueEntry,
  updateCatalogueEntry,
  removePackage,
  repoDir,
} from '../library.js';
import { createDownloadManager, isJobActive, isJobRunning } from '../downloads.js';
import {
  createState,
  handleKey,
  fetchStarted,
  fetchSucceeded,
  fetchFailed,
  topicFetchStarted,
  topicFetchSucceeded,
  topicFetchFailed,
  appendMoreStarted,
  appendMoreSucceeded,
  appendMoreFailed,
  appendMoreCancelled,
  appendMoreTopicSucceeded,
  appendMoreTopicFailed,
  isCacheFresh,
  setStatus,
  clearStatus,
  setCatalogue,
  setJobs,
  visibleCatalogue,
  isDownloadedEntry,
  PAGE_SIZE,
  STATUS_TTL_MS,
} from '../state.js';
import { fetchReadme, createReadmeCache } from '../readme.js';
import { readClipboardTextAsync } from '../clipboard.js';

import {
  THEME,
  SPINNER_FRAMES,
  WIDE_SPLIT_MIN_WIDTH,
  createMarkdownSyntaxStyle,
  type FocusPane,
  type ImageProtocolSetting,
  type PreviewMode,
} from './theme.ts';
import { Header } from './Header.tsx';
import { Footer } from './Footer.tsx';
import { RepoList } from './RepoList.tsx';
import { ReadmePane, type ReadmeState } from './ReadmePane.tsx';
import { ConfirmModal, TextPromptModal, HelpModal } from './Modals.tsx';

export interface AppProps {
  period?: 'daily' | 'weekly' | 'monthly';
  browser?: 'zen' | 'default';
  zenPath?: string;
  libraryDir?: string;
  gitPath?: string;
  imageProtocol?: ImageProtocolSetting;
  fetchImpl?: (since: string, ctx: { signal: AbortSignal }) => Promise<any>;
  fetchMoreImpl?: (
    since: string,
    ctx: { languages: string[]; exclude: string[]; signal: AbortSignal },
  ) => Promise<any>;
  fetchTopicImpl?: (
    slug: string,
    ctx: { signal: AbortSignal; page?: number; sort?: string },
  ) => Promise<any>;
  fetchReadmeImpl?: (opts: {
    owner: string;
    repo: string;
    localDir?: string;
    signal?: AbortSignal;
  }) => Promise<any>;
  fetchRepoTopicsImpl?: (opts: {
    owner: string;
    repo: string;
    signal?: AbortSignal;
  }) => Promise<string[]>;
  openUrlImpl?: typeof openUrl;
  openFolderImpl?: typeof openFolderInExplorer;
  readClipboardImpl?: () => string | Promise<string>;
  spawnImpl?: any;
  onQuit?: () => void;
}

const EMPTY_README: ReadmeState = {
  repoKey: '',
  loading: false,
  error: null,
  content: '',
  source: '',
  branch: 'HEAD',
  localDir: '',
};

const IMAGE_PROTOCOL_CYCLE: ImageProtocolSetting[] = ['auto', 'blocks', 'off'];

function keyEventToReadline(e: KeyEvent): { str: string; key: Record<string, any> } {
  let name = e.name || '';
  if (name === 'enter') name = 'return';
  const str =
    e.sequence && e.sequence.length === 1 && !e.ctrl && !e.meta
      ? e.sequence
      : name.length === 1 && !e.ctrl && !e.meta
        ? e.shift
          ? name.toUpperCase()
          : name
        : '';
  return {
    str,
    key: {
      name,
      ctrl: Boolean(e.ctrl),
      meta: Boolean(e.meta),
      shift: Boolean(e.shift),
      sequence: e.sequence || str,
    },
  };
}

export function App({
  period = 'daily',
  browser = 'zen',
  zenPath,
  libraryDir,
  gitPath = 'git',
  imageProtocol: initialImageProtocol = 'auto',
  fetchImpl,
  fetchMoreImpl,
  fetchTopicImpl,
  fetchReadmeImpl,
  fetchRepoTopicsImpl,
  openUrlImpl = openUrl,
  openFolderImpl = openFolderInExplorer,
  readClipboardImpl = readClipboardTextAsync,
  spawnImpl,
  onQuit,
}: AppProps) {
  const renderer = useRenderer();
  const { width } = useTerminalDimensions();

  const libraryRoot = useMemo(
    () => path.resolve(libraryDir || resolveLibraryDir()),
    [libraryDir],
  );

  const prefsPath = useMemo(() => path.join(libraryRoot, '.ghtrend-prefs.json'), [libraryRoot]);

  const savedPrefs = useMemo(() => {
    try {
      if (!existsSync(prefsPath)) return {};
      const parsed = JSON.parse(readFileSync(prefsPath, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }, [prefsPath]);

  const [state, setState] = useState<any>(() => {
    let initialCatalogue: any[] = [];
    try {
      initialCatalogue = listCatalogue(libraryRoot);
    } catch {
      initialCatalogue = [];
    }
    return createState({
      period,
      browser,
      libraryDir: libraryRoot,
      catalogue: initialCatalogue,
      catalogueSort: typeof savedPrefs.catalogueSort === 'string' ? savedPrefs.catalogueSort : undefined,
    });
  });

  const stateRef = useRef(state);
  stateRef.current = state;

  const [previewMode, setPreviewMode] = useState<PreviewMode>('auto');
  const [focusPane, setFocusPane] = useState<FocusPane>('list');
  const [imageProtocol, setImageProtocol] = useState<ImageProtocolSetting>(() => {
    if (initialImageProtocol !== 'auto') return initialImageProtocol;
    if (
      typeof savedPrefs.imageProtocol === 'string' &&
      ['auto', 'kitty', 'sixel', 'blocks', 'off'].includes(savedPrefs.imageProtocol)
    ) {
      return savedPrefs.imageProtocol as ImageProtocolSetting;
    }
    return initialImageProtocol;
  });
  const [spinnerFrame, setSpinnerFrame] = useState(0);
  const [readme, setReadme] = useState<ReadmeState>(EMPTY_README);

  const readmeScrollRef = useRef<ScrollBoxRenderable | null>(null);
  const syntaxStyle = useMemo(() => createMarkdownSyntaxStyle(renderer), [renderer]);
  const readmeCacheRef = useRef(createReadmeCache({ maxEntries: 25 }));

  const savePrefs = useCallback(
    (patch: Record<string, any>) => {
      try {
        if (!existsSync(libraryRoot)) mkdirSync(libraryRoot, { recursive: true });
        let current: Record<string, any> = {};
        if (existsSync(prefsPath)) {
          try {
            current = JSON.parse(readFileSync(prefsPath, 'utf8')) || {};
          } catch {
            current = {};
          }
        }
        writeFileSync(prefsPath, JSON.stringify({ ...current, ...patch }, null, 2), 'utf8');
      } catch {
        /* ignore persistence failures */
      }
    },
    [libraryRoot, prefsPath],
  );

  const closedRef = useRef(false);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(new Map<string, AbortController>());
  const moreInFlightRef = useRef(new Map<string, AbortController>());
  const topicRequestRef = useRef<{ slug: string; sort: string; controller: AbortController } | null>(null);
  const topicMoreRef = useRef<{ slug: string; sort: string; controller: AbortController } | null>(null);

  const doFetch = useCallback(
    (since: string, ctx: { signal: AbortSignal }) =>
      fetchImpl ? fetchImpl(since, ctx) : fetchTrending({ since, signal: ctx.signal }),
    [fetchImpl],
  );

  const doFetchMore = useCallback(
    (since: string, ctx: { languages: string[]; exclude: string[]; signal: AbortSignal }) =>
      fetchMoreImpl
        ? fetchMoreImpl(since, ctx)
        : fetchTrendingMore({
            since,
            languages: ctx.languages,
            exclude: ctx.exclude,
            signal: ctx.signal,
          }),
    [fetchMoreImpl],
  );

  const doTopicFetch = useCallback(
    (slug: string, ctx: { signal: AbortSignal; page?: number; sort?: string }) =>
      fetchTopicImpl
        ? fetchTopicImpl(slug, ctx)
        : fetchTopic({
            tag: slug,
            page: ctx.page ?? 1,
            sort: ctx.sort ?? DEFAULT_TOPIC_SORT,
            signal: ctx.signal,
          }),
    [fetchTopicImpl],
  );

  const doFetchReadme = useCallback(
    (opts: { owner: string; repo: string; localDir?: string; signal?: AbortSignal }) =>
      fetchReadmeImpl ? fetchReadmeImpl(opts) : fetchReadme(opts),
    [fetchReadmeImpl],
  );

  const doFetchRepoTopics = useCallback(
    (opts: { owner: string; repo: string; signal?: AbortSignal }) =>
      fetchRepoTopicsImpl ? fetchRepoTopicsImpl(opts) : fetchRepoTopics(opts),
    [fetchRepoTopicsImpl],
  );

  const topicsCacheRef = useRef(new Map<string, string[]>());
  const [selectedTopics, setSelectedTopics] = useState<string[]>([]);

  const updateState = useCallback((updater: (prev: any) => any) => {
    setState((prev: any) => {
      const next = updater(prev);
      stateRef.current = next;
      return next;
    });
  }, []);

  const showStatus = useCallback(
    (text: string, tone: 'info' | 'success' | 'error' = 'info') => {
      if (closedRef.current) return;
      updateState((prev) => setStatus(prev, text, tone));
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
      statusTimerRef.current = setTimeout(() => {
        statusTimerRef.current = null;
        if (closedRef.current) return;
        updateState((prev) => clearStatus(prev));
      }, STATUS_TTL_MS);
    },
    [updateState],
  );

  const abortTopicMore = useCallback(() => {
    const req = topicMoreRef.current;
    if (!req) return;
    topicMoreRef.current = null;
    try {
      req.controller.abort();
    } catch {
      /* ignore */
    }
  }, []);

  const abortMoreFor = useCallback((periodId: string) => {
    const key = `trending:${periodId}`;
    const controller = moreInFlightRef.current.get(key);
    if (!controller) return;
    moreInFlightRef.current.delete(key);
    try {
      controller.abort();
    } catch {
      /* ignore */
    }
  }, []);

  const abortOtherMore = useCallback(
    (periodId: string) => {
      for (const key of [...moreInFlightRef.current.keys()]) {
        if (key === `trending:${periodId}`) continue;
        const controller = moreInFlightRef.current.get(key);
        moreInFlightRef.current.delete(key);
        try {
          controller?.abort();
        } catch {
          /* ignore */
        }
        const otherPeriod = key.startsWith('trending:') ? key.slice('trending:'.length) : '';
        if (otherPeriod) updateState((prev) => appendMoreCancelled(prev, otherPeriod));
      }
    },
    [updateState],
  );

  // Download manager
  const managerRef = useRef<ReturnType<typeof createDownloadManager> | null>(null);
  if (!managerRef.current) {
    managerRef.current = createDownloadManager({
      libraryDir: libraryRoot,
      ...(spawnImpl ? { spawnImpl } : {}),
      gitPath,
      onChange: () => {
        if (closedRef.current || !managerRef.current) return;
        updateState((prev) => setJobs(prev, managerRef.current!.list()));
      },
      onFinish: (job: any) => {
        if (closedRef.current) return;
        if (job.status === 'done') {
          if (job.kind === 'download') {
            try {
              const key = `${job.repo.owner}/${job.repo.name}`.toLowerCase();
              const cachedTopics = topicsCacheRef.current.get(key);
              const enrichedRepo =
                Array.isArray(job.repo.topics) && job.repo.topics.length > 0
                  ? job.repo
                  : cachedTopics?.length
                    ? { ...job.repo, topics: cachedTopics }
                    : job.repo;
              const entry = makeCatalogueEntry(enrichedRepo, { now: job.finishedAt ?? Date.now() });
              updateState((prev) => setCatalogue(prev, addCatalogueEntry(libraryRoot, entry)));
              showStatus(`Downloaded ${job.fullName} into ${libraryRoot}`, 'success');

              // If GitHub About topics weren't fetched yet, pull them in the background and merge into tags.
              if (!enrichedRepo.topics?.length) {
                Promise.resolve()
                  .then(() => doFetchRepoTopics({ owner: job.repo.owner, repo: job.repo.name }))
                  .then((topics) => {
                    if (closedRef.current || !Array.isArray(topics) || topics.length === 0) return;
                    topicsCacheRef.current.set(key, topics);
                    const mergedTags = normalizeTags([...(entry.tags ?? []), ...topics]);
                    updateState((prev) =>
                      setCatalogue(prev, updateCatalogueEntry(libraryRoot, entry.id, { tags: mergedTags })),
                    );
                  })
                  .catch(() => {
                    /* non-fatal */
                  });
              }
            } catch (err: any) {
              showStatus(`Downloaded ${job.fullName}, catalogue save failed: ${err?.message || err}`, 'error');
            }
          } else {
            try {
              updateState((prev) =>
                setCatalogue(
                  prev,
                  touchCatalogueEntry(libraryRoot, job.fullName, {
                    updatedAt: job.finishedAt ?? Date.now(),
                  }),
                ),
              );
              showStatus(`Updated ${job.fullName}.`, 'success');
            } catch (err: any) {
              showStatus(`Updated ${job.fullName}, catalogue save failed: ${err?.message || err}`, 'error');
            }
          }
        } else if (job.status === 'failed') {
          showStatus(`${job.kind === 'update' ? 'Update' : 'Download'} failed: ${job.error || 'git failed'}`, 'error');
        } else if (job.status === 'cancelled') {
          showStatus(`${job.kind === 'update' ? 'Update' : 'Download'} cancelled for ${job.fullName}.`, 'info');
        }
      },
    });
  }

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      closedRef.current = true;
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
      for (const c of inFlightRef.current.values()) {
        try {
          c.abort();
        } catch {
          /* ignore */
        }
      }
      for (const c of moreInFlightRef.current.values()) {
        try {
          c.abort();
        } catch {
          /* ignore */
        }
      }
      try {
        topicRequestRef.current?.controller.abort();
      } catch {
        /* ignore */
      }
      abortTopicMore();
      try {
        managerRef.current?.dispose();
      } catch {
        /* ignore */
      }
    };
  }, [abortTopicMore]);

  // Data fetching callbacks
  const ensureData = useCallback(
    (periodId: string, force = false) => {
      if (closedRef.current || inFlightRef.current.has(periodId)) return;
      const entry = stateRef.current.cache?.[periodId];
      if (!force && isCacheFresh(entry)) return;

      abortMoreFor(periodId);
      abortOtherMore(periodId);
      updateState((prev) => fetchStarted(prev, periodId));

      const controller = new AbortController();
      inFlightRef.current.set(periodId, controller);

      Promise.resolve()
        .then(() => doFetch(periodId, { signal: controller.signal }))
        .then((result) => {
          if (closedRef.current || inFlightRef.current.get(periodId) !== controller) return;
          inFlightRef.current.delete(periodId);
          updateState((prev) => fetchSucceeded(prev, periodId, result));
        })
        .catch((err) => {
          if (closedRef.current || inFlightRef.current.get(periodId) !== controller) return;
          inFlightRef.current.delete(periodId);
          const message =
            err?.name === 'AbortError' ? 'The request was cancelled.' : err?.message || String(err);
          updateState((prev) => fetchFailed(prev, periodId, message));
        });
    },
    [abortMoreFor, abortOtherMore, doFetch, updateState],
  );

  const ensureTopic = useCallback(
    (slug: string, query = slug, force = false, sort?: string) => {
      if (closedRef.current || !slug) return;
      const current = stateRef.current.topic;
      const targetSort = sort || current?.sort || DEFAULT_TOPIC_SORT;
      if (
        !force &&
        current?.active &&
        current.slug === slug &&
        (current.sort || DEFAULT_TOPIC_SORT) === targetSort &&
        isCacheFresh(current)
      ) {
        return;
      }

      if (topicRequestRef.current) {
        try {
          topicRequestRef.current.controller.abort();
        } catch {
          /* ignore */
        }
        topicRequestRef.current = null;
      }
      abortTopicMore();

      updateState((prev) => topicFetchStarted(prev, { slug, query, sort: targetSort }));
      const controller = new AbortController();
      const request = { slug, sort: targetSort, controller };
      topicRequestRef.current = request;

      Promise.resolve()
        .then(() => doTopicFetch(slug, { signal: controller.signal, sort: targetSort }))
        .then((result) => {
          if (closedRef.current || topicRequestRef.current !== request) return;
          topicRequestRef.current = null;
          updateState((prev) =>
            topicFetchSucceeded(prev, {
              slug,
              sort: targetSort,
              items: result?.items ?? [],
              fetchedAt: result?.fetchedAt ?? Date.now(),
              pagesFetched: result?.page ?? 1,
              exhausted: result?.exhausted,
            }),
          );
        })
        .catch((err) => {
          if (closedRef.current || topicRequestRef.current !== request) return;
          topicRequestRef.current = null;
          const message =
            err?.name === 'AbortError' ? 'The request was cancelled.' : err?.message || String(err);
          updateState((prev) => topicFetchFailed(prev, { slug, error: message }));
        });
    },
    [abortTopicMore, doTopicFetch, updateState],
  );

  const ensureDataMore = useCallback(
    (action: any) => {
      if (closedRef.current) return;
      const periodId = action.period;
      const key = `trending:${periodId}`;
      if (moreInFlightRef.current.has(key)) return;
      const entry = stateRef.current.cache?.[periodId];
      if (!entry || !entry.loadingMore) return;
      const requested = Array.isArray(action.languages) ? action.languages : [];
      if (requested.length === 0) {
        updateState((prev) =>
          appendMoreSucceeded(prev, periodId, { items: [], languages: [], exhausted: true }),
        );
        return;
      }

      const controller = new AbortController();
      moreInFlightRef.current.set(key, controller);
      const knownLanguages = Array.isArray(entry.languagesFetched) ? entry.languagesFetched : [];
      const exclude = new Set<string>(
        (entry.items ?? []).map((item: any) => String(item.fullName ?? '').toLowerCase()),
      );

      Promise.resolve()
        .then(async () => {
          let languages = requested;
          const fetched: string[] = [];
          const collected: any[] = [];
          for (
            let attempt = 0;
            attempt < TRENDING_MORE_MAX_BATCHES && languages.length > 0;
            attempt += 1
          ) {
            const result = await doFetchMore(periodId, {
              languages,
              exclude: [...exclude],
              signal: controller.signal,
            });
            const done =
              Array.isArray(result?.languages) && result.languages.length > 0
                ? result.languages
                : languages;
            for (const language of done) {
              const slug = String(language).toLowerCase();
              if (slug && !fetched.includes(slug)) fetched.push(slug);
            }
            const items = Array.isArray(result?.items) ? result.items : [];
            for (const item of items) {
              const name = String(item?.fullName ?? '').toLowerCase();
              if (!name || exclude.has(name)) continue;
              exclude.add(name);
              collected.push(item);
            }
            const used = [...new Set([...knownLanguages, ...fetched])];
            languages = result?.exhausted ? [] : nextTrendingLanguages(used);
            if (collected.length > 0 || result?.exhausted || languages.length === 0) break;
          }
          return { items: collected, languages: fetched, exhausted: languages.length === 0 };
        })
        .then((result) => {
          if (closedRef.current || moreInFlightRef.current.get(key) !== controller) return;
          moreInFlightRef.current.delete(key);
          updateState((prev) => appendMoreSucceeded(prev, periodId, result));
          if (result.items.length === 0) {
            showStatus(
              result.exhausted
                ? `No more ${periodId} trending repositories to load.`
                : 'No new repositories in this batch — press ↓ again to try more languages.',
              'info',
            );
          }
        })
        .catch((err) => {
          if (closedRef.current || moreInFlightRef.current.get(key) !== controller) return;
          moreInFlightRef.current.delete(key);
          const message =
            err?.name === 'AbortError' ? 'The request was cancelled.' : err?.message || String(err);
          updateState((prev) => appendMoreFailed(prev, periodId, message));
          showStatus(`Could not load more repositories: ${message}`, 'error');
        });
    },
    [doFetchMore, showStatus, updateState],
  );

  const ensureTopicMore = useCallback(
    (action: any) => {
      if (closedRef.current || topicMoreRef.current) return;
      const slug = action.slug;
      const sort = action.sort || stateRef.current.topic?.sort || DEFAULT_TOPIC_SORT;
      const pages = (Array.isArray(action.pages) ? action.pages : [])
        .map((p: any) => Math.floor(Number(p)))
        .filter((p: number) => Number.isFinite(p) && p > 1);
      const topic = stateRef.current.topic;
      if (!topic?.active || topic.slug !== slug || !topic.loadingMore) return;
      if (pages.length === 0) {
        updateState((prev) => appendMoreTopicFailed(prev, { slug, error: 'No more pages.' }));
        return;
      }

      const controller = new AbortController();
      const request = { slug, sort, controller };
      topicMoreRef.current = request;
      const startingPages = topic.pagesFetched ?? 1;

      Promise.resolve()
        .then(async () => {
          const items: any[] = [];
          let pagesFetched = startingPages;
          let exhausted = false;
          for (const page of pages) {
            const result = await doTopicFetch(slug, { signal: controller.signal, page, sort });
            items.push(...(Array.isArray(result?.items) ? result.items : []));
            pagesFetched = Number.isFinite(Number(result?.page))
              ? Math.floor(Number(result.page))
              : page;
            exhausted = Boolean(result?.exhausted);
            if (exhausted) break;
          }
          return { items, pagesFetched, exhausted };
        })
        .then((result) => {
          if (closedRef.current || topicMoreRef.current !== request) return;
          topicMoreRef.current = null;
          updateState((prev) =>
            appendMoreTopicSucceeded(prev, {
              slug,
              items: result.items,
              pagesFetched: result.pagesFetched,
              exhausted: result.exhausted,
            }),
          );
          if (result.items.length === 0 && result.exhausted) {
            showStatus(`No more #${slug} repositories to load.`, 'info');
          }
        })
        .catch((err) => {
          if (closedRef.current || topicMoreRef.current !== request) return;
          topicMoreRef.current = null;
          const message =
            err?.name === 'AbortError' ? 'The request was cancelled.' : err?.message || String(err);
          updateState((prev) => appendMoreTopicFailed(prev, { slug, error: message }));
          showStatus(`Could not load more for #${slug}: ${message}`, 'error');
        });
    },
    [doTopicFetch, showStatus, updateState],
  );

  // Initial trending fetch
  useEffect(() => {
    ensureData(period, false);
  }, [ensureData, period]);

  // Derived view data
  const view: string = state.view || 'trending';
  const topicActive = view === 'trending' && Boolean(state.topic?.active);
  const trendingEntry = topicActive
    ? state.topic
    : (state.cache?.[state.period] ?? { items: [], loading: false, error: null });
  const trendingItems: any[] = Array.isArray(trendingEntry.items) ? trendingEntry.items : [];
  const trendingSelected =
    trendingItems.length > 0
      ? Math.max(0, Math.min(trendingItems.length - 1, state.selected ?? 0))
      : 0;

  const catalogueItems = useMemo(() => visibleCatalogue(state), [state]);
  const catalogueSelected =
    catalogueItems.length > 0
      ? Math.max(0, Math.min(catalogueItems.length - 1, state.catalogueSelected ?? 0))
      : 0;

  const jobs: any[] = Array.isArray(state.jobs) ? state.jobs : [];
  const downloadsSelected =
    jobs.length > 0 ? Math.max(0, Math.min(jobs.length - 1, state.downloadsSelected ?? 0)) : 0;

  // Currently selected repo for README preview
  const selectedRepo = useMemo(() => {
    if (view === 'trending') return trendingItems[trendingSelected] ?? null;
    if (view === 'catalogue') return catalogueItems[catalogueSelected] ?? null;
    return null;
  }, [view, trendingItems, trendingSelected, catalogueItems, catalogueSelected]);

  // Responsive preview visibility (auto-split on wide terminals >= 110 cols)
  const effectivePreview = useMemo(() => {
    if (view === 'downloads') return 'hidden';
    if (previewMode === 'auto') {
      return width >= WIDE_SPLIT_MIN_WIDTH ? 'split' : 'hidden';
    }
    return previewMode;
  }, [view, previewMode, width]);

  const showList = effectivePreview !== 'full';
  const showPreview = effectivePreview === 'split' || effectivePreview === 'full';

  // Keep focus valid when preview hides
  useEffect(() => {
    if (!showPreview && focusPane === 'readme') setFocusPane('list');
    if (effectivePreview === 'full' && focusPane === 'list') setFocusPane('readme');
  }, [showPreview, effectivePreview, focusPane]);

  // Debounced README fetch when selectedRepo changes and preview is visible
  useEffect(() => {
    if (!showPreview || !selectedRepo?.owner || !selectedRepo?.name) return;

    const repoKey = `${selectedRepo.owner}/${selectedRepo.name}`;
    const localDir = repoDir(libraryRoot, selectedRepo.owner, selectedRepo.name);
    const hasLocal = existsSync(localDir);

    const cached = readmeCacheRef.current.get(repoKey);
    if (cached && (!hasLocal || cached.source === 'local')) {
      setReadme({
        repoKey,
        loading: false,
        error: null,
        content: cached.content ?? '',
        source: cached.source ?? 'github-api',
        branch: cached.branch ?? 'HEAD',
        localDir: cached.localDir ?? '',
      });
      return;
    }

    const controller = new AbortController();
    setReadme({
      repoKey,
      loading: true,
      error: null,
      content: '',
      source: '',
      branch: 'HEAD',
      localDir: hasLocal ? localDir : '',
    });

    const timer = setTimeout(() => {
      Promise.resolve()
        .then(() =>
          doFetchReadme({
            owner: selectedRepo.owner,
            repo: selectedRepo.name,
            localDir: hasLocal ? localDir : '',
            signal: controller.signal,
          }),
        )
        .then((res) => {
          if (controller.signal.aborted || closedRef.current) return;
          readmeCacheRef.current.set(repoKey, res);
          setReadme({
            repoKey,
            loading: false,
            error: null,
            content: res?.content ?? '',
            source: res?.source ?? 'github-api',
            branch: res?.branch ?? 'HEAD',
            localDir: res?.localDir ?? '',
          });
        })
        .catch((err) => {
          if (controller.signal.aborted || closedRef.current) return;
          setReadme({
            repoKey,
            loading: false,
            error: err?.message || String(err),
            content: '',
            source: '',
            branch: 'HEAD',
            localDir: '',
          });
        });
    }, hasLocal ? 0 : 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [showPreview, selectedRepo?.owner, selectedRepo?.name, libraryRoot, doFetchReadme]);

  // Load GitHub About topics for the selected repo (for hero pills & automatic download tagging).
  useEffect(() => {
    if (!selectedRepo?.owner || !selectedRepo?.name) {
      setSelectedTopics([]);
      return;
    }
    const key = `${selectedRepo.owner}/${selectedRepo.name}`.toLowerCase();
    const inlineTopics = Array.isArray(selectedRepo.topics) && selectedRepo.topics.length > 0
      ? selectedRepo.topics
      : Array.isArray(selectedRepo.tags) && selectedRepo.tags.length > 0
        ? selectedRepo.tags
        : null;
    if (inlineTopics) {
      topicsCacheRef.current.set(key, inlineTopics);
      setSelectedTopics(inlineTopics);
      return;
    }
    const cached = topicsCacheRef.current.get(key);
    if (cached) {
      setSelectedTopics(cached);
      return;
    }
    if (!showPreview) {
      setSelectedTopics([]);
      return;
    }

    setSelectedTopics([]);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      Promise.resolve()
        .then(() =>
          doFetchRepoTopics({
            owner: selectedRepo.owner,
            repo: selectedRepo.name,
            signal: controller.signal,
          }),
        )
        .then((topics) => {
          if (controller.signal.aborted || closedRef.current) return;
          const list = Array.isArray(topics) ? topics : [];
          topicsCacheRef.current.set(key, list);
          setSelectedTopics(list);
        })
        .catch(() => {
          /* ignore */
        });
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [showPreview, selectedRepo?.owner, selectedRepo?.name, selectedRepo?.topics, selectedRepo?.tags, doFetchRepoTopics]);

  // Unified spinner timer (fixes legacy bug: covers cache, topic, loadingMore, readme, and jobs)
  const anySpinning =
    Object.values(state.cache ?? {}).some((e: any) => e?.loading || e?.loadingMore) ||
    Boolean(state.topic?.loading || state.topic?.loadingMore) ||
    Boolean(readme.loading) ||
    jobs.some((j) => isJobRunning(j.status));

  useEffect(() => {
    if (!anySpinning) return;
    const timer = setInterval(() => {
      setSpinnerFrame((f) => (f + 1) % SPINNER_FRAMES.length);
    }, 90);
    return () => clearInterval(timer);
  }, [anySpinning]);

  // Action handlers
  const handleOpenUrl = useCallback(
    (url: string, label?: string) => {
      const isZen = stateRef.current.browser === 'zen';
      const result = openUrlImpl(url, {
        browser: stateRef.current.browser,
        zenPath,
        onError: (err: any) => {
          if (!closedRef.current) {
            showStatus(`Could not open ${label || url}: ${err?.message || err}`, 'error');
          }
        },
      });
      if (result?.ok) {
        showStatus(
          isZen
            ? `Opened ${label || url} in Little Zen`
            : `Opened ${label || url} in default browser`,
          'success',
        );
      } else {
        showStatus(result?.error || 'Could not open URL.', 'error');
      }
    },
    [openUrlImpl, showStatus, zenPath],
  );

  const handleCopyUrl = useCallback(() => {
    const url = selectedRepo?.url;
    if (!url) return;
    try {
      const ok = renderer.copyToClipboardOSC52(url);
      showStatus(
        ok ? `Copied ${url}` : `Clipboard unsupported — URL: ${url}`,
        ok ? 'success' : 'info',
      );
    } catch {
      showStatus(`URL: ${url}`, 'info');
    }
  }, [renderer, selectedRepo?.url, showStatus]);

  const handleCopyClone = useCallback(() => {
    const url = selectedRepo?.url;
    if (!url) return;
    const cmd = `git clone ${url.replace(/\/+$/, '')}.git`;
    try {
      const ok = renderer.copyToClipboardOSC52(cmd);
      showStatus(
        ok ? `Copied: ${cmd}` : cmd,
        ok ? 'success' : 'info',
      );
    } catch {
      showStatus(cmd, 'info');
    }
  }, [renderer, selectedRepo?.url, showStatus]);

  const clipboardPromptSeqRef = useRef(0);
  const openDownloadPrompt = useCallback(() => {
    const seq = ++clipboardPromptSeqRef.current;
    updateState((prev) => ({
      ...prev,
      prompt: {
        type: 'add',
        value: '',
        error: null,
        mode: 'download',
        clipboardLoading: true,
      },
    }));

    const finish = (pasted: string) => {
      if (closedRef.current || clipboardPromptSeqRef.current !== seq) return;
      updateState((prev) => {
        const prompt = prev.prompt;
        if (!prompt || prompt.type !== 'add' || prompt.mode !== 'download') return prev;
        if (prompt.value) {
          return { ...prev, prompt: { ...prompt, clipboardLoading: false } };
        }
        return {
          ...prev,
          prompt: {
            ...prompt,
            value: pasted,
            selected: Boolean(pasted),
            error: null,
            clipboardLoading: false,
          },
        };
      });
    };

    Promise.resolve()
      .then(() => readClipboardImpl())
      .then((text) => finish(String(text ?? '').trim().slice(0, 300)))
      .catch(() => finish(''));
  }, [readClipboardImpl, updateState]);

  const triggerLoadMore = useCallback(() => {
    const curr = stateRef.current;
    if (curr.view !== 'trending') return;
    if (curr.topic?.active) {
      const t = curr.topic;
      if (t.loadingMore || t.exhausted || t.loading) return;
      const startPage = Math.max(1, Number(t.pagesFetched) || 1) + 1;
      const sort = t.sort || DEFAULT_TOPIC_SORT;
      const targetIndex = Array.isArray(t.items) ? t.items.length : 0;
      const next = {
        ...curr,
        selected: targetIndex,
        topic: { ...t, loadingMore: true, moreError: null },
      };
      stateRef.current = next;
      setState(next);
      ensureTopicMore({
        type: 'fetch-more-topic',
        slug: t.slug,
        query: t.query || t.slug,
        sort,
        pages: [startPage, startPage + 1],
      });
      return;
    }

    const entry = curr.cache?.[curr.period];
    if (!entry || entry.loadingMore || entry.exhausted || entry.loading) return;
    const languages = nextTrendingLanguages(entry.languagesFetched ?? []);
    if (languages.length === 0) {
      showStatus(`No more ${curr.period} trending repositories to load.`, 'info');
      return;
    }
    const targetIndex = Array.isArray(entry.items) ? entry.items.length : 0;
    const started = appendMoreStarted(curr, curr.period);
    const next = { ...started, selected: targetIndex };
    stateRef.current = next;
    setState(next);
    ensureDataMore({ type: 'fetch-more', period: curr.period, languages });
  }, [ensureDataMore, ensureTopicMore, showStatus]);

  const handleDownload = useCallback(
    (repo: any) => {
      const dest = repoDir(libraryRoot, repo.owner, repo.name);
      const existing = stateRef.current.catalogue.find((e: any) => e.id === repo.fullName);
      if (existing && existsSync(dest)) {
        showStatus(`${repo.fullName} is already in your catalogue.`, 'info');
        return;
      }
      const result = managerRef.current!.enqueue({ repo, kind: 'download' });
      if (!result.ok) {
        showStatus(result.error || `Could not download ${repo.fullName}.`, 'error');
        return;
      }
      updateState((prev) => setJobs(prev, managerRef.current!.list()));
      showStatus(
        result.job.status === 'queued'
          ? `Queued ${repo.fullName} for download.`
          : `Downloading ${repo.fullName}…`,
        'info',
      );
    },
    [libraryRoot, showStatus, updateState],
  );

  const handleCancelJob = useCallback(
    (jobId: string) => {
      const result = managerRef.current!.cancel(jobId);
      if (!result.ok) {
        showStatus(result.error || 'Could not cancel job.', 'error');
        return;
      }
      updateState((prev) => setJobs(prev, managerRef.current!.list()));
      if (result.job) {
        showStatus(
          result.cancelling
            ? `Cancelling ${result.job.fullName}…`
            : `Cancelled ${result.job.fullName}.`,
          'info',
        );
      }
    },
    [showStatus, updateState],
  );

  const quitApp = useCallback(() => {
    closedRef.current = true;
    if (onQuit) {
      onQuit();
    } else {
      renderer.destroy();
      process.exit(0);
    }
  }, [onQuit, renderer]);

  const handleToggleStar = useCallback(
    (repo: any) => {
      if (!repo?.owner || !repo?.name) return;
      try {
        const key = `${repo.owner}/${repo.name}`.toLowerCase();
        const cachedTopics = topicsCacheRef.current.get(key);
        const enrichedRepo =
          Array.isArray(repo.topics) && repo.topics.length > 0
            ? repo
            : cachedTopics?.length
              ? { ...repo, topics: cachedTopics }
              : repo;
        const result = toggleStarredRepo(libraryRoot, enrichedRepo);
        updateState((prev) => setCatalogue(prev, result.entries));
        if (result.starred) {
          showStatus(`★ Starred ${repo.fullName} (saved to Catalogue → Starred)`, 'success');
          if (!enrichedRepo.topics?.length && result.entry) {
            const entryId = result.entry.id;
            const baseTags = result.entry.tags ?? [];
            Promise.resolve()
              .then(() => doFetchRepoTopics({ owner: repo.owner, repo: repo.name }))
              .then((topics) => {
                if (closedRef.current || !Array.isArray(topics) || topics.length === 0) return;
                topicsCacheRef.current.set(key, topics);
                const mergedTags = normalizeTags([...baseTags, ...topics]);
                updateState((prev) =>
                  setCatalogue(prev, updateCatalogueEntry(libraryRoot, entryId, { tags: mergedTags })),
                );
              })
              .catch(() => {
                /* non-fatal */
              });
          }
        } else {
          showStatus(
            result.keptClone
              ? `Unstarred ${repo.fullName} (kept local clone).`
              : `Removed star from ${repo.fullName}.`,
            'info',
          );
        }
      } catch (err: any) {
        showStatus(`Could not star ${repo.fullName}: ${err?.message || err}`, 'error');
      }
    },
    [doFetchRepoTopics, libraryRoot, showStatus, updateState],
  );

  const runAction = useCallback(
    (action: any) => {
      if (!action) return;
      if (action.type === 'quit') {
        quitApp();
        return;
      }
      if (
        topicMoreRef.current &&
        (!stateRef.current.topic?.active || stateRef.current.topic.slug !== topicMoreRef.current.slug)
      ) {
        abortTopicMore();
      }
      switch (action.type) {
        case 'fetch':
          ensureData(action.period, action.force);
          break;
        case 'fetch-more':
          ensureDataMore(action);
          break;
        case 'fetch-more-topic':
          ensureTopicMore(action);
          break;
        case 'fetch-topic':
          ensureTopic(action.slug, action.query ?? action.slug, Boolean(action.force), action.sort);
          break;
        case 'open':
          handleOpenUrl(action.url, action.fullName);
          break;
        case 'toggle-star':
          handleToggleStar(action.repo);
          break;
        case 'download':
        case 'add-repo':
          handleDownload(action.repo);
          break;
        case 'notice':
          showStatus(action.text, action.tone ?? 'info');
          break;
        case 'update': {
          const entry = action.entry;
          const dest = repoDir(libraryRoot, entry.owner, entry.name);
          if (!existsSync(dest)) {
            showStatus(`Folder missing for ${entry.fullName}. Press d to re-download.`, 'error');
            return;
          }
          const result = managerRef.current!.enqueue({ repo: entry, kind: 'update' });
          if (!result.ok) {
            showStatus(result.error || `Could not update ${entry.fullName}.`, 'error');
            return;
          }
          updateState((prev) => setJobs(prev, managerRef.current!.list()));
          showStatus(`Updating ${entry.fullName}…`, 'info');
          break;
        }
        case 'update-all': {
          const targets = Array.isArray(action.entries) ? action.entries : [];
          let queued = 0;
          let skipped = 0;
          for (const entry of targets) {
            const dest = repoDir(libraryRoot, entry.owner, entry.name);
            if (!existsSync(dest)) {
              skipped += 1;
              continue;
            }
            const result = managerRef.current!.enqueue({ repo: entry, kind: 'update' });
            if (result.ok) queued += 1;
            else skipped += 1;
          }
          updateState((prev) => setJobs(prev, managerRef.current!.list()));
          if (queued > 0) {
            showStatus(
              `Queued updates for ${queued} ${queued === 1 ? 'repository' : 'repositories'}${
                skipped > 0 ? ` (${skipped} skipped)` : ''
              } — Tab for queue.`,
              'info',
            );
          } else {
            showStatus('No downloaded repositories could be queued for update.', 'info');
          }
          break;
        }
        case 'remove': {
          const entry = action.entry;
          const busy = stateRef.current.jobs.some(
            (j: any) => j.fullName === entry.fullName && isJobActive(j.status),
          );
          if (busy) {
            showStatus(`Cancel active job for ${entry.fullName} in Downloads first.`, 'error');
            return;
          }
          try {
            const entries = removePackage(libraryRoot, entry);
            updateState((prev) => setCatalogue(prev, entries));
            showStatus(`Removed ${entry.fullName}.`, 'success');
          } catch (err: any) {
            showStatus(`Could not remove ${entry.fullName}: ${err?.message || err}`, 'error');
          }
          break;
        }
        case 'open-folder': {
          const entry = action.entry;
          const dir = repoDir(libraryRoot, entry.owner, entry.name);
          const result = openFolderImpl(dir, {
            exists: existsSync,
            onError: (err: any) => showStatus(`Could not open folder: ${err?.message || err}`, 'error'),
          });
          showStatus(
            result?.ok ? `Opened folder for ${entry.fullName}.` : result?.error || `Folder not found: ${dir}`,
            result?.ok ? 'success' : 'error',
          );
          break;
        }
        case 'set-tags': {
          try {
            const entries = updateCatalogueEntry(libraryRoot, action.id, { tags: action.tags });
            updateState((prev) => setCatalogue(prev, entries));
            showStatus(`Saved tags for ${action.id}.`, 'success');
          } catch (err: any) {
            showStatus(`Could not save tags: ${err?.message || err}`, 'error');
          }
          break;
        }
        case 'refresh-catalogue': {
          try {
            updateState((prev) => setCatalogue(prev, listCatalogue(libraryRoot)));
            showStatus('Reloaded catalogue from disk.', 'info');
          } catch (err: any) {
            showStatus(`Could not reload catalogue: ${err?.message || err}`, 'error');
          }
          break;
        }
        case 'cancel-download':
          handleCancelJob(action.jobId);
          break;
        default:
          break;
      }
    },
    [
      abortTopicMore,
      ensureData,
      ensureDataMore,
      ensureTopic,
      ensureTopicMore,
      handleCancelJob,
      handleDownload,
      handleOpenUrl,
      handleToggleStar,
      libraryRoot,
      openFolderImpl,
      quitApp,
      showStatus,
      updateState,
    ],
  );

  const dispatchKey = useCallback(
    (str: string, key: Record<string, any>) => {
      const prevSort = stateRef.current.catalogueSort;
      const result = handleKey(stateRef.current, str, key);
      stateRef.current = result.state;
      setState(result.state);
      if (result.state.catalogueSort !== prevSort) {
        savePrefs({ catalogueSort: result.state.catalogueSort });
      }
      runAction(result.action);
    },
    [runAction, savePrefs],
  );

  const cyclePreviewMode = useCallback(() => {
    setPreviewMode((curr) => {
      const active = curr === 'auto' ? (width >= WIDE_SPLIT_MIN_WIDTH ? 'split' : 'hidden') : curr;
      if (width < 96) {
        return active === 'hidden' ? 'full' : 'hidden';
      }
      if (active === 'split') return 'full';
      if (active === 'full') return 'hidden';
      return 'split';
    });
  }, [width]);

  const cycleImageProtocol = useCallback(() => {
    setImageProtocol((curr) => {
      const idx = IMAGE_PROTOCOL_CYCLE.indexOf(curr);
      const next = IMAGE_PROTOCOL_CYCLE[(idx + 1) % IMAGE_PROTOCOL_CYCLE.length];
      savePrefs({ imageProtocol: next });
      showStatus(`Image rendering: ${next}`, 'info');
      return next;
    });
  }, [savePrefs, showStatus]);

  // Global keyboard handler
  const isTextPromptOpen = Boolean(
    state.prompt && ['tags', 'filter', 'add', 'topic'].includes(state.prompt.type),
  );

  useKeyboard((e) => {
    const { str, key } = keyEventToReadline(e);

    // Ctrl+C always quits cleanly
    if (key.ctrl && key.name === 'c') {
      quitApp();
      return;
    }

    // Native <input> handles text prompt editing; only intercept Esc here.
    if (isTextPromptOpen) {
      if (key.name === 'escape') {
        dispatchKey('', { name: 'escape' });
      }
      return;
    }

    // Help modal shortcuts
    if (stateRef.current.helpOpen) {
      if (key.name === 'escape' || str === '?' || str === 'q') {
        updateState((prev) => ({ ...prev, helpOpen: false }));
      }
      return;
    }

    // Confirm modal uses existing reducer (y/n/arrows/Enter/Esc)
    if (stateRef.current.prompt) {
      dispatchKey(str, key);
      return;
    }

    // Ctrl+D or Shift+D opens the download-from-URL prompt from any view.
    if (
      (key.ctrl && String(key.name || '').toLowerCase() === 'd') ||
      str === 'D' ||
      (key.shift && String(key.name || '').toLowerCase() === 'd')
    ) {
      openDownloadPrompt();
      return;
    }

    // OpenTUI QoL shortcuts (available from both list and readme panes)
    if (str === 'p') {
      cyclePreviewMode();
      return;
    }
    if (str === 'i') {
      cycleImageProtocol();
      return;
    }
    if (str === 'c') {
      handleCopyUrl();
      return;
    }
    if (str === 'C') {
      handleCopyClone();
      return;
    }
    if (str === ' ' || key.name === 'space') {
      if (view !== 'downloads') {
        if (!showPreview) {
          setPreviewMode('split');
          setFocusPane('readme');
        } else {
          setFocusPane((p) => (p === 'list' ? 'readme' : 'list'));
        }
      }
      return;
    }

    // When README pane is focused, support Vim j/k/g/G scrolling alongside native ScrollBox keys.
    if (focusPane === 'readme' && showPreview) {
      if (key.name === 'escape') {
        if (effectivePreview === 'full') setPreviewMode('split');
        setFocusPane('list');
        return;
      }
      if (str === 'j') {
        readmeScrollRef.current?.scrollBy(3);
        return;
      }
      if (str === 'k') {
        readmeScrollRef.current?.scrollBy(-3);
        return;
      }
      if (str === 'g') {
        readmeScrollRef.current?.scrollTo(0);
        return;
      }
      if (str === 'G') {
        readmeScrollRef.current?.scrollTo(999999);
        return;
      }
      if (['up', 'down', 'pageup', 'pagedown', 'home', 'end'].includes(key.name)) {
        return;
      }
      // Forward action keys (q, ?, Tab, Enter, d, s, /, r, t, 1-3, D) to the reducer.
      if (
        ['q', '?', 'd', 'D', 's', '/', 'r', 't', '1', '2', '3'].includes(str) ||
        ['tab', 'return'].includes(key.name)
      ) {
        dispatchKey(str, key);
      }
      return;
    }

    dispatchKey(str, key);
  });

  // Footer summaries
  const activeJobs = jobs.filter((j) => isJobActive(j.status));
  const primaryJob = jobs.find((j) => isJobRunning(j.status)) ?? jobs.find((j) => j.status === 'queued');
  const activeJobLabel = primaryJob
    ? `${primaryJob.kind === 'update' ? 'Updating' : 'Downloading'} ${primaryJob.fullName}${
        primaryJob.percent != null ? ` ${primaryJob.percent}%` : ''
      }`
    : '';

  const loadingLabel =
    view === 'trending' && trendingEntry.loading
      ? `Loading ${topicActive ? `#${state.topic.slug}` : PERIOD_META[state.period as keyof typeof PERIOD_META]?.label?.toLowerCase() ?? state.period}…`
      : view === 'trending' && trendingEntry.loadingMore
        ? 'Loading more repositories…'
        : '';

  const errorLabel =
    view === 'trending' && trendingItems.length > 0 && (trendingEntry.error || trendingEntry.moreError)
      ? `${trendingEntry.error || trendingEntry.moreError} (r to retry)`
      : '';

  const pages = Math.max(1, Math.ceil(trendingItems.length / PAGE_SIZE));
  const currentPage = Math.min(pages, Math.floor(trendingSelected / PAGE_SIZE) + 1);
  const rightSummary =
    view === 'trending'
      ? trendingItems.length > 0
        ? `${trendingSelected + 1}/${trendingItems.length} · p.${currentPage}/${pages}${
            trendingEntry.exhausted ? '' : '+'
          }`
        : '0 repos'
      : view === 'catalogue'
        ? `${catalogueItems.length} of ${state.catalogue?.length ?? 0} pkgs`
        : `${jobs.length} jobs`;

  const clonedIds = useMemo(
    () =>
      new Set<string>(
        (state.catalogue ?? [])
          .filter((entry: any) => isDownloadedEntry(entry) && entry?.available !== false)
          .map((entry: any) => String(entry?.fullName || entry?.id || '').toLowerCase())
          .filter(Boolean),
      ),
    [state.catalogue],
  );
  const starredIds = useMemo(
    () =>
      new Set<string>(
        (state.catalogue ?? [])
          .filter((entry: any) => Boolean(entry?.starred))
          .map((entry: any) => String(entry?.fullName || entry?.id || '').toLowerCase())
          .filter(Boolean),
      ),
    [state.catalogue],
  );
  const downloadedCount = useMemo(
    () => (state.catalogue ?? []).filter((entry: any) => isDownloadedEntry(entry)).length,
    [state.catalogue],
  );
  const starredCount = starredIds.size;
  const catalogueTab: 'downloaded' | 'starred' =
    state.catalogueTab === 'starred' ? 'starred' : 'downloaded';

  const selectedKey = selectedRepo ? String(selectedRepo.fullName || '').toLowerCase() : '';
  const selectedIsCloned = selectedKey ? clonedIds.has(selectedKey) : false;
  const selectedIsStarred = selectedKey ? starredIds.has(selectedKey) : false;

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={THEME.bg}>
      <Header
        view={view}
        period={state.period}
        topic={state.topic}
        catalogueQuery={state.catalogueQuery}
        catalogueSort={state.catalogueSort}
        catalogueTab={catalogueTab}
        downloadedCount={downloadedCount}
        starredCount={starredCount}
        activeJobCount={activeJobs.length}
        width={width}
        onSelectView={(nextView) => {
          updateState((prev) => ({ ...prev, view: nextView }));
          if (nextView === 'trending') ensureData(stateRef.current.period, false);
        }}
        onSelectPeriod={(nextPeriod) => {
          updateState((prev) => ({
            ...prev,
            view: 'trending',
            period: nextPeriod,
            selected: 0,
            topic: { ...prev.topic, active: false },
          }));
          ensureData(nextPeriod, false);
        }}
        onSelectTopicSort={(nextSort) => {
          const t = stateRef.current.topic;
          if (!t?.active || !t.slug) return;
          ensureTopic(t.slug, t.query || t.slug, true, nextSort);
        }}
        onSelectCatalogueTab={(nextTab) => {
          updateState((prev) => ({
            ...prev,
            catalogueTab: nextTab,
            catalogueSelected: 0,
          }));
        }}
        onClearTopic={() => dispatchKey('', { name: 'escape' })}
      />

      {/* Main workspace: List + Optional README Split Pane */}
      <box flexDirection="row" flexGrow={1} width="100%" gap={0}>
        {showList && (
          <box
            flexDirection="column"
            width={showPreview ? '42%' : '100%'}
            height="100%"
          >
            <RepoList
              view={view}
              focused={focusPane === 'list'}
              hasSplitRight={showPreview}
              clonedIds={clonedIds}
              starredIds={starredIds}
              trendingItems={trendingItems}
              trendingSelected={trendingSelected}
              trendingLoading={Boolean(trendingEntry.loading || trendingEntry.fetchedAt == null)}
              trendingLoadingMore={Boolean(trendingEntry.loadingMore)}
              trendingError={trendingEntry.error ?? null}
              trendingExhausted={Boolean(trendingEntry.exhausted)}
              topic={state.topic}
              catalogueTab={catalogueTab}
              catalogueTotal={state.catalogue?.length ?? 0}
              catalogueItems={catalogueItems}
              catalogueSelected={catalogueSelected}
              catalogueQuery={state.catalogueQuery ?? ''}
              libraryDir={libraryRoot}
              jobs={jobs}
              downloadsSelected={downloadsSelected}
              spinnerFrame={spinnerFrame}
              onFocus={() => setFocusPane('list')}
              onSelectIndex={(idx) => {
                updateState((prev) => {
                  if (prev.view === 'catalogue') return { ...prev, catalogueSelected: idx };
                  if (prev.view === 'downloads') return { ...prev, downloadsSelected: idx };
                  return { ...prev, selected: idx };
                });
              }}
              onActivateIndex={(idx) => {
                updateState((prev) => {
                  if (prev.view === 'catalogue') return { ...prev, catalogueSelected: idx };
                  if (prev.view === 'downloads') return { ...prev, downloadsSelected: idx };
                  return { ...prev, selected: idx };
                });
                setTimeout(() => dispatchKey('', { name: 'return' }), 0);
              }}
              onLoadMore={triggerLoadMore}
              onCancelJob={handleCancelJob}
            />
          </box>
        )}

        {showPreview && (
          <box
            flexDirection="column"
            width={showList ? '58%' : '100%'}
            height="100%"
          >
            <ReadmePane
              repo={selectedRepo}
              readme={readme}
              syntaxStyle={syntaxStyle}
              focused={focusPane === 'readme'}
              imageProtocol={imageProtocol}
              spinnerFrame={spinnerFrame}
              isFullScreen={effectivePreview === 'full'}
              isCloned={selectedIsCloned}
              isStarred={selectedIsStarred}
              topics={selectedTopics}
              scrollBoxRef={readmeScrollRef}
              onFocus={() => setFocusPane('readme')}
              onToggleImages={cycleImageProtocol}
              onCyclePreviewMode={cyclePreviewMode}
              onOpenUrl={handleOpenUrl}
              onCopyUrl={handleCopyUrl}
              onDownload={() => dispatchKey('d', { name: 'd' })}
              onToggleStar={() => selectedRepo && handleToggleStar(selectedRepo)}
              onSelectTopic={(slug) => {
                updateState((prev) => ({ ...prev, view: 'trending' }));
                ensureTopic(slug, slug, false);
              }}
            />
          </box>
        )}
      </box>

      <Footer
        view={view}
        focusPane={focusPane}
        browser={state.browser}
        status={state.status}
        loadingLabel={loadingLabel}
        errorLabel={errorLabel}
        activeJobLabel={activeJobLabel}
        rightSummary={rightSummary}
        fetchedAt={view === 'trending' ? (trendingEntry.fetchedAt ?? null) : null}
        spinnerFrame={spinnerFrame}
        imageProtocol={imageProtocol}
        showPreview={showPreview}
        onToggleHelp={() => updateState((prev) => ({ ...prev, helpOpen: !prev.helpOpen }))}
      />

      {/* Modals */}
      {state.prompt && (state.prompt.type === 'download' || state.prompt.type === 'remove') && (
        <ConfirmModal
          prompt={state.prompt}
          libraryDir={libraryRoot}
          onConfirm={() => dispatchKey('y', { name: 'y' })}
          onCancel={() => dispatchKey('n', { name: 'n' })}
        />
      )}

      {isTextPromptOpen && (
        <TextPromptModal
          prompt={state.prompt}
          state={state}
          onChange={(nextValue) => {
            updateState((prev) => {
              if (!prev.prompt) return prev;
              // The native <input> emits "input" when its value prop is updated
              // programmatically (for example when clipboard text arrives).
              // Keep the selected/loading flags in that case.
              if (nextValue === String(prev.prompt.value ?? '')) return prev;
              const next: any = {
                ...prev,
                prompt: {
                  ...prev.prompt,
                  value: nextValue,
                  error: null,
                  selected: false,
                  clipboardLoading: false,
                },
              };
              if (prev.prompt.type === 'filter') {
                next.catalogueQuery = nextValue;
                next.catalogueSelected = 0;
              }
              return next;
            });
          }}
          onSubmit={(submittedValue) => {
            updateState((prev) =>
              prev.prompt ? { ...prev, prompt: { ...prev.prompt, value: submittedValue } } : prev,
            );
            dispatchKey('', { name: 'return' });
          }}
          onCancel={() => dispatchKey('', { name: 'escape' })}
        />
      )}

      {state.helpOpen && (
        <HelpModal onClose={() => updateState((prev) => ({ ...prev, helpOpen: false }))} />
      )}
    </box>
  );
}
