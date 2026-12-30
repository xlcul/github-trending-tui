import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { runTui } from '../src/app.js';
import { PAGE_SIZE } from '../src/state.js';
import { maxHelpScroll } from '../src/ui.js';
import {
  MANIFEST_FILE,
  listCatalogue,
  makeCatalogueEntry,
  repoDir,
  writeManifest,
} from '../src/library.js';

class FakeInput extends EventEmitter {
  constructor() {
    super();
    this.isTTY = true;
    this.isRaw = false;
    this.paused = false;
  }

  setRawMode(value) {
    this.isRaw = value;
    return this;
  }

  resume() {
    this.paused = false;
    return this;
  }

  pause() {
    this.paused = true;
    return this;
  }
}

class FakeOutput extends EventEmitter {
  constructor(columns = 100, rows = 30) {
    super();
    this.columns = columns;
    this.rows = rows;
    this.isTTY = true;
    this.chunks = [];
  }

  write(chunk) {
    this.chunks.push(String(chunk));
    return true;
  }

  get last() {
    return this.chunks.at(-1) ?? '';
  }

  get all() {
    return this.chunks.join('');
  }
}

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const stripAnsi = (text) => String(text).replace(ANSI_RE, '');

const flush = () => new Promise((resolve) => setImmediate(resolve));

function itemsFor(period, count) {
  return Array.from({ length: count }, (_, index) => ({
    rank: index + 1,
    owner: 'owner',
    name: `${period}-${index + 1}`,
    fullName: `owner/${period}-${index + 1}`,
    url: `https://github.com/owner/${period}-${index + 1}`,
    description: `A ${period} repository number ${index + 1}.`,
    language: 'TypeScript',
    languageColor: '#3178c6',
    stars: 1000 + index,
    forks: 10 + index,
    periodStars: 50 + index,
    periodWord: period === 'daily' ? 'today' : period === 'weekly' ? 'this week' : 'this month',
  }));
}

function makeHarness({
  fetchImpl,
  fetchMoreImpl,
  fetchTopicImpl,
  openUrlImpl,
  openFolderImpl,
  readClipboardImpl,
  spawnImpl,
  libraryDir,
  period = 'daily',
  browser = 'zen',
  zenPath,
  columns = 100,
  rows = 30,
  env = {},
} = {}) {
  const stdin = new FakeInput();
  const stdout = new FakeOutput(columns, rows);
  const fetchCalls = [];
  const fetchMoreCalls = [];
  const topicCalls = [];
  const openCalls = [];
  const openFolderCalls = [];
  const ownsLibrary = !libraryDir;
  const libDir = libraryDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ghtrend-app-'));

  const fetchFn =
    fetchImpl ??
    (async (since) => ({
      items: itemsFor(since, 3),
      fetchedAt: Date.now(),
    }));
  const openFn =
    openUrlImpl ??
    ((url, options) => {
      return { ok: true, command: 'zen.exe', args: ['-url', url] };
    });
  const openFolderFn =
    openFolderImpl ??
    ((dir) =>
      fs.existsSync(dir)
        ? { ok: true }
        : { ok: false, error: `Folder not found: ${dir}` });

  const done = runTui({
    period,
    browser,
    zenPath,
    libraryDir: libDir,
    ...(readClipboardImpl ? { readClipboardImpl } : {}),
    ...(spawnImpl ? { spawnImpl } : {}),
    stdin,
    stdout,
    env,
    color: false,
    fetchImpl: (since, ctx) => {
      fetchCalls.push(since);
      return fetchFn(since, ctx);
    },
    fetchMoreImpl: (since, ctx) => {
      fetchMoreCalls.push({
        since,
        languages: [...(ctx.languages ?? [])],
        exclude: [...(ctx.exclude ?? [])],
        signal: ctx.signal,
      });
      return fetchMoreImpl
        ? fetchMoreImpl(since, ctx)
        : Promise.resolve({ items: [], languages: ctx.languages ?? [], exhausted: true });
    },
    fetchTopicImpl: (slug, ctx) => {
      topicCalls.push({ slug, page: ctx.page ?? 1, signal: ctx.signal });
      return fetchTopicImpl
        ? fetchTopicImpl(slug, ctx)
        : Promise.resolve({ items: [], fetchedAt: Date.now(), page: ctx.page ?? 1, exhausted: true });
    },
    openUrlImpl: (url, options) => {
      openCalls.push({ url, options });
      return openFn(url, options);
    },
    openFolderImpl: (dir, options) => {
      openFolderCalls.push({ dir, options });
      return openFolderFn(dir, options);
    },
  });
  if (ownsLibrary) {
    done.then(
      () => fs.rmSync(libDir, { recursive: true, force: true }),
      () => {},
    );
  }

  return {
    stdin,
    stdout,
    done,
    fetchCalls,
    fetchMoreCalls,
    topicCalls,
    openCalls,
    openFolderCalls,
    libraryDir: libDir,
  };
}

function makeFakeGit() {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      queueMicrotask(() => child.emit('close', null, 'SIGTERM'));
    };
    calls.push({ command, args, options, child });
    return child;
  };
  const finish = (call, code = 0) => {
    if (code === 0 && call.args[0] === 'clone') {
      fs.mkdirSync(call.args.at(-1), { recursive: true });
    }
    call.child.emit('close', code, null);
  };
  return { spawnImpl, calls, finish };
}

const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 0));

function tempLibrary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghtrend-app-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function lastPlain(h) {
  return stripAnsi(h.stdout.last);
}

function readManifestFile(libraryDir) {
  return JSON.parse(fs.readFileSync(path.join(libraryDir, MANIFEST_FILE), 'utf8'));
}

function seedCatalogue(libraryDir, repos) {
  const entries = repos.map((repo) => makeCatalogueEntry(repo, { now: 111 }));
  fs.mkdirSync(libraryDir, { recursive: true });
  writeManifest(libraryDir, { version: 1, repos: entries });
  for (const entry of entries) {
    fs.mkdirSync(repoDir(libraryDir, entry.owner, entry.name), { recursive: true });
  }
  return listCatalogue(libraryDir);
}

/** Write raw manifest entries (custom tags/dates) and create their folders. */
function seedRaw(libraryDir, repos) {
  fs.mkdirSync(libraryDir, { recursive: true });
  writeManifest(libraryDir, { version: 1, repos });
  for (const repo of repos) {
    if (repo.available !== false) {
      fs.mkdirSync(repoDir(libraryDir, repo.owner, repo.name), { recursive: true });
    }
  }
  return listCatalogue(libraryDir);
}

function typeText(h, text) {
  for (const ch of text) {
    h.stdin.emit('keypress', ch, { name: ch === ' ' ? 'space' : ch });
  }
}

