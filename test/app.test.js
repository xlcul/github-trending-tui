import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { runTui } from '../src/app.js';
import { PAGE_SIZE } from '../src/state.js';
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
  openUrlImpl,
  openFolderImpl,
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
    ...(spawnImpl ? { spawnImpl } : {}),
    stdin,
    stdout,
    env,
    color: false,
    fetchImpl: (since, ctx) => {
      fetchCalls.push(since);
      return fetchFn(since, ctx);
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

  return { stdin, stdout, done, fetchCalls, openCalls, openFolderCalls, libraryDir: libDir };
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

  // Progress is visible in the Downloads tab (Shift+D).
  clone.child.stderr.emit('data', Buffer.from('Receiving objects:  57% (29/50)\r'));
  h.stdin.emit('keypress', 'D', { name: 'D', shift: true });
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

  h.stdin.emit('keypress', 'D', { name: 'D', shift: true });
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
    lastPlain(h).includes('The folder for owner/daily-1 is missing. Download it again from Trending.'),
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

  h.stdin.emit('keypress', 'D', { name: 'D', shift: true });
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

  h.stdin.emit('keypress', 'D', { name: 'D', shift: true });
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
