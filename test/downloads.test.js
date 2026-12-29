import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  createDownloadManager,
  killProcessTree,
  summarizeGitError,
  isJobActive,
  isJobRunning,
} from '../src/downloads.js';
import { repoDir } from '../src/library.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));

function tempLibrary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghtrend-downloads-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const REPO = {
  owner: 'acme',
  name: 'widget',
  fullName: 'acme/widget',
  url: 'https://github.com/acme/widget',
  description: 'A widget',
  language: 'Python',
  stars: 1234,
  forks: 56,
  periodStars: 78,
};

function makeGitSpawn() {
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
  return { spawnImpl, calls };
}

function makeManager(t, overrides = {}) {
  const libraryDir = overrides.libraryDir ?? tempLibrary(t);
  const spawn = makeGitSpawn();
  const finished = [];
  const changes = [];
  const manager = createDownloadManager({
    libraryDir,
    spawnImpl: overrides.spawnImpl ?? spawn.spawnImpl,
    onFinish: (job) => finished.push(job),
    onChange: () => changes.push(manager.list()),
    now: overrides.now,
    fsImpl: overrides.fsImpl,
    platform: overrides.platform,
    spawnSyncImpl: overrides.spawnSyncImpl,
    killTree: overrides.killTree,
  });
  return { manager, libraryDir, spawn, finished, changes };
}

test('summarizeGitError prefers fatal lines and skips progress noise', () => {
  assert.equal(
    summarizeGitError(
      [
        "Cloning into 'widget'...",
        'Receiving objects:  42% (12/30)',
        'remote: Repository not found.',
        "fatal: repository 'https://github.com/acme/widget/' not found",
      ],
      128,
    ),
    "fatal: repository 'https://github.com/acme/widget/' not found",
  );
  assert.equal(summarizeGitError(['Receiving objects: 100%'], 1), 'git exited with code 1');
  assert.equal(summarizeGitError([], null), 'git failed');
  assert.equal(isJobActive('queued'), true);
  assert.equal(isJobActive('done'), false);
  assert.equal(isJobRunning('cloning'), true);
  assert.equal(isJobRunning('queued'), false);
});