function topicItemsFor(slug, count, offset = 0) {
  return Array.from({ length: count }, (_, index) => {
    const n = offset + index + 1;
    return {
      rank: n,
      owner: 'topic',
      name: `${slug}-${n}`,
      fullName: `topic/${slug}-${n}`,
      url: `https://github.com/topic/${slug}-${n}`,
      description: `A ${slug} topic repository number ${n}.`,
      language: 'TypeScript',
      languageColor: '#3178c6',
      stars: 5000 + n,
      forks: null,
      periodStars: null,
      periodWord: 'stars',
      topic: slug,
    };
  });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function extraItems(count, offset = 0) {
  return Array.from({ length: count }, (_, index) => {
    const n = offset + index + 1;
    return {
      rank: n,
      owner: 'extra',
      name: `repo-${n}`,
      fullName: `extra/repo-${n}`,
      url: `https://github.com/extra/repo-${n}`,
      description: `Extra repository number ${n}.`,
      language: 'Python',
      languageColor: '#3572A5',
      stars: 10 + n,
      forks: 1,
      periodStars: 20 + n,
      periodWord: 'today',
    };
  });
}

test('runTui loads the first period, renders it and restores the terminal on quit', async () => {
  const h = makeHarness();

  assert.match(h.stdout.all, /\x1b\[\?1049h/, 'enters the alternate screen');
  assert.match(h.stdout.all, /\x1b\[\?25l/, 'hides the cursor');
  assert.equal(h.stdin.isRaw, true, 'enables raw mode');

  await flush();

  assert.deepEqual(h.fetchCalls, ['daily']);
  assert.equal(h.stdout.rows, 30);
  let plain = stripAnsi(h.stdout.last);
  assert.ok(plain.includes('owner/daily-1'));
  assert.ok(plain.includes('owner/daily-3'));
  assert.ok(plain.includes('A daily repository number 1.'));
  assert.ok(plain.includes('https://github.com/owner/daily-1'));
  assert.ok(plain.includes('Enter Little Zen'));
  assert.ok(plain.includes('1–3 of 3 · p.1/1'));

  // Move the selection down one item.
  h.stdin.emit('keypress', 'j', { name: 'j' });
  plain = stripAnsi(h.stdout.last);
  const selectedLine = plain.split('\r\n').find((line) => line.startsWith('▌'));
  assert.match(selectedLine, /2\s+owner\/daily-2/);

  // Quit.
  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
  assert.equal(h.stdin.isRaw, false, 'raw mode is disabled');
  assert.equal(h.stdin.paused, true, 'stdin is paused');
  assert.match(h.stdout.last, /\x1b\[\?1049l/, 'leaves the alternate screen');
  assert.match(h.stdout.last, /\x1b\[\?25h/, 'shows the cursor again');
  assert.match(h.stdout.last, /\x1b\[\?7h/, 're-enables line wrapping');
});

test('runTui switches time periods, caches results and opens links in Little Zen', async () => {
  const opened = [];
  const h = makeHarness({
    zenPath: 'D:\\Zen\\zen.exe',
    openUrlImpl: (url, options) => {
      opened.push(url);
      return { ok: true, command: options.zenPath, args: ['-url', url] };
    },
  });

  await flush();
  assert.deepEqual(h.fetchCalls, ['daily']);

  // 2 = weekly.
  h.stdin.emit('keypress', '2', { name: '2' });
  await flush();
  assert.deepEqual(h.fetchCalls, ['daily', 'weekly']);
  let plain = stripAnsi(h.stdout.last);
  assert.ok(plain.includes('owner/weekly-1'));
  assert.ok(!plain.includes('owner/daily-1'));

  // Enter opens the selected weekly repository through the Zen launcher.
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.deepEqual(h.openCalls, [
    {
      url: 'https://github.com/owner/weekly-1',
      options: {
        browser: 'zen',
        zenPath: 'D:\\Zen\\zen.exe',
        onError: h.openCalls[0].options.onError,
      },
    },
  ]);
  assert.equal(typeof h.openCalls[0].options.onError, 'function');
  assert.match(stripAnsi(h.stdout.last), /Opened owner\/weekly-1 in Little Zen/);

  // t cycles weekly -> monthly, fetching monthly once.
  h.stdin.emit('keypress', 't', { name: 't' });
  await flush();
  assert.deepEqual(h.fetchCalls, ['daily', 'weekly', 'monthly']);
  assert.ok(stripAnsi(h.stdout.last).includes('owner/monthly-1'));

  // Going back to daily uses the fresh in-memory cache: no extra fetch.
  h.stdin.emit('keypress', '1', { name: '1' });
  await flush();
  assert.deepEqual(h.fetchCalls, ['daily', 'weekly', 'monthly']);
  plain = stripAnsi(h.stdout.last);
  assert.ok(plain.includes('owner/daily-1'));
  assert.ok(plain.includes('https://github.com/owner/daily-3'));

  // Back to weekly: still cached, and selection restarts at the first item.
  h.stdin.emit('keypress', '2', { name: '2' });
  await flush();
  assert.deepEqual(h.fetchCalls, ['daily', 'weekly', 'monthly']);
  const selected = stripAnsi(h.stdout.last)
    .split('\r\n')
    .find((line) => line.startsWith('▌'));
  assert.match(selected, /1\s+owner\/weekly-1/);

  h.stdin.emit('keypress', '', { name: 'c', ctrl: true });
  await h.done;
});

test('runTui reports launcher failures and asynchronous spawn errors in the footer', async () => {
  let mode = 'fail';
  let capturedOptions = null;
  const h = makeHarness({
    openUrlImpl: (url, options) => {
      capturedOptions = options;
      return mode === 'fail'
        ? { ok: false, error: 'Zen Browser was not found. Set GHTREND_ZEN_PATH.' }
        : { ok: true };
    },
  });
  await flush();

  h.stdin.emit('keypress', 'j', { name: 'j' });
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.ok(stripAnsi(h.stdout.last).includes('Zen Browser was not found'));

  // Async spawn errors from openUrl's onError callback replace the status.
  mode = 'async';
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.ok(stripAnsi(h.stdout.last).includes('Opened owner/daily-2 in Little Zen'));
  capturedOptions.onError(new Error('spawn EACCES'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('runTui shows errors and recovers when r retries and succeeds', async () => {
  let attempt = 0;
  const h = makeHarness({
    fetchImpl: async (since) => {
      attempt += 1;
      if (attempt === 1) throw new Error('boom: network down');
      return { items: itemsFor(since, 2), fetchedAt: Date.now() };
    },
  });

  await flush();
  let plain = stripAnsi(h.stdout.last);
  assert.ok(plain.includes("Couldn't load GitHub Trending"));
  assert.ok(plain.includes('boom: network down'));
  assert.ok(plain.includes('Press r to retry'));

  h.stdin.emit('keypress', 'r', { name: 'r' });
  await flush();
  plain = stripAnsi(h.stdout.last);
  assert.ok(plain.includes('owner/daily-1'));
  assert.ok(plain.includes('owner/daily-2'));
  assert.ok(!plain.includes("Couldn't load GitHub Trending"));
  assert.equal(attempt, 2);

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('runTui redraws on resize and respects the new dimensions', async () => {
  const h = makeHarness({ columns: 100, rows: 30 });
  await flush();

  h.stdout.columns = 56;
  h.stdout.rows = 16;
  h.stdout.emit('resize');

  const lines = stripAnsi(h.stdout.last).split('\r\n');
  assert.equal(lines.length, 16);
  for (const line of lines) {
    assert.ok([...line].length <= 56, `line exceeds 56 columns: ${JSON.stringify(line)}`);
  }
  assert.ok(stripAnsi(h.stdout.last).includes('Daily'));

  h.stdout.columns = 40;
  h.stdout.rows = 10;
  h.stdout.emit('resize');
  assert.ok(stripAnsi(h.stdout.last).includes('Terminal too small'));

  h.stdin.emit('keypress', '', { name: 'escape' });
  await h.done;
});

test('runTui uses the reducer page size when rendering many items', async () => {
  const h = makeHarness({
    fetchImpl: async (since) => ({
      items: itemsFor(since, PAGE_SIZE + 5),
      fetchedAt: Date.now(),
    }),
    rows: 45,
  });
  await flush();
  const plain = stripAnsi(h.stdout.last);
  assert.ok(plain.includes('owner/daily-10'));
  assert.ok(!plain.includes('owner/daily-11'));
  assert.ok(plain.includes('1–10 of 15 · p.1/2'));

  h.stdin.emit('keypress', 'l', { name: 'l' });
  const page2 = stripAnsi(h.stdout.last);
  assert.ok(page2.includes('owner/daily-11'));
  assert.ok(page2.includes('11–15 of 15 · p.2/2'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

/* -------------------------------------------------------------------------- */
/* Downloads, catalogue and prompts                                           */
/* -------------------------------------------------------------------------- */

test('runTui confirms and downloads a repository, then manages it from the catalogue', async (t) => {
  const libraryDir = tempLibrary(t);
  const git = makeFakeGit();
  const h = makeHarness({ libraryDir, spawnImpl: git.spawnImpl, columns: 100, rows: 40 });
  await flush();

  // d asks for confirmation before touching git.
  h.stdin.emit('keypress', 'j', { name: 'j' });
  h.stdin.emit('keypress', 'd', { name: 'd' });
  let plain = lastPlain(h);
  const dest = repoDir(libraryDir, 'owner', 'daily-2');
  assert.ok(plain.includes('Download owner/daily-2?'));
  assert.ok(plain.includes('Clones the repository into:'));
  assert.ok(plain.includes(dest));
  assert.equal(git.calls.length, 0);

  // n cancels without starting anything.
  h.stdin.emit('keypress', 'n', { name: 'n' });
  plain = lastPlain(h);
  assert.ok(!plain.includes('Download owner/daily-2?'));
  assert.ok(plain.includes('A daily repository number 1.'));
  assert.equal(git.calls.length, 0);

  // d + y starts git clone --depth 1 into <library>/owner/daily-2.
  h.stdin.emit('keypress', 'd', { name: 'd' });
  h.stdin.emit('keypress', 'y', { name: 'y' });
  assert.equal(git.calls.length, 1);
  const clone = git.calls[0];
  assert.equal(clone.command, 'git');
  assert.deepEqual(clone.args, [
    'clone', '--depth', '1', '--progress', '--',
    'https://github.com/owner/daily-2', dest,
  ]);
  assert.equal(fs.existsSync(path.dirname(dest)), true, 'owner folder is created before cloning');
  assert.ok(lastPlain(h).includes('Started downloading owner/daily-2…'));

  // Progress is visible in the Downloads tab (via Tab).
  clone.child.stderr.emit('data', Buffer.from('Receiving objects:  57% (29/50)\r'));
  h.stdin.emit('keypress', '', { name: 'tab' });
  h.stdin.emit('keypress', '', { name: 'tab' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Downloading  owner/daily-2'));
  assert.ok(plain.includes('Receiving objects'));
  assert.ok(plain.includes('57%'));
  assert.ok(plain.includes('→ ' + dest));
  assert.ok(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Downloading/.test(plain));

  // git finishes: the catalogue is written and the job is marked done.
  git.finish(clone, 0);
  plain = lastPlain(h);
  assert.ok(plain.includes('✔ Downloaded  owner/daily-2'));
  assert.ok(plain.includes('Added to your catalogue'));
  let manifest = readManifestFile(libraryDir);
  assert.equal(manifest.version, 1);
  assert.equal(manifest.repos.length, 1);
  assert.equal(manifest.repos[0].id, 'owner/daily-2');
  assert.equal(manifest.repos[0].path, 'owner/daily-2');
  assert.deepEqual(manifest.repos[0].tags, ['typescript', 'trending']);
  assert.equal(manifest.repos[0].description, 'A daily repository number 2.');
  assert.equal(manifest.repos[0].language, 'TypeScript');
  assert.equal(manifest.repos[0].stars, 1001);
  assert.ok(Number.isFinite(manifest.repos[0].downloadedAt));
  assert.equal(manifest.repos[0].updatedAt, null);
  const downloadedAt = manifest.repos[0].downloadedAt;

  // Tab from Downloads wraps to Trending, Tab again opens Catalogue.
  h.stdin.emit('keypress', '', { name: 'tab' });
  h.stdin.emit('keypress', '', { name: 'tab' });
  plain = lastPlain(h);
  assert.ok(plain.includes('owner/daily-2'));
  assert.ok(plain.includes('#typescript  #trending'));
  assert.ok(plain.includes('→ ' + dest));
  assert.ok(plain.includes('1–1 of 1'));

  // Enter opens the package folder in Explorer.
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.equal(h.openFolderCalls.length, 1);
  assert.equal(h.openFolderCalls[0].dir, dest);
  assert.ok(lastPlain(h).includes('Opened the folder for owner/daily-2.'));

  // u queues a git pull for the existing clone.
  h.stdin.emit('keypress', 'u', { name: 'u' });
  assert.equal(git.calls.length, 2);
  const pull = git.calls[1];
  assert.deepEqual(pull.args, ['-C', dest, 'pull', '--ff-only', '--progress']);
  assert.ok(lastPlain(h).includes('Updating owner/daily-2…'));
  git.finish(pull, 0);
  manifest = readManifestFile(libraryDir);
  assert.ok(Number.isFinite(manifest.repos[0].updatedAt));
  assert.equal(manifest.repos[0].downloadedAt, downloadedAt, 'download date is preserved');
  assert.ok(lastPlain(h).includes('Updated owner/daily-2.'));

  // t edits tags: x is typed into the prompt, Esc cancels without saving.
  h.stdin.emit('keypress', 't', { name: 't' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Tags for owner/daily-2'));
  assert.ok(plain.includes('> typescript, trending▌'));
  h.stdin.emit('keypress', 'x', { name: 'x' });
  assert.ok(lastPlain(h).includes('> typescript, trendingx▌'));
  h.stdin.emit('keypress', '', { name: 'escape' });
  assert.equal(readManifestFile(libraryDir).repos[0].tags.join(','), 'typescript,trending');
  assert.ok(!lastPlain(h).includes('Tags for owner/daily-2'));

  // A real edit: Ctrl+U clears the input, typing replaces it, Enter saves.
  h.stdin.emit('keypress', 't', { name: 't' });
  h.stdin.emit('keypress', '', { name: 'u', ctrl: true });
  for (const ch of 'ai, agents') {
    h.stdin.emit('keypress', ch, { name: ch === ' ' ? 'space' : ch });
  }
  assert.ok(lastPlain(h).includes('> ai, agents▌'));
  h.stdin.emit('keypress', '', { name: 'return' });
  manifest = readManifestFile(libraryDir);
  assert.deepEqual(manifest.repos[0].tags, ['ai', 'agents']);
  plain = lastPlain(h);
  assert.ok(plain.includes('Saved tags for owner/daily-2: ai, agents'));
  assert.ok(plain.includes('#ai  #agents'));

  // x + y deletes the package folder (with real files) and its catalogue entry.
  fs.writeFileSync(path.join(dest, 'README.md'), 'hello');
  fs.mkdirSync(path.join(dest, '.git'));
  h.stdin.emit('keypress', 'x', { name: 'x' });
  assert.ok(lastPlain(h).includes('Remove owner/daily-2?'));
  h.stdin.emit('keypress', 'y', { name: 'y' });
  assert.equal(fs.existsSync(dest), false);
  assert.deepEqual(readManifestFile(libraryDir).repos, []);
  plain = lastPlain(h);
  assert.ok(plain.includes('Removed owner/daily-2 from the catalogue and deleted its folder.'));
  assert.ok(plain.includes('No downloaded repositories yet'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
  assert.equal(h.stdin.isRaw, false);
});

test('runTui reports failed clones, removes the partial folder and writes no catalogue entry', async (t) => {
  const libraryDir = tempLibrary(t);
  const git = makeFakeGit();
  const h = makeHarness({ libraryDir, spawnImpl: git.spawnImpl, columns: 140, rows: 30 });
  await flush();

  h.stdin.emit('keypress', 'd', { name: 'd' });
  h.stdin.emit('keypress', 'y', { name: 'y' });
  const clone = git.calls[0];
  const dest = repoDir(libraryDir, 'owner', 'daily-1');
  // Simulate git having created the destination before failing.
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'partial'), 'x');
  clone.child.stderr.emit(
    'data',
    Buffer.from("fatal: repository 'https://github.com/owner/daily-1/' not found\r\n"),
  );
  clone.child.emit('close', 128, null);

  assert.equal(fs.existsSync(dest), false, 'partial clone folder is removed');
  let plain = lastPlain(h);
  assert.ok(
    plain.includes(
      "Download failed for owner/daily-1: fatal: repository 'https://github.com/owner/daily-1/' not found",
    ),
  );
  assert.equal(fs.existsSync(path.join(libraryDir, MANIFEST_FILE)), false, 'no manifest is written');

  h.stdin.emit('keypress', '', { name: 'tab' });
  h.stdin.emit('keypress', '', { name: 'tab' });
  plain = lastPlain(h);
  assert.ok(plain.includes('✖ Failed  owner/daily-1'));
  assert.ok(plain.includes("fatal: repository 'https://github.com/owner/daily-1/' not found"));
  assert.ok(plain.includes('0 active · 1 finished'));

  // Esc goes back to Trending; the list is still there.
  h.stdin.emit('keypress', '', { name: 'escape' });
  assert.ok(lastPlain(h).includes('A daily repository number 1.'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('runTui loads the catalogue at startup, refuses duplicate downloads and flags missing folders', async (t) => {
  const libraryDir = tempLibrary(t);
  seedCatalogue(libraryDir, [
    {
      owner: 'owner',
      name: 'daily-1',
      fullName: 'owner/daily-1',
      url: 'https://github.com/owner/daily-1',
      description: 'A daily repository number 1.',
      language: 'TypeScript',
      stars: 1000,
    },
  ]);
  const git = makeFakeGit();
  const h = makeHarness({ libraryDir, spawnImpl: git.spawnImpl, columns: 100, rows: 30 });
  await flush();

  // d on a repository whose folder is already in the library is refused.
  h.stdin.emit('keypress', 'd', { name: 'd' });
  assert.ok(lastPlain(h).includes('Download owner/daily-1?'));
  h.stdin.emit('keypress', 'y', { name: 'y' });
  assert.equal(git.calls.length, 0);
  assert.ok(lastPlain(h).includes('owner/daily-1 is already in your catalogue.'));

  // The catalogue was loaded from disk at startup.
  h.stdin.emit('keypress', '', { name: 'tab' });
  let plain = lastPlain(h);
  assert.ok(plain.includes('owner/daily-1'));
  assert.ok(plain.includes('#typescript  #trending'));
  assert.ok(plain.includes('1–1 of 1'));
  assert.ok(!plain.includes('missing'));

  // Enter opens the existing folder.
  const dest = repoDir(libraryDir, 'owner', 'daily-1');
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.equal(h.openFolderCalls.length, 1);
  assert.equal(h.openFolderCalls[0].dir, dest);

  // Delete the folder behind the app's back; r reloads and flags it missing.
  fs.rmSync(dest, { recursive: true, force: true });
  h.stdin.emit('keypress', 'r', { name: 'r' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Reloaded the catalogue from disk.'));
  assert.ok(plain.includes('missing'));
  assert.ok(plain.includes('1–1 of 1 · 1 missing'));

  // Update and Enter refuse the missing folder without spawning git.
  h.stdin.emit('keypress', 'u', { name: 'u' });
  assert.equal(git.calls.length, 0);
  assert.ok(
    lastPlain(h).includes('The folder for owner/daily-1 is missing. Press d or R in Catalogue.'),
  );
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.equal(h.openFolderCalls.length, 2);
  assert.ok(lastPlain(h).includes('Folder not found:'));

  // Removing the missing package drops the stale catalogue entry.
  h.stdin.emit('keypress', 'x', { name: 'x' });
  assert.ok(lastPlain(h).includes('Remove owner/daily-1?'));
  h.stdin.emit('keypress', 'y', { name: 'y' });
  plain = lastPlain(h);
  assert.deepEqual(readManifestFile(libraryDir).repos, []);
  assert.ok(plain.includes('Removed owner/daily-1 from the catalogue.'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('runTui queues updates, blocks removing an active package and reports update failures', async (t) => {
  const libraryDir = tempLibrary(t);
  seedCatalogue(libraryDir, [
    {
      owner: 'owner', name: 'daily-1', fullName: 'owner/daily-1',
      url: 'https://github.com/owner/daily-1', description: 'One',
      language: 'TypeScript', stars: 1000,
    },
    {
      owner: 'owner', name: 'daily-2', fullName: 'owner/daily-2',
      url: 'https://github.com/owner/daily-2', description: 'Two',
      language: 'Python', stars: 1001,
    },
  ]);
  const git = makeFakeGit();
  const h = makeHarness({ libraryDir, spawnImpl: git.spawnImpl, columns: 140, rows: 30 });
  await flush();

  h.stdin.emit('keypress', '', { name: 'tab' });
  h.stdin.emit('keypress', 'u', { name: 'u' });
  assert.equal(git.calls.length, 1);
  const firstDest = repoDir(libraryDir, 'owner', 'daily-1');
  const secondDest = repoDir(libraryDir, 'owner', 'daily-2');
  assert.deepEqual(git.calls[0].args, ['-C', firstDest, 'pull', '--ff-only', '--progress']);
  assert.ok(lastPlain(h).includes('Updating owner/daily-1…'));

  // Removing the package is refused while its update is running.
  h.stdin.emit('keypress', 'x', { name: 'x' });
  h.stdin.emit('keypress', 'y', { name: 'y' });
  let plain = lastPlain(h);
  assert.ok(plain.includes('Cannot remove owner/daily-1 while a download or update is in progress.'));
  assert.equal(fs.existsSync(firstDest), true);
  assert.equal(readManifestFile(libraryDir).repos.length, 2);

  // A second update waits in the queue.
  h.stdin.emit('keypress', 'j', { name: 'j' });
  h.stdin.emit('keypress', 'u', { name: 'u' });
  assert.equal(git.calls.length, 1, 'only one git process runs at a time');
  assert.ok(lastPlain(h).includes('Queued update for owner/daily-2.'));

  h.stdin.emit('keypress', '', { name: 'tab' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Updating  owner/daily-1'));
  assert.ok(plain.includes('Queued update  owner/daily-2'));
  assert.ok(plain.includes('Waiting for the current git operation to finish…'));
  assert.ok(plain.includes('1 active · 1 queued'));
  for (const line of plain.split('\r\n')) assert.ok(line.length <= 140);

  // Finishing the first update starts the queued one.
  git.finish(git.calls[0], 0);
  assert.equal(git.calls.length, 2);
  assert.deepEqual(git.calls[1].args, ['-C', secondDest, 'pull', '--ff-only', '--progress']);
  let manifest = readManifestFile(libraryDir);
  assert.ok(Number.isFinite(manifest.repos.find((r) => r.id === 'owner/daily-1').updatedAt));
  assert.equal(manifest.repos.find((r) => r.id === 'owner/daily-2').updatedAt, null);
  plain = lastPlain(h);
  assert.ok(plain.includes('Updated owner/daily-1.'));
  assert.ok(plain.includes('✔ Updated  owner/daily-1'));
  assert.ok(plain.includes('Updating  owner/daily-2'));

  // A failing pull is reported and leaves the entry and folder untouched.
  git.calls[1].child.stderr.emit(
    'data',
    Buffer.from('fatal: Not possible to fast-forward, aborting.\r\n'),
  );
  git.calls[1].child.emit('close', 128, null);
  manifest = readManifestFile(libraryDir);
  assert.equal(manifest.repos.find((r) => r.id === 'owner/daily-2').updatedAt, null);
  assert.equal(fs.existsSync(secondDest), true);
  plain = lastPlain(h);
  assert.ok(plain.includes('Update failed for owner/daily-2: fatal: Not possible to fast-forward, aborting.'));
  assert.ok(plain.includes('✖ Failed  owner/daily-2'));
  assert.ok(plain.includes('fatal: Not possible to fast-forward, aborting.'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('x in Downloads cancels a running job and discards its partial clone', async (t) => {
  const libraryDir = tempLibrary(t);
  const git = makeFakeGit();
  const h = makeHarness({ libraryDir, spawnImpl: git.spawnImpl, columns: 100, rows: 30 });
  await flush();

  h.stdin.emit('keypress', 'd', { name: 'd' });
  h.stdin.emit('keypress', 'y', { name: 'y' });
  const clone = git.calls[0];
  const dest = repoDir(libraryDir, 'owner', 'daily-1');
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'partial'), 'x');

  h.stdin.emit('keypress', '', { name: 'tab' });
  h.stdin.emit('keypress', '', { name: 'tab' });
  h.stdin.emit('keypress', 'x', { name: 'x' });
  assert.equal(clone.child.killed, true);
  assert.ok(lastPlain(h).includes('Cancelling owner/daily-1…'));
  await flushAsync();

  const plain = lastPlain(h);
  assert.equal(fs.existsSync(dest), false, 'partial clone is removed');
  assert.equal(fs.existsSync(path.join(libraryDir, MANIFEST_FILE)), false);
  assert.ok(plain.includes('– Cancelled  owner/daily-1'));
  assert.ok(plain.includes('Cancelled — any partial clone was removed.'));
  assert.ok(plain.includes('Download cancelled for owner/daily-1.'));
  assert.ok(plain.includes('0 active · 1 finished'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('quitting while a download is running kills git, cleans up and restores the terminal', async (t) => {
  const libraryDir = tempLibrary(t);
  const git = makeFakeGit();
  const h = makeHarness({ libraryDir, spawnImpl: git.spawnImpl, columns: 100, rows: 30 });
  await flush();

  h.stdin.emit('keypress', 'd', { name: 'd' });
  h.stdin.emit('keypress', 'y', { name: 'y' });
  const clone = git.calls[0];
  const dest = repoDir(libraryDir, 'owner', 'daily-1');
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'partial'), 'x');

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
  await flushAsync();

  assert.equal(clone.child.killed, true);
  assert.equal(fs.existsSync(dest), false, 'partial clone is removed on shutdown');
  assert.equal(fs.existsSync(path.join(libraryDir, MANIFEST_FILE)), false);
  assert.equal(h.stdin.isRaw, false);
  assert.equal(h.stdin.paused, true);
  assert.match(h.stdout.last, /\x1b\[\?1049l/);
  assert.match(h.stdout.last, /\x1b\[\?25h/);
});

test('confirm dialogs can be driven with Left/Right and Enter in runTui', async (t) => {
  const libraryDir = tempLibrary(t);
  const git = makeFakeGit();
  const h = makeHarness({ libraryDir, spawnImpl: git.spawnImpl, columns: 100, rows: 30 });
  await flush();

  // Download dialog highlights Yes by default; Right moves to No and Enter cancels.
  h.stdin.emit('keypress', 'd', { name: 'd' });
  let plain = lastPlain(h);
  assert.ok(plain.includes('▌ [y] Yes, download'));
  assert.ok(plain.includes('←→ select'));
  assert.ok(plain.includes('Enter confirm'));
  h.stdin.emit('keypress', '', { name: 'right' });
  plain = lastPlain(h);
  assert.ok(plain.includes('▌ [n] No'));
  assert.ok(!plain.includes('▌ [y] Yes, download'));
  h.stdin.emit('keypress', '', { name: 'return' });
  plain = lastPlain(h);
  assert.equal(git.calls.length, 0);
  assert.ok(!plain.includes('Download owner/daily-1?'));
  assert.ok(plain.includes('A daily repository number 1.'));

  // Left returns to Yes; Enter starts the download.
  h.stdin.emit('keypress', 'd', { name: 'd' });
  h.stdin.emit('keypress', '', { name: 'right' });
  h.stdin.emit('keypress', '', { name: 'left' });
  assert.ok(lastPlain(h).includes('▌ [y] Yes, download'));
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.equal(git.calls.length, 1);
  assert.ok(lastPlain(h).includes('Started downloading owner/daily-1…'));
  git.finish(git.calls[0], 0);

  // Remove dialog defaults to No: Enter cancels and keeps the package.
  h.stdin.emit('keypress', '', { name: 'tab' });
  h.stdin.emit('keypress', 'x', { name: 'x' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Remove owner/daily-1?'));
  assert.ok(plain.includes('▌ [n] No'));
  h.stdin.emit('keypress', '', { name: 'return' });
  const dest = repoDir(libraryDir, 'owner', 'daily-1');
  assert.equal(fs.existsSync(dest), true);
  assert.equal(readManifestFile(libraryDir).repos.length, 1);
  assert.ok(!lastPlain(h).includes('Remove owner/daily-1?'));

  // Left highlights Yes and Enter performs the removal.
  h.stdin.emit('keypress', 'x', { name: 'x' });
  h.stdin.emit('keypress', '', { name: 'left' });
  plain = lastPlain(h);
  assert.ok(plain.includes('▌ [y] Yes, delete'));
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.equal(fs.existsSync(dest), false);
  assert.deepEqual(readManifestFile(libraryDir).repos, []);
  assert.ok(lastPlain(h).includes('Removed owner/daily-1 from the catalogue and deleted its folder.'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

/* -------------------------------------------------------------------------- */
/* Help overlay, catalogue filter/sort/add, redownload and topic search       */
/* -------------------------------------------------------------------------- */

test('? opens help, G clamps to the last page and k steps back', async () => {
  const h = makeHarness({ columns: 100, rows: 20 });
  await flush();
  assert.ok(lastPlain(h).includes('owner/daily-1'));

  h.stdin.emit('keypress', '?', { name: '?' });
  let plain = lastPlain(h);
  assert.ok(plain.includes('Keys — Trending'));
  assert.ok(plain.includes('lines 1–'));
  const max = maxHelpScroll({ view: 'trending', width: 100, rows: 20 });
  assert.ok(max > 0, 'the help content is taller than this terminal');

  // Help is modal and scrollable.
  h.stdin.emit('keypress', 'j', { name: 'j' });
  assert.ok(lastPlain(h).includes('lines 2–'));
  h.stdin.emit('keypress', 'G', { name: 'G' });
  plain = lastPlain(h);
  assert.ok(plain.includes(`lines ${max + 1}–`), 'G jumps to the last page');

  // The app stores the clamped offset so k can step back from the end.
  h.stdin.emit('keypress', 'k', { name: 'k' });
  plain = lastPlain(h);
  const footer = plain.split('\r\n').at(-1);
  assert.ok(footer.includes(`lines ${max}–`), `k should step back one line: ${footer}`);

  // Esc closes help without quitting and leaves the list untouched.
  h.stdin.emit('keypress', '', { name: 'escape' });
  plain = lastPlain(h);
  assert.ok(plain.includes('owner/daily-1'));
  assert.ok(!plain.includes('Keys — Trending'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('catalogue / filters live, Enter applies, Esc clears and s cycles sorts', async (t) => {
  const libraryDir = tempLibrary(t);
  seedRaw(libraryDir, [
    {
      owner: 'acme', name: 'alpha', fullName: 'acme/alpha',
      description: 'Command line toolkit', language: 'TypeScript', stars: 500,
      tags: ['cli', 'web'], downloadedAt: 300, updatedAt: null,
    },
    {
      owner: 'beta', name: 'beta', fullName: 'beta/beta',
      description: 'Machine learning notes', language: 'Python', stars: 50,
      tags: ['ai'], downloadedAt: 200, updatedAt: null,
    },
    {
      owner: 'acme', name: 'gamma', fullName: 'acme/gamma',
      description: 'Tiny HTTP server', language: 'Go', stars: 900,
      tags: ['cli', 'server'], downloadedAt: 100, updatedAt: null,
    },
  ]);
  const h = makeHarness({ libraryDir, columns: 100, rows: 30 });
  await flush();

  h.stdin.emit('keypress', '', { name: 'tab' }); // Trending -> Catalogue
  let plain = lastPlain(h);
  assert.ok(plain.includes('acme/alpha'));
  assert.ok(plain.includes('beta/beta'));
  assert.ok(plain.includes('acme/gamma'));
  assert.ok(plain.includes('1–3 of 3'));

  // '/' opens the filter prompt with a live match count.
  h.stdin.emit('keypress', '/', { name: '/' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Filter catalogue'));
  assert.ok(plain.includes('3 packages in the catalogue.'));
  assert.ok(plain.includes('> ▌'));

  typeText(h, '#cli');
  plain = lastPlain(h);
  assert.ok(plain.includes('> #cli'));
  assert.ok(plain.includes('2 of 3 packages match.'));

  // Backspace updates the live filter too.
  h.stdin.emit('keypress', '', { name: 'backspace' });
  plain = lastPlain(h);
  assert.ok(plain.includes('> #cl'));
  assert.ok(plain.includes('2 of 3 packages match.'));

  // Enter applies the filter: chip in the header, hidden count in the footer.
  h.stdin.emit('keypress', '', { name: 'return' });
  plain = lastPlain(h);
  assert.ok(!plain.includes('Filter catalogue'));
  let lines = plain.split('\r\n');
  assert.ok(lines[0].includes('filter "#cl" · sort Recent'));
  assert.ok(plain.includes('acme/alpha'));
  assert.ok(plain.includes('acme/gamma'));
  assert.ok(!plain.includes('beta/beta'));
  assert.ok(plain.includes('1–2 of 2 · 1 hidden'));
  assert.ok(plain.includes('Esc clear filter'));

  // Reopening prefills the active query; typing a non-match shows the empty panel.
  h.stdin.emit('keypress', '/', { name: '/' });
  plain = lastPlain(h);
  assert.ok(plain.includes('> #cl'));
  h.stdin.emit('keypress', 'x', { name: 'x' });
  plain = lastPlain(h);
  assert.ok(plain.includes('> #clx'));
  assert.ok(plain.includes('0 of 3 packages match.'));
  h.stdin.emit('keypress', '', { name: 'return' });
  plain = lastPlain(h);
  assert.ok(plain.includes('No packages match "#clx".'));
  assert.ok(plain.includes('0–0 of 0 · 3 hidden'));

  // Global Esc clears the filter first and stays on the Catalogue tab.
  h.stdin.emit('keypress', '', { name: 'escape' });
  plain = lastPlain(h);
  lines = plain.split('\r\n');
  assert.ok(plain.includes('acme/alpha'));
  assert.ok(plain.includes('beta/beta'));
  assert.ok(plain.includes('acme/gamma'));
  assert.ok(lines[0].includes('sort Recent'));
  assert.ok(!lines[0].includes('filter "'));
  assert.ok(plain.includes('1–3 of 3'));
  assert.ok(!plain.includes('hidden'));
  assert.ok(!plain.includes('Esc clear filter'));

  // Esc inside the prompt reverts edits to the query that was active before.
  h.stdin.emit('keypress', '/', { name: '/' });
  typeText(h, '#ai');
  plain = lastPlain(h);
  assert.ok(plain.includes('1 of 3 packages match.'));
  h.stdin.emit('keypress', '', { name: 'escape' });
  plain = lastPlain(h);
  assert.ok(!plain.includes('Filter catalogue'));
  assert.ok(plain.includes('acme/alpha'));
  assert.ok(plain.includes('beta/beta'));
  assert.ok(plain.includes('acme/gamma'));
  assert.ok(!plain.split('\r\n')[0].includes('filter "'));

  // Select beta/beta (second in Recent order).
  h.stdin.emit('keypress', 'j', { name: 'j' });
  plain = lastPlain(h);
  let selectedLine = plain.split('\r\n').find((line) => line.startsWith('▌'));
  assert.ok(selectedLine.includes('beta/beta'));

  // s: Recent -> Updated (ties keep downloadedAt order, selection unchanged).
  h.stdin.emit('keypress', 's', { name: 's' });
  plain = lastPlain(h);
  assert.ok(plain.split('\r\n')[0].includes('sort Updated'));
  selectedLine = plain.split('\r\n').find((line) => line.startsWith('▌'));
  assert.ok(selectedLine.includes('beta/beta'));

  // s: Updated -> Name: the list reorders but the same package stays selected.
  h.stdin.emit('keypress', 's', { name: 's' });
  plain = lastPlain(h);
  assert.ok(plain.split('\r\n')[0].includes('filter') === false);
  assert.ok(plain.split('\r\n')[0].includes('sort Name'));
  selectedLine = plain.split('\r\n').find((line) => line.startsWith('▌'));
  assert.ok(selectedLine.includes('beta/beta'), 'selection follows the package after sorting');
  assert.ok(plain.indexOf('acme/alpha') < plain.indexOf('acme/gamma'));
  assert.ok(plain.indexOf('acme/gamma') < plain.indexOf('beta/beta'));

  // Global Esc with no filter returns to Trending.
  h.stdin.emit('keypress', '', { name: 'escape' });
  assert.ok(lastPlain(h).includes('owner/daily-1'));
  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('catalogue a adds a repository from owner/repo or a URL and rejects invalid input', async (t) => {
  const libraryDir = tempLibrary(t);
  const git = makeFakeGit();
  const h = makeHarness({ libraryDir, spawnImpl: git.spawnImpl, columns: 120, rows: 30 });
  await flush();

  h.stdin.emit('keypress', '', { name: 'tab' }); // Catalogue
  h.stdin.emit('keypress', 'a', { name: 'a' });
  let plain = lastPlain(h);
  assert.ok(plain.includes('Add a repository'));

  // Invalid input keeps the prompt open and shows the validation error.
  typeText(h, 'not a repo');
  h.stdin.emit('keypress', '', { name: 'return' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Add a repository'));
  assert.ok(plain.includes('> not a repo'));
  assert.ok(plain.includes('Use owner/repo (for example microsoft/vscode).'));
  assert.equal(git.calls.length, 0);

  // Typing clears the error; Esc cancels without adding anything.
  h.stdin.emit('keypress', '!', { name: '!' });
  plain = lastPlain(h);
  assert.ok(plain.includes('> not a repo!'));
  assert.ok(!plain.includes('Use owner/repo (for example microsoft/vscode).'));
  h.stdin.emit('keypress', '', { name: 'escape' });
  plain = lastPlain(h);
  assert.ok(!plain.includes('Add a repository'));
  assert.equal(git.calls.length, 0);

  // owner/repo is accepted and queues a clone of the repository URL.
  h.stdin.emit('keypress', 'a', { name: 'a' });
  typeText(h, 'acme/widget');
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.equal(git.calls.length, 1);
  const dest = repoDir(libraryDir, 'acme', 'widget');
  assert.deepEqual(git.calls[0].args, [
    'clone', '--depth', '1', '--progress', '--',
    'https://github.com/acme/widget', dest,
  ]);
  assert.ok(lastPlain(h).includes('Started downloading acme/widget…'));
  git.finish(git.calls[0], 0);
  plain = lastPlain(h);
  assert.ok(plain.includes('Downloaded acme/widget'));
  assert.ok(readManifestFile(libraryDir).repos.some((repo) => repo.id === 'acme/widget'));

  // A full GitHub URL (with .git) is accepted too.
  h.stdin.emit('keypress', 'a', { name: 'a' });
  typeText(h, 'https://github.com/acme/second.git');
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.equal(git.calls.length, 2);
  const dest2 = repoDir(libraryDir, 'acme', 'second');
  assert.deepEqual(git.calls[1].args, [
    'clone', '--depth', '1', '--progress', '--',
    'https://github.com/acme/second', dest2,
  ]);
  git.finish(git.calls[1], 0);
  assert.ok(readManifestFile(libraryDir).repos.some((repo) => repo.id === 'acme/second'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('Ctrl+D and Shift+D open the URL download prompt with selected clipboard text', async (t) => {
  const libraryDir = tempLibrary(t);
  const git = makeFakeGit();
  let clipboard = 'https://github.com/acme/from-clipboard.git';
  let clipboardReads = 0;
  const h = makeHarness({
    libraryDir,
    spawnImpl: git.spawnImpl,
    readClipboardImpl: () => {
      clipboardReads += 1;
      return clipboard;
    },
    columns: 120,
    rows: 30,
  });
  await flush();

  // Ctrl+D opens the modal with clipboard text selected.
  h.stdin.emit('keypress', '', { name: 'd', ctrl: true });
  assert.equal(clipboardReads, 1);
  let plain = lastPlain(h);
  assert.ok(plain.includes('Download a repository'));
  assert.ok(plain.includes('> https://github.com/acme/from-clipboard.git'));
  assert.ok(plain.includes('Clipboard text selected'));

  // The first typed character replaces the selected clipboard text.
  h.stdin.emit('keypress', 'm', { name: 'm' });
  plain = lastPlain(h);
  assert.ok(plain.includes('> m'));
  assert.ok(!plain.includes('from-clipboard'));

  // Invalid input stays open with a validation error; Esc cancels.
  h.stdin.emit('keypress', '', { name: 'u', ctrl: true });
  typeText(h, 'not a repo');
  h.stdin.emit('keypress', '', { name: 'return' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Download a repository'));
  assert.ok(plain.includes('Use owner/repo (for example microsoft/vscode).'));
  assert.equal(git.calls.length, 0);
  h.stdin.emit('keypress', '', { name: 'escape' });
  assert.ok(!lastPlain(h).includes('Download a repository'));

  // Ctrl+D + Enter clones a full GitHub URL pasted from the clipboard.
  h.stdin.emit('keypress', '', { name: 'd', ctrl: true });
  assert.equal(clipboardReads, 2);
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.equal(git.calls.length, 1);
  assert.deepEqual(git.calls[0].args, [
    'clone', '--depth', '1', '--progress', '--',
    'https://github.com/acme/from-clipboard',
    repoDir(libraryDir, 'acme', 'from-clipboard'),
  ]);
  git.finish(git.calls[0], 0);
  assert.ok(lastPlain(h).includes('Downloaded acme/from-clipboard'));

  // Shift+D works from another tab and accepts owner/repo from the clipboard.
  clipboard = 'microsoft/vscode';
  h.stdin.emit('keypress', '', { name: 'tab' }); // Catalogue
  h.stdin.emit('keypress', 'D', { name: 'D', shift: true });
  plain = lastPlain(h);
  assert.ok(plain.includes('> microsoft/vscode'));
  assert.equal(clipboardReads, 3);
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.equal(git.calls.length, 2);
  assert.deepEqual(git.calls[1].args, [
    'clone', '--depth', '1', '--progress', '--',
    'https://github.com/microsoft/vscode',
    repoDir(libraryDir, 'microsoft', 'vscode'),
  ]);
  git.finish(git.calls[1], 0);
  assert.ok(lastPlain(h).includes('Downloaded microsoft/vscode'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('catalogue d/R re-downloads a missing folder and points at u for present packages', async (t) => {
  const libraryDir = tempLibrary(t);
  seedRaw(libraryDir, [
    {
      owner: 'owner', name: 'missing', fullName: 'owner/missing',
      description: 'Folder was removed', language: 'TypeScript', stars: 200,
      tags: ['cli'], downloadedAt: 300, updatedAt: null, available: false,
    },
    {
      owner: 'owner', name: 'present', fullName: 'owner/present',
      description: 'Still on disk', language: 'Python', stars: 100,
      tags: ['ai'], downloadedAt: 200, updatedAt: null,
    },
  ]);
  const git = makeFakeGit();
  const h = makeHarness({ libraryDir, spawnImpl: git.spawnImpl, columns: 120, rows: 30 });
  await flush();

  h.stdin.emit('keypress', '', { name: 'tab' }); // Catalogue
  let plain = lastPlain(h);
  assert.ok(plain.includes('owner/missing'));
  assert.ok(plain.includes('owner/present'));
  assert.ok(plain.includes('1–2 of 2 · 1 missing'));

  // d on a missing package asks for confirmation, then re-clones it.
  h.stdin.emit('keypress', 'd', { name: 'd' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Download owner/missing?'));
  assert.equal(git.calls.length, 0);
  h.stdin.emit('keypress', 'y', { name: 'y' });
  assert.equal(git.calls.length, 1);
  const dest = repoDir(libraryDir, 'owner', 'missing');
  assert.deepEqual(git.calls[0].args, [
    'clone', '--depth', '1', '--progress', '--',
    'https://github.com/owner/missing', dest,
  ]);
  assert.ok(lastPlain(h).includes('Started downloading owner/missing…'));
  git.finish(git.calls[0], 0);
  plain = lastPlain(h);
  assert.equal(fs.existsSync(dest), true);
  assert.ok(plain.includes('Downloaded owner/missing'));
  assert.ok(!plain.includes('1 missing'));

  // Select the package that is still on disk.
  h.stdin.emit('keypress', 'j', { name: 'j' });
  plain = lastPlain(h);
  const selectedLine = plain.split('\r\n').find((line) => line.startsWith('▌'));
  assert.ok(selectedLine.includes('owner/present'));

  // d and R only show a notice pointing at u; nothing is queued.
  for (const key of ['d', 'R']) {
    h.stdin.emit('keypress', key, { name: key });
    plain = lastPlain(h);
    assert.ok(plain.includes('owner/present is already downloaded — press u to update it.'));
    assert.ok(!plain.includes('Download owner/present?'));
    assert.equal(git.calls.length, 1);
  }

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('s searches GitHub topics, renders results and Esc restores Trending', async (t) => {
  const libraryDir = tempLibrary(t);
  const git = makeFakeGit();
  const h = makeHarness({
    libraryDir,
    spawnImpl: git.spawnImpl,
    columns: 100,
    rows: 45,
    fetchTopicImpl: async (slug, { page = 1 } = {}) => ({
      items: topicItemsFor(slug, page === 1 ? 20 : 5, (page - 1) * 20),
      fetchedAt: Date.now(),
      page,
      exhausted: page > 1,
    }),
  });
  await flush();
  assert.ok(lastPlain(h).includes('owner/daily-1'));

  // s opens the tag prompt and previews the normalised slug.
  h.stdin.emit('keypress', 'S', { name: 'S', shift: true });
  let plain = lastPlain(h);
  assert.ok(plain.includes('Search GitHub by tag'));
  typeText(h, '#AI');
  plain = lastPlain(h);
  assert.ok(plain.includes('> #AI▌'));
  assert.ok(plain.includes('Topic: #ai'));
  h.stdin.emit('keypress', '', { name: 'return' });
  await flush();
  assert.equal(h.topicCalls.length, 1);
  assert.equal(h.topicCalls[0].slug, 'ai');
  assert.equal(h.topicCalls[0].page, 1);

  // Results render like Trending items with a topic chip.
  plain = lastPlain(h);
  assert.ok(plain.includes('topic #ai'));
  assert.ok(!plain.includes('Daily'));
  assert.ok(plain.includes('topic/ai-1'));
  assert.ok(plain.includes('topic/ai-10'));
  assert.ok(plain.includes('★ 5,001'));
  assert.ok(plain.includes('1–10 of 20 · p.1/2+'));
  assert.ok(plain.includes('Esc trending'));

  // Navigation and Enter act on the topic list.
  h.stdin.emit('keypress', 'j', { name: 'j' });
  h.stdin.emit('keypress', '', { name: 'return' });
  assert.equal(h.openCalls.length, 1);
  assert.equal(h.openCalls[0].url, 'https://github.com/topic/ai-2');
  assert.ok(lastPlain(h).includes('Opened topic/ai-2 in Little Zen'));

  // d downloads the selected topic repository.
  h.stdin.emit('keypress', 'd', { name: 'd' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Download topic/ai-2?'));
  h.stdin.emit('keypress', 'y', { name: 'y' });
  assert.equal(git.calls.length, 1);
  assert.deepEqual(git.calls[0].args, [
    'clone', '--depth', '1', '--progress', '--',
    'https://github.com/topic/ai-2', repoDir(libraryDir, 'topic', 'ai-2'),
  ]);
  git.finish(git.calls[0], 0);
  assert.ok(lastPlain(h).includes('Downloaded topic/ai-2'));

  // r refreshes the same topic.
  h.stdin.emit('keypress', 'r', { name: 'r' });
  await flush();
  assert.equal(h.topicCalls.length, 2);
  assert.equal(h.topicCalls[1].slug, 'ai');
  assert.equal(h.topicCalls[1].page, 1);
  plain = lastPlain(h);
  assert.ok(plain.includes('topic #ai'));
  assert.ok(plain.includes('topic/ai-1'));

  // Esc closes the topic without quitting and restores the daily list.
  h.stdin.emit('keypress', '', { name: 'escape' });
  plain = lastPlain(h);
  assert.ok(!plain.includes('topic #ai'));
  assert.ok(plain.includes('owner/daily-1'));
  assert.ok(plain.includes('Daily'));
  assert.ok(!plain.includes('Esc trending'));

  // Searching again and then leaving topic mode to pick a period fetches weekly.
  h.stdin.emit('keypress', 'S', { name: 'S', shift: true });
  typeText(h, 'ai');
  h.stdin.emit('keypress', '', { name: 'return' });
  await flush();
  assert.ok(lastPlain(h).includes('topic #ai'));
  h.stdin.emit('keypress', '', { name: 'escape' });
  h.stdin.emit('keypress', '2', { name: '2' });
  await flush();
  plain = lastPlain(h);
  assert.deepEqual(h.fetchCalls, ['daily', 'weekly']);
  assert.ok(!plain.includes('topic #ai'));
  assert.ok(plain.includes('owner/weekly-1'));
  assert.ok(plain.includes('Weekly'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('topic lazy paging fetches the next two pages in order and stops when exhausted', async (t) => {
  const libraryDir = tempLibrary(t);
  const h = makeHarness({
    libraryDir,
    columns: 100,
    rows: 45,
    fetchTopicImpl: async (slug, { page = 1 } = {}) => {
      if (page === 1) {
        return { items: topicItemsFor(slug, 20, 0), fetchedAt: Date.now(), page: 1, exhausted: false };
      }
      if (page === 2) {
        return { items: topicItemsFor(slug, 20, 20), fetchedAt: Date.now(), page: 2, exhausted: false };
      }
      if (page === 3) {
        return { items: topicItemsFor(slug, 5, 40), fetchedAt: Date.now(), page: 3, exhausted: true };
      }
      throw new Error(`unexpected page ${page}`);
    },
  });
  await flush();
  h.stdin.emit('keypress', 'S', { name: 'S', shift: true });
  typeText(h, 'lazy');
  h.stdin.emit('keypress', '', { name: 'return' });
  await flush();
  let plain = lastPlain(h);
  assert.ok(plain.includes('topic/lazy-1'));
  assert.ok(plain.includes('1–10 of 20 · p.1/2+'));

  // Moving to the second loaded page does not hit the network.
  h.stdin.emit('keypress', 'l', { name: 'l' });
  plain = lastPlain(h);
  assert.ok(plain.includes('topic/lazy-11'));
  assert.ok(plain.includes('11–20 of 20 · p.2/2+'));
  assert.equal(h.topicCalls.length, 1);

  // Paging past the last loaded page requests pages 2 and 3.
  h.stdin.emit('keypress', 'l', { name: 'l' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Loading more #lazy…'));
  await flush();
  plain = lastPlain(h);
  assert.deepEqual(h.topicCalls.map((call) => call.page), [1, 2, 3]);
  assert.ok(plain.includes('topic/lazy-21'));
  assert.ok(plain.includes('21–30 of 45 · p.3/5'));
  assert.ok(!plain.includes('Loading more'));
  assert.ok(!plain.includes('p.3/5+'), 'the exhausted batch drops the +');

  // Exhausted: moving forward on the last page requests nothing.
  h.stdin.emit('keypress', 'G', { name: 'G' });
  plain = lastPlain(h);
  assert.ok(plain.includes('topic/lazy-45'));
  assert.ok(plain.includes('41–45 of 45 · p.5/5'));
  h.stdin.emit('keypress', 'l', { name: 'l' });
  await flush();
  assert.equal(h.topicCalls.length, 3);

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('topic lazy paging stops on an exhausted first page and surfaces batch errors', async (t) => {
  const libraryDir = tempLibrary(t);
  let failOnce = true;
  const h = makeHarness({
    libraryDir,
    columns: 160,
    rows: 45,
    fetchTopicImpl: async (slug, { page = 1 } = {}) => {
      if (page === 1) {
        return { items: topicItemsFor(slug, 20, 0), fetchedAt: Date.now(), page: 1, exhausted: false };
      }
      if (slug === 'short' && page === 2) {
        return { items: topicItemsFor(slug, 7, 20), fetchedAt: Date.now(), page: 2, exhausted: true };
      }
      if (slug === 'oops' && page === 2) {
        if (failOnce) {
          failOnce = false;
          throw new Error('GitHub topic page failed.');
        }
        return { items: topicItemsFor(slug, 5, 20), fetchedAt: Date.now(), page: 2, exhausted: true };
      }
      throw new Error(`unexpected page ${page} for ${slug}`);
    },
  });
  await flush();
  const search = async (tag) => {
    h.stdin.emit('keypress', 'S', { name: 'S', shift: true });
    typeText(h, tag);
    h.stdin.emit('keypress', '', { name: 'return' });
    await flush();
  };
  const goPastLoaded = () => {
    h.stdin.emit('keypress', 'l', { name: 'l' });
    h.stdin.emit('keypress', 'l', { name: 'l' });
  };

  // A page that reports exhaustion stops the batch before the next page.
  await search('short');
  goPastLoaded();
  await flush();
  let plain = lastPlain(h);
  assert.deepEqual(
    h.topicCalls.filter((call) => call.slug === 'short').map((call) => call.page),
    [1, 2],
    'page 3 is never requested after page 2 says it is exhausted',
  );
  assert.ok(plain.includes('topic/short-27'));
  assert.ok(plain.includes('21–27 of 27 · p.3/3'));

  // Leave the topic and start another one.
  h.stdin.emit('keypress', '', { name: 'escape' });

  // A failing lazy batch reports the error and leaves the loaded items intact.
  await search('oops');
  goPastLoaded();
  await flush();
  plain = lastPlain(h);
  assert.ok(
    plain.includes('Could not load more repositories for #oops: GitHub topic page failed.'),
  );
  assert.ok(plain.includes('topic/oops-20'));
  assert.ok(plain.includes('11–20 of 20 · p.2/2+'));
  assert.ok(!plain.includes('topic/oops-21'));
  const oopsCalls = () => h.topicCalls.filter((call) => call.slug === 'oops').length;
  assert.equal(oopsCalls(), 2);

  // Retrying with l succeeds and appends the page.
  goPastLoaded();
  await flush();
  plain = lastPlain(h);
  assert.equal(oopsCalls(), 3);
  assert.ok(plain.includes('topic/oops-25'));
  assert.ok(plain.includes('21–25 of 25 · p.3/3'));
  assert.ok(!plain.includes('p.3/3+'));

  // Esc closes the topic and returns to the normal list.
  h.stdin.emit('keypress', '', { name: 'escape' });
  assert.ok(lastPlain(h).includes('owner/daily-1'));
  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('leaving a topic aborts an in-flight lazy topic batch', async (t) => {
  const libraryDir = tempLibrary(t);
  const h = makeHarness({
    libraryDir,
    columns: 100,
    rows: 45,
    fetchTopicImpl: async (slug, { signal, page = 1 } = {}) => {
      if (page === 1) {
        return { items: topicItemsFor(slug, 20, 0), fetchedAt: Date.now(), page: 1, exhausted: false };
      }
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          const error = new Error('The operation was aborted.');
          error.name = 'AbortError';
          reject(error);
        });
      });
    },
  });
  await flush();
  h.stdin.emit('keypress', 'S', { name: 'S', shift: true });
  typeText(h, 'hang');
  h.stdin.emit('keypress', '', { name: 'return' });
  await flush();
  h.stdin.emit('keypress', 'l', { name: 'l' });
  h.stdin.emit('keypress', 'l', { name: 'l' });
  await flush();
  assert.equal(h.topicCalls.length, 2);
  const batchSignal = h.topicCalls[1].signal;
  assert.equal(batchSignal.aborted, false);
  assert.ok(lastPlain(h).includes('Loading more #hang…'));

  h.stdin.emit('keypress', '', { name: 'escape' });
  await flush();
  assert.equal(batchSignal.aborted, true);
  assert.ok(lastPlain(h).includes('owner/daily-1'));
  assert.ok(!lastPlain(h).includes('Loading more'));

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

/* -------------------------------------------------------------------------- */
/* Lazy Trending retrieval                                                    */
/* -------------------------------------------------------------------------- */

test('trending lazy paging loads more entries, retries empty batches and respects exhaustion', async (t) => {
  const libraryDir = tempLibrary(t);
  let mode = 'retry';
  let calls = 0;
  const h = makeHarness({
    libraryDir,
    columns: 100,
    rows: 45,
    fetchImpl: async (since) => ({ items: itemsFor(since, 11), fetchedAt: Date.now() }),
    fetchMoreImpl: async (since, { languages }) => {
      const index = calls;
      calls += 1;
      if (mode === 'retry') {
        if (index === 0) {
          return { items: extraItems(5, 0), languages: ['python'], fetchedAt: Date.now() };
        }
        if (index === 1) {
          return {
            items: [],
            languages: ['typescript', 'javascript', 'go'],
            fetchedAt: Date.now(),
          };
        }
        return { items: extraItems(1, 5), languages: ['rust'], fetchedAt: Date.now() };
      }
      if (mode === 'exhausted') {
        return { items: [], languages: [...languages], exhausted: true, fetchedAt: Date.now() };
      }
      return { items: [], languages: [...languages], fetchedAt: Date.now() };
    },
  });
  await flush();

  // Page 1 -> page 2 is served from the first fetch, without extra requests.
  h.stdin.emit('keypress', 'l', { name: 'l' });
  let plain = lastPlain(h);
  assert.ok(plain.includes('owner/daily-11'));
  assert.ok(plain.includes('11–11 of 11 · p.2/2+'));
  assert.equal(h.fetchMoreCalls.length, 0);

  // Paging past the last loaded page triggers a lazy batch.
  h.stdin.emit('keypress', 'l', { name: 'l' });
  plain = lastPlain(h);
  assert.ok(plain.includes('Loading more daily trending…'));
  await flush();
  plain = lastPlain(h);
  assert.equal(h.fetchMoreCalls.length, 1);
  assert.equal(h.fetchMoreCalls[0].since, 'daily');
  assert.deepEqual(h.fetchMoreCalls[0].languages, ['python', 'typescript', 'javascript']);
  assert.equal(h.fetchMoreCalls[0].exclude.length, 11);
  assert.ok(h.fetchMoreCalls[0].exclude.includes('owner/daily-1'));
  assert.ok(h.fetchMoreCalls[0].exclude.includes('owner/daily-11'));
  assert.ok(plain.includes('extra/repo-1'));
  assert.ok(plain.includes('extra/repo-5'));
  assert.ok(plain.includes('11–16 of 16 · p.2/2+'));

  // The next batch is empty, so the app retries with the next languages.
  h.stdin.emit('keypress', 'l', { name: 'l' });
  await flush();
  plain = lastPlain(h);
  assert.equal(h.fetchMoreCalls.length, 3);
  assert.deepEqual(h.fetchMoreCalls[1].languages, ['typescript', 'javascript', 'go']);
  assert.equal(h.fetchMoreCalls[1].exclude.length, 16);
  assert.deepEqual(h.fetchMoreCalls[2].languages, ['rust', 'java', 'c++']);
  assert.equal(h.fetchMoreCalls[2].exclude.length, 16, 'duplicates stay excluded across retries');
  assert.ok(plain.includes('extra/repo-6'));
  assert.ok(plain.includes('11–17 of 17 · p.2/2+'));

  // A batch that reports exhaustion stops paging and shows a status notice.
  mode = 'exhausted';
  h.stdin.emit('keypress', 'l', { name: 'l' });
  await flush();
  plain = lastPlain(h);
  assert.equal(h.fetchMoreCalls.length, 4);
  assert.deepEqual(h.fetchMoreCalls[3].languages, ['java', 'c++', 'c#']);
  assert.ok(plain.includes('No more daily trending repositories to load.'));
  assert.ok(plain.includes('11–17 of 17 · p.2/2'));
  assert.ok(!plain.includes('p.2/2+'));

  // Once exhausted, paging forward does not request anything else.
  h.stdin.emit('keypress', 'l', { name: 'l' });
  await flush();
  assert.equal(h.fetchMoreCalls.length, 4);

  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
});

test('trending lazy paging reports failures, retries and aborts on refresh, period switch and quit', async (t) => {
  const libraryDir = tempLibrary(t);
  const pending = [];
  const h = makeHarness({
    libraryDir,
    columns: 160,
    rows: 45,
    fetchImpl: async (since) => ({ items: itemsFor(since, 11), fetchedAt: Date.now() }),
    fetchMoreImpl: (since, ctx) => {
      const gate = deferred();
      pending.push({ since, ctx, ...gate });
      return gate.promise;
    },
  });
  await flush();
  const goPastLoaded = () => {
    h.stdin.emit('keypress', 'l', { name: 'l' });
    h.stdin.emit('keypress', 'l', { name: 'l' });
  };

  // First lazy batch fails: the error is reported and the list is unchanged.
  goPastLoaded();
  await flush();
  assert.equal(pending.length, 1);
  pending[0].reject(new Error('GitHub responded with HTTP 503.'));
  await flush();
  let plain = lastPlain(h);
  assert.ok(plain.includes('Could not load more repositories: GitHub responded with HTTP 503.'));
  assert.ok(plain.includes('owner/daily-11'));
  assert.ok(!plain.includes('extra/repo-1'));

  // Retrying with l starts a fresh request with the same languages and appends.
  h.stdin.emit('keypress', 'l', { name: 'l' });
  await flush();
  assert.equal(pending.length, 2);
  assert.deepEqual(pending[1].ctx.languages, ['python', 'typescript', 'javascript']);
  pending[1].resolve({ items: extraItems(5, 0), languages: ['python'], fetchedAt: Date.now() });
  await flush();
  plain = lastPlain(h);
  assert.ok(plain.includes('extra/repo-1'));
  assert.ok(plain.includes('extra/repo-5'));
  assert.ok(plain.includes('11–16 of 16 · p.2/2+'));

  // r refreshes the period and aborts an in-flight lazy batch.
  h.stdin.emit('keypress', 'l', { name: 'l' });
  await flush();
  assert.equal(pending.length, 3);
  const refreshSignal = pending[2].ctx.signal;
  assert.equal(refreshSignal.aborted, false);
  h.stdin.emit('keypress', 'r', { name: 'r' });
  await flush();
  assert.equal(refreshSignal.aborted, true);
  // Settling the aborted request afterwards must not change the refreshed list.
  pending[2].resolve({ items: extraItems(3, 10), languages: ['python'], fetchedAt: Date.now() });
  await flush();
  plain = lastPlain(h);
  assert.ok(plain.includes('owner/daily-11'));
  assert.ok(!plain.includes('extra/repo-11'));
  assert.equal(h.fetchCalls.length, 2);

  // Switching period aborts the old period's lazy batch and loads the new one.
  h.stdin.emit('keypress', 'l', { name: 'l' });
  await flush();
  assert.equal(pending.length, 4);
  const switchSignal = pending[3].ctx.signal;
  h.stdin.emit('keypress', '2', { name: '2' });
  await flush();
  assert.equal(switchSignal.aborted, true);
  plain = lastPlain(h);
  assert.ok(plain.includes('owner/weekly-1'));
  assert.deepEqual(h.fetchCalls, ['daily', 'daily', 'weekly']);

  // Quitting aborts any lazy batch still in flight.
  h.stdin.emit('keypress', '1', { name: '1' });
  await flush();
  goPastLoaded();
  await flush();
  assert.equal(pending.length, 5);
  const shutdownSignal = pending[4].ctx.signal;
  h.stdin.emit('keypress', 'q', { name: 'q' });
  await h.done;
  assert.equal(shutdownSignal.aborted, true);
});
