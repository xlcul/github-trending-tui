/**
 * Interactive terminal loop: wires stdin/stdout, timers, fetching, the local
 * catalogue and the git download queue to the pure reducer (state.js) and
 * renderer (ui.js).
 */

import readline from 'node:readline';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { fetchTrending } from './trending.js';
import { openUrl, openFolderInExplorer } from './browser.js';
import {
  resolveLibraryDir,
  listCatalogue,
  makeCatalogueEntry,
  addCatalogueEntry,
  touchCatalogueEntry,
  updateCatalogueEntry,
  removePackage,
  repoDir,
} from './library.js';
import { createDownloadManager, isJobActive, isJobRunning } from './downloads.js';
import {
  createState,
  handleKey,
  fetchStarted,
  fetchSucceeded,
  fetchFailed,
  isCacheFresh,
  setStatus,
  clearStatus,
  setCatalogue,
  setJobs,
  STATUS_TTL_MS,
} from './state.js';
import { renderApp, SPINNER_FRAMES } from './ui.js';

const ALT_SCREEN_ON = '\x1b[?1049h';
const ALT_SCREEN_OFF = '\x1b[?1049l';
const HIDE_CURSOR = '\x1b[?25l';
const SHOW_CURSOR = '\x1b[?25h';
const DISABLE_WRAP = '\x1b[?7l';
const ENABLE_WRAP = '\x1b[?7h';
const SYNC_BEGIN = '\x1b[?2026h';
const SYNC_END = '\x1b[?2026l';
const RESTORE = `\x1b[0m${SHOW_CURSOR}${ENABLE_WRAP}${SYNC_END}${ALT_SCREEN_OFF}`;

/**
 * Run the interactive TUI. Resolves when the user quits.
 *
 * @param {object} [options]
 * @param {'daily'|'weekly'|'monthly'} [options.period]
 * @param {'zen'|'default'} [options.browser]
 * @param {string} [options.zenPath]
 * @param {string} [options.libraryDir]   where packages are cloned (default ~/Projects/github)
 * @param {string} [options.gitPath]
 * @param {Function} [options.spawnImpl]  injection point for git processes (tests)
 * @param {NodeJS.ReadStream} [options.stdin]
 * @param {NodeJS.WriteStream} [options.stdout]
 * @param {(since: string, ctx: { signal: AbortSignal }) => Promise<{items: object[], fetchedAt: number}>} [options.fetchImpl]
 * @param {typeof openUrl} [options.openUrlImpl]
 * @param {typeof openFolderInExplorer} [options.openFolderImpl]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {boolean} [options.color]
 */