test('killProcessTree ends the whole tree with taskkill on Windows', () => {
  const calls = [];
  let killed = false;
  const child = {
    pid: 4242,
    kill() {
      killed = true;
    },
  };
  killProcessTree(child, {
    platform: 'win32',
    spawnSyncImpl: (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0 };
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, 'taskkill');
  assert.deepEqual(calls[0].args, ['/pid', '4242', '/T', '/F']);
  assert.equal(calls[0].options.windowsHide, true);
  assert.equal(calls[0].options.stdio, 'ignore');
  assert.equal(killed, false, 'a successful tree kill does not need child.kill');

  // Non-zero exit, spawn errors and missing pids fall back to child.kill.
  let fallbacks = 0;
  const fallbackChild = () => ({
    pid: 99,
    kill() {
      fallbacks += 1;
    },
  });
  killProcessTree(fallbackChild(), { platform: 'win32', spawnSyncImpl: () => ({ status: 1 }) });
  killProcessTree(fallbackChild(), {
    platform: 'win32',
    spawnSyncImpl: () => ({ error: new Error('taskkill missing'), status: null }),
  });
  killProcessTree(fallbackChild(), {
    platform: 'win32',
    spawnSyncImpl: () => {
      throw new Error('cannot spawn');
    },
  });
  killProcessTree({ kill: fallbackChild().kill }, { platform: 'win32' });
  killProcessTree(null, { platform: 'win32' });
  assert.equal(fallbacks, 4);
});

test('killProcessTree signals the process group on POSIX', () => {
  const signals = [];
  let killed = false;
  const child = {
    pid: 321,
    kill() {
      killed = true;
    },
  };
  killProcessTree(child, {
    platform: 'linux',
    killImpl: (pid, signal) => signals.push([pid, signal]),
  });
  assert.deepEqual(signals, [[-321, 'SIGTERM']]);
  assert.equal(killed, false);

  // If the group signal fails, fall back to the child.
  killProcessTree(child, {
    platform: 'darwin',
    killImpl: () => {
      throw new Error('ESRCH');
    },
  });
  assert.equal(killed, true);
});

test('cancelling on Windows kills the git process tree with taskkill', async (t) => {
  const taskkills = [];
  const { manager, spawn } = makeManager(t, {
    platform: 'win32',
    spawnSyncImpl: (command, args) => {
      taskkills.push({ command, args });
      return { status: 0 };
    },
  });
  const job = manager.enqueue({ repo: REPO }).job;
  const child = spawn.calls[0].child;
  child.pid = 5150;
  assert.equal('detached' in spawn.calls[0].options, false, 'Windows does not use POSIX groups');

  const result = manager.cancel(job.id);
  assert.equal(result.ok, true);
  assert.equal(result.cancelling, true);
  assert.deepEqual(taskkills, [{ command: 'taskkill', args: ['/pid', '5150', '/T', '/F'] }]);
  assert.equal(child.killed, false, 'the fallback kill is not used when taskkill succeeds');
});

test('POSIX downloads start git in their own process group and cancel the group', async (t) => {
  const killed = [];
  const { manager, spawn } = makeManager(t, {
    platform: 'linux',
    killTree: (child) => {
      killed.push(child.pid);
      child.kill();
    },
  });
  const job = manager.enqueue({ repo: REPO }).job;
  assert.equal(spawn.calls[0].options.detached, true);
  spawn.calls[0].child.pid = 9001;
  manager.cancel(job.id);
  assert.deepEqual(killed, [9001]);
  assert.equal(spawn.calls[0].child.killed, true);
});

test('partial clone cleanup retries when the folder is briefly locked', async (t) => {
  const lib = tempLibrary(t);
  const dest = repoDir(lib, 'acme', 'widget');
  let present = false;
  let removals = 0;
  const fsImpl = {
    mkdirSync: fs.mkdirSync,
    rmSync: () => {
      removals += 1;
      if (removals === 1) {
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      }
      present = false;
    },
    existsSync: (target) =>
      path.resolve(String(target)) === path.resolve(dest) ? present : fs.existsSync(target),
  };
  const spawn = makeGitSpawn();
  const finished = [];
  const manager = createDownloadManager({
    libraryDir: lib,
    spawnImpl: spawn.spawnImpl,
    fsImpl,
    onFinish: (job) => finished.push(job),
  });
  manager.enqueue({ repo: REPO });
  present = true;
  spawn.calls[0].child.emit('close', 1, null);
  await tick();

  assert.equal(finished.at(-1).status, 'failed');
  assert.equal(removals, 2, 'cleanup retried after the first removal failed');
  assert.equal(present, false);
});

test('enqueue clones with git, reports progress and finishes done', async (t) => {
  const { manager, libraryDir, spawn, finished, changes } = makeManager(t);

  const result = manager.enqueue({ repo: REPO });
  assert.equal(result.ok, true);
  assert.equal(result.job.status, 'cloning');
  assert.equal(spawn.calls.length, 1);

  const { command, args, options } = spawn.calls[0];
  const dest = repoDir(libraryDir, 'acme', 'widget');
  assert.equal(command, 'git');
  assert.deepEqual(args, ['clone', '--depth', '1', '--progress', '--', REPO.url, dest]);
  assert.deepEqual(options, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, shell: false });
  assert.equal(fs.existsSync(path.dirname(dest)), true, 'owner folder is created before cloning');

  let [job] = manager.list();
  assert.equal(job.kind, 'download');
  assert.equal(job.fullName, 'acme/widget');
  assert.equal(job.dest, dest);
  assert.equal(job.repo.description, 'A widget');
  assert.equal(job.percent, null);

  // Progress arrives with carriage returns, partial lines and noise.
  spawn.calls[0].child.stderr.emit(
    'data',
    Buffer.from("Cloning into 'widget'...\rReceiving objects:  23% (12/50)\rReceiving objects:  57% (29/50), 10 KiB | 1.00 MiB/s\r"),
  );
  [job] = manager.list();
  assert.equal(job.phase, 'Receiving objects');
  assert.equal(job.percent, 57);
  assert.ok(changes.length >= 2);

  spawn.calls[0].child.stderr.emit('data', Buffer.from('\rReceiving objects: 100% (50/50), done.\nResolving deltas: 100% (9/9), done.\n'));
  [job] = manager.list();
  assert.equal(job.phase, 'Resolving deltas');
  assert.equal(job.percent, 100);

  // Simulate git creating the working tree, then exiting successfully.
  fs.mkdirSync(dest, { recursive: true });
  spawn.calls[0].child.emit('close', 0, null);
  await tick();

  [job] = manager.list();
  assert.equal(job.status, 'done');
  assert.equal(job.phase, 'Cloned');
  assert.equal(job.percent, 100);
  assert.equal(job.error, null);
  assert.equal(typeof job.finishedAt, 'number');
  assert.equal(finished.length, 1);
  assert.equal(finished[0].status, 'done');
  assert.equal(fs.existsSync(dest), true, 'successful clone keeps the folder');
});

