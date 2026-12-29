import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import {
  zenCandidates,
  resolveZen,
  openInZen,
  openInDefaultBrowser,
  openUrl,
  openFolderInExplorer,
  resolveExplorer,
} from '../src/browser.js';

function makeSpawn() {
  const calls = [];
  let errorHandler = null;
  let unrefCalled = false;
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args, options });
    return {
      on(event, handler) {
        if (event === 'error') errorHandler = handler;
      },
      unref() {
        unrefCalled = true;
      },
    };
  };
  return {
    spawnImpl,
    calls,
    get unrefCalled() {
      return unrefCalled;
    },
    emitError(error) {
      errorHandler?.(error);
    },
  };
}

test('zenCandidates lists platform-specific install locations', () => {
  const win = zenCandidates({
    platform: 'win32',
    env: {
      LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
      ProgramFiles: 'C:\\Program Files',
      'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    },
  });
  assert.equal(win[0], path.join('C:\\Users\\me\\AppData\\Local', 'Zen Browser', 'zen.exe'));
  assert.ok(win.includes(path.join('C:\\Program Files', 'Zen Browser', 'zen.exe')));
  assert.ok(win.includes(path.join('C:\\Program Files (x86)', 'Zen Browser', 'zen.exe')));

  const mac = zenCandidates({ platform: 'darwin', env: {}, home: '/Users/me' });
  assert.ok(mac.includes('/Applications/Zen Browser.app/Contents/MacOS/zen'));
  assert.ok(mac.includes('/Users/me/Applications/Zen Browser.app/Contents/MacOS/zen'));

  const linux = zenCandidates({ platform: 'linux', env: { HOME: '/home/me' }, home: '/home/me' });
  assert.ok(linux.includes('/usr/bin/zen'));
  assert.ok(linux.includes('/home/me/.local/bin/zen'));
});

test('resolveZen prefers the explicit env override', () => {
  const target = 'D:\\Apps\\Zen\\zen.exe';
  const resolved = resolveZen({
    env: { GHTREND_ZEN_PATH: target },
    platform: 'win32',
    exists: (candidate) => candidate === target,
  });
  assert.deepEqual(resolved, { path: target, source: 'env' });
});

test('an invalid env override does not silently fall back', () => {
  const resolved = resolveZen({
    env: { GHTREND_ZEN_PATH: 'D:\\missing\\zen.exe' },
    platform: 'win32',
    exists: () => false,
  });
  assert.equal(resolved, null);
});

test('resolveZen finds a known install location', () => {
  const local = 'C:\\Users\\me\\AppData\\Local';
  const expected = path.join(local, 'Zen Browser', 'zen.exe');
  const resolved = resolveZen({
    env: { LOCALAPPDATA: local, ProgramFiles: 'C:\\Program Files' },
    platform: 'win32',
    exists: (candidate) => candidate === expected,
  });
  assert.deepEqual(resolved, { path: expected, source: 'known' });
});

test('resolveZen falls back to searching PATH', () => {
  const bin = path.join('C:\\Tools', 'zen.exe');
  const resolved = resolveZen({
    env: { PATH: 'C:\\Windows;C:\\Tools', PATHEXT: '.EXE;.CMD' },
    platform: 'win32',
    exists: (candidate) => candidate === bin,
  });
  assert.deepEqual(resolved, { path: bin, source: 'path' });
  assert.equal(
    resolveZen({
      env: { PATH: 'C:\\Windows' },
      platform: 'win32',
      exists: () => false,
    }),
    null,
  );
});

test('openInZen launches zen.exe with -url so Little Zen receives the link', () => {
  const exe = 'C:\\Users\\me\\AppData\\Local\\Zen Browser\\zen.exe';
  const spawn = makeSpawn();
  const url = 'https://github.com/owner/repo';

  const result = openInZen(url, {
    env: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' },
    platform: 'win32',
    exists: (candidate) => candidate === exe,
    spawnImpl: spawn.spawnImpl,
  });

  assert.equal(result.ok, true);
  assert.equal(result.zenPath, exe);
  assert.equal(spawn.calls.length, 1);
  const call = spawn.calls[0];
  assert.equal(call.command, exe);
  assert.deepEqual(call.args, ['-url', url]);
  assert.equal(call.options.detached, true);
  assert.equal(call.options.stdio, 'ignore');
  assert.equal(call.options.windowsHide, true);
  assert.equal(call.options.shell, false);
  assert.equal(spawn.unrefCalled, true);
});

test('openInZen accepts an explicit zenPath option', () => {
  const exe = 'D:\\Portable\\Zen\\zen.exe';
  const spawn = makeSpawn();
  const result = openInZen('https://github.com/a/b', {
    env: {},
    platform: 'win32',
    zenPath: exe,
    exists: (candidate) => candidate === exe,
    spawnImpl: spawn.spawnImpl,
  });
  assert.equal(result.ok, true);
  assert.equal(spawn.calls[0].command, exe);
});

test('openInZen reports a missing Zen install without spawning anything', () => {
  const spawn = makeSpawn();
  const result = openInZen('https://github.com/a/b', {
    env: { PATH: '' },
    platform: 'win32',
    exists: () => false,
    spawnImpl: spawn.spawnImpl,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /Zen Browser was not found/);
  assert.match(result.error, /GHTREND_ZEN_PATH/);
  assert.equal(spawn.calls.length, 0);
});

test('openInZen reports a bad explicit path clearly', () => {
  const spawn = makeSpawn();
  const result = openInZen('https://github.com/a/b', {
    env: {},
    platform: 'win32',
    zenPath: 'Z:\\nowhere\\zen.exe',
    exists: () => false,
    spawnImpl: spawn.spawnImpl,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /Z:\\nowhere\\zen\.exe/);
  assert.equal(spawn.calls.length, 0);
});

test('openInZen forwards asynchronous spawn errors to onError', () => {
  const exe = 'D:\\Zen\\zen.exe';
  const spawn = makeSpawn();
  const errors = [];
  const result = openInZen('https://github.com/a/b', {
    platform: 'win32',
    zenPath: exe,
    exists: () => true,
    spawnImpl: spawn.spawnImpl,
    onError: (err) => errors.push(err),
  });
  assert.equal(result.ok, true);
  const boom = new Error('spawn EACCES');
  spawn.emitError(boom);
  assert.deepEqual(errors, [boom]);
});

test('openInZen returns ok:false when spawning throws synchronously', () => {
  const result = openInZen('https://github.com/a/b', {
    platform: 'win32',
    zenPath: 'D:\\Zen\\zen.exe',
    exists: () => true,
    spawnImpl: () => {
      throw new Error('spawn ENOENT');
    },
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /spawn ENOENT/);
});

test('default browser commands differ per platform', () => {
  const url = 'https://github.com/a/b?x=1&y=2';

  let spawn = makeSpawn();
  openInDefaultBrowser(url, { platform: 'win32', spawnImpl: spawn.spawnImpl });
  assert.equal(spawn.calls[0].command, 'cmd.exe');
  assert.deepEqual(spawn.calls[0].args, ['/c', 'start', '', url]);
  assert.equal(spawn.calls[0].options.detached, true);

  spawn = makeSpawn();
  openInDefaultBrowser(url, { platform: 'darwin', spawnImpl: spawn.spawnImpl });
  assert.equal(spawn.calls[0].command, 'open');
  assert.deepEqual(spawn.calls[0].args, [url]);

  spawn = makeSpawn();
  openInDefaultBrowser(url, { platform: 'linux', spawnImpl: spawn.spawnImpl });
  assert.equal(spawn.calls[0].command, 'xdg-open');
  assert.deepEqual(spawn.calls[0].args, [url]);
});

test('openFolderInExplorer opens folders in the platform file manager', () => {
  const folder = 'C:\\Users\\me\\Projects\\github\\acme\\widget';

  let spawn = makeSpawn();
  let result = openFolderInExplorer(folder, {
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    exists: () => true,
    spawnImpl: spawn.spawnImpl,
  });
  assert.equal(result.ok, true);
  assert.equal(spawn.calls[0].command, 'C:\\Windows\\explorer.exe');
  assert.deepEqual(spawn.calls[0].args, [folder]);
  assert.equal(spawn.calls[0].options.detached, true);
  assert.equal(spawn.calls[0].options.windowsHide, false, 'Explorer needs a visible window');
  assert.equal(spawn.calls[0].options.shell, false);
  assert.equal(spawn.unrefCalled, true);

  // Without a usable SystemRoot it falls back to the PATH name, and paths
  // are normalized to backslashes.
  spawn = makeSpawn();
  result = openFolderInExplorer('C:/Users/me/Projects/github/acme/widget', {
    platform: 'win32',
    env: {},
    exists: () => true,
    spawnImpl: spawn.spawnImpl,
  });
  assert.equal(result.ok, true);
  assert.equal(spawn.calls[0].command, 'explorer.exe');
  assert.deepEqual(spawn.calls[0].args, [folder]);

  spawn = makeSpawn();
  openFolderInExplorer(folder, { platform: 'darwin', exists: () => true, spawnImpl: spawn.spawnImpl });
  assert.equal(spawn.calls[0].command, 'open');
  assert.deepEqual(spawn.calls[0].args, [folder]);

  spawn = makeSpawn();
  openFolderInExplorer(folder, { platform: 'linux', exists: () => true, spawnImpl: spawn.spawnImpl });
  assert.equal(spawn.calls[0].command, 'xdg-open');
  assert.deepEqual(spawn.calls[0].args, [folder]);
});

test('resolveExplorer uses the absolute explorer.exe under SystemRoot or windir', () => {
  assert.equal(
    resolveExplorer({
      env: { SystemRoot: 'C:\\Windows', windir: 'D:\\Other' },
      exists: () => true,
    }),
    'C:\\Windows\\explorer.exe',
  );
  // Falls through to windir/WINDIR when SystemRoot's copy is missing.
  assert.equal(
    resolveExplorer({
      env: { SystemRoot: 'C:\\Missing', windir: 'D:\\Win', WINDIR: 'E:\\Win' },
      exists: (candidate) => candidate === 'E:\\Win\\explorer.exe',
    }),
    'E:\\Win\\explorer.exe',
  );
  // No usable environment: fall back to the PATH-resolved name.
  assert.equal(resolveExplorer({ env: {}, exists: () => true }), 'explorer.exe');
  assert.equal(
    resolveExplorer({ env: { SystemRoot: 'C:\\Missing' }, exists: () => false }),
    'explorer.exe',
  );
});

test('openFolderInExplorer reports a missing folder without spawning', () => {
  const spawn = makeSpawn();
  const result = openFolderInExplorer('C:\\missing\\folder', {
    platform: 'win32',
    exists: () => false,
    spawnImpl: spawn.spawnImpl,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /Folder not found/);
  assert.equal(spawn.calls.length, 0);
});

test('openUrl routes to Zen by default and to the system browser on demand', () => {
  const exe = 'D:\\Zen\\zen.exe';
  const base = { platform: 'win32', zenPath: exe, exists: () => true };
  const url = 'https://github.com/a/b';

  let spawn = makeSpawn();
  let result = openUrl(url, { ...base, spawnImpl: spawn.spawnImpl });
  assert.equal(result.ok, true);
  assert.equal(spawn.calls[0].command, exe);
  assert.deepEqual(spawn.calls[0].args, ['-url', url]);

  spawn = makeSpawn();
  result = openUrl(url, { ...base, browser: 'default', spawnImpl: spawn.spawnImpl });
  assert.equal(result.ok, true);
  assert.equal(spawn.calls[0].command, 'cmd.exe');
  assert.deepEqual(spawn.calls[0].args, ['/c', 'start', '', url]);
});