export function runTui({
  period = 'daily',
  browser = 'zen',
  zenPath,
  libraryDir,
  gitPath = 'git',
  spawnImpl,
  stdin = process.stdin,
  stdout = process.stdout,
  fetchImpl,
  openUrlImpl = openUrl,
  openFolderImpl = openFolderInExplorer,
  env = process.env,
  color,
} = {}) {
  const noColor = env.NO_COLOR !== undefined && env.NO_COLOR !== '';
  const useColor = color ?? (!noColor && env.TERM !== 'dumb');
  const doFetch =
    fetchImpl ?? ((since, { signal }) => fetchTrending({ since, signal }));
  const libraryRoot = path.resolve(libraryDir || resolveLibraryDir({ env }));

  let initialCatalogue = [];
  try {
    initialCatalogue = listCatalogue(libraryRoot);
  } catch {
    initialCatalogue = [];
  }

  let state = createState({
    period,
    browser,
    libraryDir: libraryRoot,
    catalogue: initialCatalogue,
  });
  let spinnerFrame = 0;
  let spinnerTimer = null;
  let statusTimer = null;
  let closed = false;
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });
  const inFlight = new Map(); // period -> AbortController

  function dimensions() {
    return {
      width: stdout.columns || 100,
      height: stdout.rows || 30,
    };
  }

  function draw() {
    if (closed) return;
    const { width, height } = dimensions();
    const frame = renderApp({
      state,
      width,
      height,
      spinnerFrame,
      color: useColor,
    });
    const lines = frame.split('\r\n');
    const out =
      SYNC_BEGIN +
      '\x1b[H' +
      lines.map((line) => line + '\x1b[K').join('\r\n') +
      '\x1b[J' +
      SYNC_END;
    stdout.write(out);
  }

  function showStatus(text, tone = 'info') {
    if (closed) return;
    state = setStatus(state, text, tone);
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusTimer = null;
      if (closed) return;
      state = clearStatus(state);
      draw();
    }, STATUS_TTL_MS);
    statusTimer.unref?.();
    draw();
  }

  const manager = createDownloadManager({
    libraryDir: libraryRoot,
    ...(spawnImpl ? { spawnImpl } : {}),
    gitPath,
    onChange: () => {
      if (closed) return;
      state = setJobs(state, manager.list());
      draw();
    },
    onFinish: (job) => {
      if (closed) return;
      handleJobFinished(job);
    },
  });

  /* ---------------------------------------------------------------------- */
  /* Trending data                                                          */
  /* ---------------------------------------------------------------------- */

  function ensureData(periodId, force = false) {
    if (closed || inFlight.has(periodId)) return;
    const entry = state.cache[periodId];
    if (!force && isCacheFresh(entry)) return;

    state = fetchStarted(state, periodId);
    const controller = new AbortController();
    inFlight.set(periodId, controller);
    draw();

    Promise.resolve()
      .then(() => doFetch(periodId, { signal: controller.signal }))
      .then((result) => {
        if (closed || inFlight.get(periodId) !== controller) return;
        inFlight.delete(periodId);
        state = fetchSucceeded(state, periodId, result);
        draw();
      })
      .catch((err) => {
        if (closed || inFlight.get(periodId) !== controller) return;
        inFlight.delete(periodId);
        if (closed) return;
        const message =
          err?.name === 'AbortError'
            ? 'The request was cancelled.'
            : err?.message || String(err);
        state = fetchFailed(state, periodId, message);
        draw();
      });
  }

  /* ---------------------------------------------------------------------- */
  /* Actions                                                                */
  /* ---------------------------------------------------------------------- */

  function handleOpen(action) {
    const isZen = state.browser === 'zen';
    const result = openUrlImpl(action.url, {
      browser: state.browser,
      zenPath,
      onError: (err) => {
        if (closed) return;
        showStatus(
          `Could not open ${action.fullName}: ${err?.message || String(err)}`,
          'error',
        );
      },
    });

    if (result?.ok) {
      showStatus(
        isZen
          ? `Opened ${action.fullName} in Little Zen`
          : `Opened ${action.fullName} in your default browser`,
        'success',
      );
    } else {
      showStatus(result?.error || 'Could not open the repository URL.', 'error');
    }
  }

  function handleDownload(action) {
    const repo = action.repo;
    const dest = repoDir(libraryRoot, repo.owner, repo.name);
    const existing = state.catalogue.find((entry) => entry.id === repo.fullName);
    if (existing && existsSync(dest)) {
      showStatus(`${repo.fullName} is already in your catalogue.`, 'info');
      return;
    }

    const result = manager.enqueue({ repo, kind: 'download' });
    if (!result.ok) {
      showStatus(result.error || `Could not start downloading ${repo.fullName}.`, 'error');
      return;
    }
    state = setJobs(state, manager.list());
    showStatus(
      result.job.status === 'queued'
        ? `Queued ${repo.fullName} for download.`
        : `Started downloading ${repo.fullName}…`,
      'info',
    );
  }

  function handleUpdate(action) {
    const entry = action.entry;
    const dest = repoDir(libraryRoot, entry.owner, entry.name);
    if (!existsSync(dest)) {
      try {
        state = setCatalogue(state, listCatalogue(libraryRoot));
      } catch {
        /* ignore */
      }
      showStatus(
        `The folder for ${entry.fullName} is missing. Download it again from Trending.`,
        'error',
      );
      return;
    }
    const result = manager.enqueue({
      repo: {
        owner: entry.owner,
        name: entry.name,
        fullName: entry.fullName,
        url: entry.url,
      },
      kind: 'update',
    });
    if (!result.ok) {
      showStatus(result.error || `Could not update ${entry.fullName}.`, 'error');
      return;
    }
    state = setJobs(state, manager.list());
    showStatus(
      result.job.status === 'queued'
        ? `Queued update for ${entry.fullName}.`
        : `Updating ${entry.fullName}…`,
      'info',
    );
  }

  function handleRemove(action) {
    const entry = action.entry;
    const busy = state.jobs.some(
      (job) => job.fullName === entry.fullName && isJobActive(job.status),
    );
    if (busy) {
      showStatus(
        `Cannot remove ${entry.fullName} while a download or update is in progress. Cancel it in Downloads (Shift+D) first.`,
        'error',
      );
      return;
    }
    try {
      const entries = removePackage(libraryRoot, entry);
      state = setCatalogue(state, entries);
      showStatus(
        entry.available === false
          ? `Removed ${entry.fullName} from the catalogue.`
          : `Removed ${entry.fullName} from the catalogue and deleted its folder.`,
        'success',
      );
    } catch (err) {
      showStatus(`Could not remove ${entry.fullName}: ${err?.message || String(err)}`, 'error');
    }
  }

  function handleOpenFolder(action) {
    const entry = action.entry;
    const dir = repoDir(libraryRoot, entry.owner, entry.name);
    const result = openFolderImpl(dir, {
      exists: existsSync,
      onError: (err) => {
        if (closed) return;
        showStatus(`Could not open the folder for ${entry.fullName}: ${err?.message || String(err)}`, 'error');
      },
    });
    if (result?.ok) {
      showStatus(`Opened the folder for ${entry.fullName}.`, 'success');
    } else {
      showStatus(
        existsSync(dir)
          ? result?.error || `Could not open the folder for ${entry.fullName}.`
          : `Folder not found: ${dir}`,
        'error',
      );
    }
  }

  function handleSetTags(action) {
    try {
      const entries = updateCatalogueEntry(libraryRoot, action.id, { tags: action.tags });
      state = setCatalogue(state, entries);
      showStatus(
        action.tags.length > 0
          ? `Saved tags for ${action.id}: ${action.tags.join(', ')}`
          : `Cleared tags for ${action.id}.`,
        'success',
      );
    } catch (err) {
      showStatus(`Could not save tags for ${action.id}: ${err?.message || String(err)}`, 'error');
    }
  }

  function handleRefreshCatalogue() {
    try {
      state = setCatalogue(state, listCatalogue(libraryRoot));
      showStatus('Reloaded the catalogue from disk.', 'info');
    } catch (err) {
      showStatus(`Could not reload the catalogue: ${err?.message || String(err)}`, 'error');
    }
  }

  function handleCancelDownload(action) {
    const result = manager.cancel(action.jobId);
    if (!result.ok) {
      showStatus(result.error || 'Could not cancel that job.', 'error');
      return;
    }
    state = setJobs(state, manager.list());
    if (result.job) {
      showStatus(
        result.cancelling
          ? `Cancelling ${result.job.fullName}…`
          : `Cancelled ${result.job.fullName}.`,
        'info',
      );
    }
  }

  function handleJobFinished(job) {
    if (job.status === 'done') {
      if (job.kind === 'download') {
        try {
          const entry = makeCatalogueEntry(job.repo, { now: job.finishedAt ?? Date.now() });
          state = setCatalogue(state, addCatalogueEntry(libraryRoot, entry));
          showStatus(`Downloaded ${job.fullName} into ${libraryRoot}`, 'success');
        } catch (err) {
          showStatus(
            `Downloaded ${job.fullName}, but the catalogue could not be saved: ${err?.message || String(err)}`,
            'error',
          );
        }
      } else {
        try {
          state = setCatalogue(
            state,
            touchCatalogueEntry(libraryRoot, job.fullName, {
              updatedAt: job.finishedAt ?? Date.now(),
            }),
          );
          showStatus(`Updated ${job.fullName}.`, 'success');
        } catch (err) {
          showStatus(
            `Updated ${job.fullName}, but the catalogue could not be saved: ${err?.message || String(err)}`,
            'error',
          );
        }
      }
    } else if (job.status === 'failed') {
      showStatus(
        `${job.kind === 'update' ? 'Update' : 'Download'} failed for ${job.fullName}: ${job.error || 'git failed'}`,
        'error',
      );
    } else if (job.status === 'cancelled') {
      showStatus(
        `${job.kind === 'update' ? 'Update' : 'Download'} cancelled for ${job.fullName}.`,
        'info',
      );
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Input and lifecycle                                                    */
  /* ---------------------------------------------------------------------- */

  function onKeypress(str, key = {}) {
    if (closed) return;
    const result = handleKey(state, str, key);
    state = result.state;
    const action = result.action;

    if (action?.type === 'quit') {
      shutdown();
      return;
    }
    switch (action?.type) {
      case 'fetch':
        ensureData(action.period, action.force);
        break;
      case 'open':
        handleOpen(action);
        break;
      case 'download':
        handleDownload(action);
        break;
      case 'update':
        handleUpdate(action);
        break;
      case 'remove':
        handleRemove(action);
        break;
      case 'open-folder':
        handleOpenFolder(action);
        break;
      case 'set-tags':
        handleSetTags(action);
        break;
      case 'refresh-catalogue':
        handleRefreshCatalogue();
        break;
      case 'cancel-download':
        handleCancelDownload(action);
        break;
      default:
        break;
    }
    draw();
  }

  function restoreTerminal() {
    try {
      if (stdin.isTTY && typeof stdin.setRawMode === 'function') {
        stdin.setRawMode(false);
      }
    } catch {
      /* ignore */
    }
    try {
      stdin.pause?.();
    } catch {
      /* ignore */
    }
    try {
      stdout.write(RESTORE);
    } catch {
      /* ignore */
    }
  }

  function onProcessExit() {
    if (!closed) {
      closed = true;
      restoreTerminal();
    }
  }

  function shutdown() {
    if (closed) return;
    closed = true;
    if (spinnerTimer) clearInterval(spinnerTimer);
    if (statusTimer) clearTimeout(statusTimer);
    for (const controller of inFlight.values()) {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }
    inFlight.clear();
    try {
      manager.dispose();
    } catch {
      /* ignore */
    }

    stdin.off?.('keypress', onKeypress);
    stdout.off?.('resize', draw);
    process.off?.('SIGINT', shutdown);
    process.off?.('SIGTERM', shutdown);
    process.off?.('exit', onProcessExit);

    restoreTerminal();
    resolveDone?.();
  }

  // ---- Start ---------------------------------------------------------------
  readline.emitKeypressEvents(stdin);
  if (stdin.isTTY && typeof stdin.setRawMode === 'function') stdin.setRawMode(true);
  stdin.resume();
  stdin.on('keypress', onKeypress);
  stdout.on('resize', draw);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', onProcessExit);

  stdout.write(`${ALT_SCREEN_ON}${HIDE_CURSOR}${DISABLE_WRAP}\x1b[2J\x1b[H`);

  spinnerTimer = setInterval(() => {
    if (closed) return;
    const anyLoading = Object.values(state.cache).some((entry) => entry.loading);
    const anyRunning = state.jobs.some((job) => isJobRunning(job.status));
    if (!anyLoading && !anyRunning) return;
    spinnerFrame = (spinnerFrame + 1) % SPINNER_FRAMES.length;
    draw();
  }, 90);
  spinnerTimer.unref?.();

  draw();
  ensureData(state.period, false);

  return done;
}