test('a failed clone reports the git error and removes the partial folder', async (t) => {
  const { manager, libraryDir, spawn, finished } = makeManager(t);
  manager.enqueue({ repo: REPO });
  const dest = repoDir(libraryDir, 'acme', 'widget');
  const child = spawn.calls[0].child;

  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'partial.txt'), 'half');
  child.stderr.emit('data', 'Cloning into \'widget\'...\nremote: Repository not found.\nfatal: repository \'https://github.com/acme/widget/\' not found\n');
  child.emit('close', 128, null);
  await tick();

  const [job] = manager.list();
  assert.equal(job.status, 'failed');
  assert.match(job.error, /fatal: repository .* not found/);
  assert.equal(fs.existsSync(dest), false, 'partial clone folder is cleaned up');
  assert.equal(finished.at(-1).status, 'failed');
  // A late second close event is ignored.
  child.emit('close', 0, null);
  assert.equal(manager.list()[0].status, 'failed');
});

test('spawn failures such as a missing git explain what to do', async (t) => {
  const { manager, spawn } = makeManager(t);
  manager.enqueue({ repo: REPO });
  const error = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' });
  spawn.calls[0].child.emit('error', error);
  spawn.calls[0].child.emit('close', -4058, null);
  await tick();

  const [job] = manager.list();
  assert.equal(job.status, 'failed');
  assert.match(job.error, /git was not found \(git\)/);
  assert.match(job.error, /Install Git/);
});

test('jobs run one at a time in FIFO order and duplicates are rejected', async (t) => {
  const { manager, libraryDir, spawn } = makeManager(t);
  const second = { ...REPO, name: 'gizmo', fullName: 'acme/gizmo', url: 'https://github.com/acme/gizmo' };

  assert.equal(manager.enqueue({ repo: REPO }).ok, true);
  const queued = manager.enqueue({ repo: second });
  assert.equal(queued.ok, true);
  assert.equal(queued.job.status, 'queued');
  assert.equal(spawn.calls.length, 1, 'second job waits for the first');

  const duplicate = manager.enqueue({ repo: { ...REPO, description: 'again' } });
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /already in progress/);

  // Jobs are listed newest first.
  assert.deepEqual(manager.list().map((job) => job.fullName), ['acme/gizmo', 'acme/widget']);

  spawn.calls[0].child.emit('close', 0, null);
  await tick();
  assert.equal(spawn.calls.length, 2, 'next job starts automatically');
  assert.deepEqual(spawn.calls[1].args.slice(-2), [second.url, path.join(libraryDir, 'acme', 'gizmo')]);
  assert.equal(manager.list()[0].status, 'cloning');
  assert.equal(manager.list()[1].status, 'done');
});

test('enqueue refuses existing or missing folders', (t) => {
  const lib = tempLibrary(t);
  const { manager } = makeManager(t, { libraryDir: lib });

  // A download never overwrites an existing folder.
  fs.mkdirSync(repoDir(lib, 'acme', 'widget'), { recursive: true });
  const exists = manager.enqueue({ repo: REPO });
  assert.equal(exists.ok, false);
  assert.match(exists.error, /already exists/);

  // An update needs a folder to pull into.
  const missing = { ...REPO, name: 'missing', fullName: 'acme/missing', url: 'https://github.com/acme/missing' };
  const noFolder = manager.enqueue({ repo: missing, kind: 'update' });
  assert.equal(noFolder.ok, false);
  assert.match(noFolder.error, /missing/);
  assert.match(noFolder.error, /catalogue \(d or R\)/);

  assert.equal(manager.enqueue({ repo: { fullName: '../bad' } }).ok, false);
  assert.equal(manager.enqueue({ repo: REPO, kind: 'explode' }).ok, false);
});

