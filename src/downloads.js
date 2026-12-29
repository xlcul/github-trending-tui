/**
 * Background git operations for the library: `git clone --depth 1` for new
 * downloads and `git pull --ff-only` for updates. Jobs run one at a time
 * (git's progress output and the working tree are easier to reason about that
 * way) while the rest wait in a queue.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { repoDir } from './library.js';

/* eslint-disable no-control-regex */
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
/* eslint-enable no-control-regex */

const PROGRESS_RE =
  /^\s*(?:remote:\s*)?(Enumerating objects|Counting objects|Compressing objects|Receiving objects|Resolving deltas|Writing objects|Unpacking objects):\s*(\d+)%/i;

const PROGRESS_NOISE_RE =
  /^\s*(?:remote:\s*)?(Enumerating objects|Counting objects|Compressing objects|Receiving objects|Resolving deltas|Writing objects|Unpacking objects|Cloning into|Total \d+|remote: Total)/i;

const ACTIVE_STATUSES = new Set(['queued', 'cloning', 'updating']);
const RUNNING_STATUSES = new Set(['cloning', 'updating']);

/** True for jobs that are waiting or running (not finished). */
export function isJobActive(status) {
  return ACTIVE_STATUSES.has(status);
}

/** True for jobs with a git process currently running. */
export function isJobRunning(status) {
  return RUNNING_STATUSES.has(status);
}

function repoIdentity(repo) {
  let owner = repo?.owner;
  let name = repo?.name;
  if ((!owner || !name) && typeof repo?.fullName === 'string') {
    const parts = repo.fullName.split('/');
    if (parts.length === 2) [owner, name] = parts;
  }
  if (typeof owner !== 'string' || typeof name !== 'string') return null;
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(name)) return null;
  if (owner === '.' || owner === '..' || name === '.' || name === '..') return null;
  const fullName = `${owner}/${name}`;
  return {
    owner,
    name,
    fullName,
    url:
      typeof repo.url === 'string' && /^https:\/\/github\.com\//.test(repo.url)
        ? repo.url
        : `https://github.com/${fullName}`,
  };
}

/** Best human-readable explanation from git's stderr lines. */
export function summarizeGitError(lines, code) {
  const meaningful = (lines ?? [])
    .map((line) => String(line).replace(ANSI_RE, '').trim())
    .filter((line) => line && !PROGRESS_NOISE_RE.test(line));
  const fatal = [...meaningful].reverse().find((line) => /^(fatal|error):/i.test(line));
  if (fatal) return fatal;
  if (meaningful.length > 0) return meaningful[meaningful.length - 1];
  if (code === null || code === undefined) return 'git failed';
  return `git exited with code ${code}`;
}

function spawnErrorMessage(error, gitPath) {
  if (error?.code === 'ENOENT') {
    return `git was not found (${gitPath}). Install Git and make sure it is on PATH.`;
  }
  return `Could not start git: ${error?.message || String(error)}`;
}

/**
 * Stop a git process and everything it spawned.
 *
 * On Windows `git.exe` starts helper processes (git-remote-https, index-pack,
 * …) that keep files locked in the working tree after the parent is killed,
 * so the whole process tree is ended with `taskkill /T /F`. On POSIX the
 * manager starts git in its own process group (detached) and the group is
 * signalled. If the pid is missing (tests, unusual spawns) or the tree kill
 * fails, this falls back to `child.kill()`.
 */
export function killProcessTree(
  child,
  {
    platform = process.platform,
    spawnSyncImpl = spawnSync,
    killImpl = (pid, signal) => process.kill(pid, signal),
  } = {},
) {
  if (!child) return;
  const pid = child.pid;
  if (Number.isInteger(pid) && pid > 0) {
    if (platform === 'win32') {
      try {
        const result = spawnSyncImpl('taskkill', ['/pid', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 5000,
        });
        if (result && !result.error && result.status === 0) return;
      } catch {
        /* fall back to child.kill() */
      }
    } else {
      try {
        killImpl(-pid, 'SIGTERM');
        return;
      } catch {
        /* fall back to child.kill() */
      }
    }
  }
  try {
    child.kill?.();
  } catch {
    /* ignore */
  }
}

function consumeLine(session, raw) {
  const line = String(raw ?? '').replace(ANSI_RE, '').replace(/\s+$/, '');
  if (!line.trim()) return false;

  const progress = PROGRESS_RE.exec(line);
  if (progress) {
    const phase = progress[1].charAt(0).toUpperCase() + progress[1].slice(1).toLowerCase();
    const percent = Math.max(0, Math.min(100, Number(progress[2])));
    let changed = false;
    if (session.job.phase !== phase) {
      session.job.phase = phase;
      changed = true;
    }
    if (session.job.percent !== percent) {
      session.job.percent = percent;
      changed = true;
    }
    return changed;
  }
  if (PROGRESS_NOISE_RE.test(line)) return false;
  if (session.lines.length < 80) session.lines.push(line.trim());
  return false;
}

function consumeChunk(session, chunk) {
  session.buffer += chunk;
  const parts = session.buffer.split(/\r\n|\r|\n/);
  session.buffer = parts.pop() ?? '';
  let changed = false;
  for (const part of parts) {
    if (consumeLine(session, part)) changed = true;
  }
  return changed;
}

/**
 * Create a download manager bound to a library directory.
 *
 * @param {object} options
 * @param {string} options.libraryDir
 * @param {Function} [options.spawnImpl]  child_process.spawn compatible
 * @param {string} [options.gitPath]
 * @param {() => void} [options.onChange]  any job changed (for redraws)
 * @param {(job: object) => void} [options.onFinish]  a job reached done/failed/cancelled
 * @param {(child: object) => void} [options.killTree]  custom process-tree stopper (tests)
 * @param {NodeJS.Platform} [options.platform]
 * @param {Function} [options.spawnSyncImpl]
 */
export function createDownloadManager({
  libraryDir,
  spawnImpl = spawn,
  gitPath = 'git',
  onChange = () => {},
  onFinish = () => {},
  now = Date.now,
  fsImpl = fs,
  platform = process.platform,
  spawnSyncImpl,
  killTree,
} = {}) {
  if (!libraryDir) throw new Error('createDownloadManager requires a libraryDir');

  const stopProcess =
    killTree ??
    ((child) =>
      killProcessTree(child, {
        platform,
        ...(spawnSyncImpl ? { spawnSyncImpl } : {}),
      }));

  const jobs = [];
  let active = null;
  let seq = 0;
  let disposed = false;

  const snapshot = (job) => ({
    ...job,
    repo: job.repo ? { ...job.repo } : null,
  });

  function notify() {
    if (disposed) return;
    try {
      onChange();
    } catch {
      /* a listener error must not break the queue */
    }
  }

  function cleanupClone(job) {
    // Retry a few times: on Windows a just-killed git helper can hold a file
    // handle for a moment, which makes the first removal fail with EBUSY/EPERM.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        fsImpl.rmSync(job.dest, {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 50,
        });
      } catch {
        /* try again */
      }
      try {
        if (!fsImpl.existsSync || !fsImpl.existsSync(job.dest)) return;
      } catch {
        return;
      }
    }
  }

  function startJob(job) {
    job.status = job.kind === 'download' ? 'cloning' : 'updating';
    job.startedAt = now();
    job.finishedAt = null;
    job.error = null;
    job.percent = null;
    job.phase = job.kind === 'download' ? 'Preparing clone' : 'Preparing update';

    const session = {
      job,
      child: null,
      cancelled: false,
      settled: false,
      buffer: '',
      lines: [],
    };
    active = session;

    let args;
    try {
      if (job.kind === 'download') {
        fsImpl.mkdirSync(path.dirname(job.dest), { recursive: true });
        args = ['clone', '--depth', '1', '--progress', '--', job.url, job.dest];
      } else {
        args = ['-C', job.dest, 'pull', '--ff-only', '--progress'];
      }
    } catch (err) {
      finalize(session, { error: err });
      return;
    }

    let child;
    try {
      child = spawnImpl(gitPath, args, {
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
        shell: false,
        // On POSIX a separate process group lets us kill git and its helpers
        // together. Windows uses `taskkill /T` instead.
        ...(platform !== 'win32' ? { detached: true } : {}),
      });
    } catch (err) {
      finalize(session, { error: err });
      return;
    }
    session.child = child;

    child.stderr?.on?.('data', (chunk) => {
      if (session.settled || active !== session) return;
      if (consumeChunk(session, String(chunk))) notify();
    });
    child.on?.('error', (err) => finalize(session, { error: err }));
    child.on?.('close', (code, signal) => finalize(session, { code, signal }));
  }

  function finalize(session, { code, signal, error } = {}) {
    if (session.settled) return;
    session.settled = true;
    if (active === session) active = null;

    const { job } = session;
    if (session.buffer) {
      consumeLine(session, session.buffer);
      session.buffer = '';
    }

    if (session.cancelled) {
      job.status = 'cancelled';
      job.phase = 'Cancelled';
      job.error = null;
    } else if (error) {
      job.status = 'failed';
      job.phase = 'Failed';
      job.error = spawnErrorMessage(error, gitPath);
    } else if (code === 0) {
      job.status = 'done';
      job.phase = job.kind === 'download' ? 'Cloned' : 'Updated';
      job.percent = 100;
      job.error = null;
    } else {
      job.status = 'failed';
      job.phase = 'Failed';
      job.error = summarizeGitError(session.lines, code ?? signal);
    }
    job.finishedAt = now();

    // A failed or cancelled clone must not leave a half-written folder behind.
    if (job.kind === 'download' && job.status !== 'done') cleanupClone(job);

    if (disposed) return;
    try {
      onFinish(snapshot(job));
    } catch {
      /* ignore listener errors */
    }
    pump();
    notify();
  }

  function pump() {
    if (disposed || active) return;
    for (let index = jobs.length - 1; index >= 0; index -= 1) {
      if (jobs[index].status === 'queued') {
        startJob(jobs[index]);
        return;
      }
    }
  }

  function enqueue({ repo, kind = 'download' } = {}) {
    if (disposed) return { ok: false, error: 'The download manager is shutting down.' };
    if (kind !== 'download' && kind !== 'update') {
      return { ok: false, error: `Unknown job kind: ${kind}` };
    }
    const identity = repoIdentity(repo);
    if (!identity) return { ok: false, error: 'Invalid repository for download.' };

    const duplicate = jobs.find(
      (job) => job.fullName === identity.fullName && ACTIVE_STATUSES.has(job.status),
    );
    if (duplicate) {
      return {
        ok: false,
        error: `A ${duplicate.kind} for ${identity.fullName} is already in progress.`,
        job: snapshot(duplicate),
      };
    }

    const dest = repoDir(libraryDir, identity.owner, identity.name);
    if (kind === 'download') {
      if (fsImpl.existsSync(dest)) {
        return {
          ok: false,
          error: `The folder already exists: ${dest}. Remove it or move it first.`,
        };
      }
    } else if (!fsImpl.existsSync(dest)) {
      return {
        ok: false,
        error: `The folder for ${identity.fullName} is missing. Download it again from the catalogue (d or R).`,
      };
    }

    const job = {
      id: `job-${++seq}`,
      kind,
      owner: identity.owner,
      name: identity.name,
      fullName: identity.fullName,
      url: identity.url,
      dest,
      repo: {
        fullName: identity.fullName,
        owner: identity.owner,
        name: identity.name,
        url: identity.url,
        description: typeof repo.description === 'string' ? repo.description : '',
        language: typeof repo.language === 'string' ? repo.language : null,
        stars: Number.isFinite(Number(repo.stars)) && repo.stars !== null ? Number(repo.stars) : null,
        forks: Number.isFinite(Number(repo.forks)) && repo.forks !== null ? Number(repo.forks) : null,
        periodStars:
          Number.isFinite(Number(repo.periodStars)) && repo.periodStars !== null
            ? Number(repo.periodStars)
            : null,
      },
      status: 'queued',
      phase: kind === 'download' ? 'Queued' : 'Queued for update',
      percent: null,
      error: null,
      createdAt: now(),
      startedAt: null,
      finishedAt: null,
    };
    jobs.unshift(job);
    pump();
    notify();
    return { ok: true, job: snapshot(job) };
  }

  function cancel(jobId) {
    const job = jobs.find((item) => item.id === jobId);
    if (!job) return { ok: false, error: 'Unknown job.' };

    if (job.status === 'queued') {
      job.status = 'cancelled';
      job.phase = 'Cancelled';
      job.finishedAt = now();
      if (!disposed) {
        try {
          onFinish(snapshot(job));
        } catch {
          /* ignore */
        }
        pump();
        notify();
      }
      return { ok: true, job: snapshot(job) };
    }

    if (active && active.job.id === jobId) {
      if (active.cancelled) return { ok: true, cancelling: true, job: snapshot(job) };
      active.cancelled = true;
      job.phase = 'Cancelling';
      try {
        stopProcess(active.child);
      } catch {
        /* ignore */
      }
      notify();
      return { ok: true, cancelling: true, job: snapshot(job) };
    }

    return { ok: false, error: 'That job has already finished.' };
  }

  function list() {
    return jobs.map(snapshot);
  }

  /** Stop any running git process; callbacks are suppressed from now on. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (active) {
      active.cancelled = true;
      try {
        stopProcess(active.child);
      } catch {
        /* ignore */
      }
      // Kill the whole tree first, then remove the partial clone. finalize()
      // runs the cleanup again when the child's close event arrives.
      if (active.job.kind === 'download') cleanupClone(active.job);
    }
    // Any queued jobs will never start.
    for (const job of jobs) {
      if (job.status === 'queued') {
        job.status = 'cancelled';
        job.phase = 'Cancelled';
        job.finishedAt = now();
      }
    }
  }

  return { enqueue, cancel, list, dispose, jobs };
}