test('updating a package runs git pull --ff-only in its folder', async (t) => {
  const { manager, libraryDir, spawn, finished } = makeManager(t);
  const dest = repoDir(libraryDir, 'acme', 'widget');
  fs.mkdirSync(dest, { recursive: true });

  const result = manager.enqueue({ repo: REPO, kind: 'update' });
  assert.equal(result.ok, true);
  assert.equal(spawn.calls.length, 1);
  assert.deepEqual(spawn.calls[0].args, ['-C', dest, 'pull', '--ff-only', '--progress']);
  assert.equal(manager.list()[0].status, 'updating');
  assert.equal(manager.list()[0].kind, 'update');

  spawn.calls[0].child.stderr.emit('data', 'From https://github.com/acme/widget\n   abc123..def456  main -> origin/main\nUpdating abc123..def456\nFast-forward\n README.md | 2 +-\n');
  spawn.calls[0].child.emit('close', 0, null);
  await tick();

  const [job] = manager.list();
  assert.equal(job.status, 'done');
  assert.equal(job.phase, 'Updated');
  assert.equal(finished.at(-1).kind, 'update');
  assert.equal(fs.existsSync(dest), true, 'an update never deletes the folder');
});

test('cancelling queued and running jobs cleans up and starts the next one', async (t) => {
  const { manager, libraryDir, spawn, finished } = makeManager(t);
  const second = { ...REPO, name: 'gizmo', fullName: 'acme/gizmo', url: 'https://github.com/acme/gizmo' };
  const third = { ...REPO, name: 'gadget', fullName: 'acme/gadget', url: 'https://github.com/acme/gadget' };

  const first = manager.enqueue({ repo: REPO }).job;
  const queued = manager.enqueue({ repo: second }).job;
  manager.enqueue({ repo: third });

  // Cancel the queued job.
  const cancelQueued = manager.cancel(queued.id);
  assert.equal(cancelQueued.ok, true);
  assert.equal(manager.list().find((job) => job.id === queued.id).status, 'cancelled');
  assert.equal(finished.at(-1).status, 'cancelled');
  assert.equal(finished.at(-1).fullName, 'acme/gizmo');

  // Cancel the running clone; it is killed and its partial folder removed.
  const dest = repoDir(libraryDir, 'acme', 'widget');
  fs.mkdirSync(dest, { recursive: true });
  const cancelRunning = manager.cancel(first.id);
  assert.equal(cancelRunning.ok, true);
  assert.equal(cancelRunning.cancelling, true);
  assert.equal(spawn.calls[0].child.killed, true);
  assert.equal(manager.list().find((job) => job.id === first.id).phase, 'Cancelling');
  await tick();

  const firstJob = manager.list().find((job) => job.id === first.id);
  assert.equal(firstJob.status, 'cancelled');
  assert.equal(fs.existsSync(dest), false, 'partial folder of the cancelled clone is removed');
  assert.equal(spawn.calls.length, 2, 'the third job starts after the cancellation');
  assert.equal(manager.list().find((job) => job.fullName === 'acme/gadget').status, 'cloning');

  // Finished jobs cannot be cancelled again.
  assert.equal(manager.cancel(first.id).ok, false);
  assert.equal(manager.cancel('nope').ok, false);
});

test('dispose kills the running process and suppresses later callbacks', async (t) => {
  const { manager, spawn, finished, changes } = makeManager(t);
  manager.enqueue({ repo: REPO });
  manager.enqueue({ repo: { ...REPO, name: 'gizmo', fullName: 'acme/gizmo', url: 'https://github.com/acme/gizmo' } });
  const countBefore = { finished: finished.length, changes: changes.length };

  manager.dispose();
  assert.equal(spawn.calls[0].child.killed, true);
  assert.equal(manager.list().find((job) => job.fullName === 'acme/gizmo').status, 'cancelled');
  await tick();
  assert.equal(finished.length, countBefore.finished, 'no callbacks after dispose');
  assert.equal(changes.length, countBefore.changes, 'no redraw requests after dispose');

  const afterDispose = manager.enqueue({ repo: { ...REPO, name: 'later', fullName: 'acme/later', url: 'https://github.com/acme/later' } });
  assert.equal(afterDispose.ok, false);
});
