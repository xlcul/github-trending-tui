import test from 'node:test';
import assert from 'node:assert/strict';

import { readClipboardText, readClipboardTextAsync } from '../src/clipboard.js';

test('readClipboardText uses platform clipboard commands and trims output', () => {
  const calls = [];
  const spawnSyncImpl = (command, args, options) => {
    calls.push({ command, args, options });
    if (command === 'wl-paste') return { status: 1, stdout: '' };
    return { status: 0, stdout: '  https://github.com/acme/widget\n' };
  };
  const text = readClipboardText({ platform: 'linux', spawnSyncImpl, env: { PATH: '/bin' } });
  assert.equal(text, 'https://github.com/acme/widget');
  assert.deepEqual(
    calls.map((call) => call.command),
    ['wl-paste', 'xclip'],
  );
  assert.equal(calls[0].options.encoding, 'utf8');
  assert.equal(calls[0].options.timeout, 1500);

  const mac = readClipboardText({
    platform: 'darwin',
    spawnSyncImpl: () => ({ status: 0, stdout: 'microsoft/vscode\n' }),
  });
  assert.equal(mac, 'microsoft/vscode');

  const windows = readClipboardText({
    platform: 'win32',
    spawnSyncImpl: (command) => ({
      status: 0,
      stdout: command === 'powershell.exe' ? '  acme/tool  ' : '',
    }),
  });
  assert.equal(windows, 'acme/tool');

  assert.equal(
    readClipboardText({
      platform: 'linux',
      spawnSyncImpl: () => ({ status: 1, stdout: '' }),
    }),
    '',
  );
});

test('readClipboardTextAsync prefers the OpenTUI host clipboard and disposes it', async () => {
  let disposed = 0;
  let spawnCalls = 0;
  const core = {
    createHostClipboard() {
      return {
        async read(options) {
          assert.deepEqual(options.preferredTypes, ['text/plain']);
          assert.equal(options.selection, 'clipboard');
          return {
            status: 'read',
            representation: {
              mimeType: 'text/plain',
              bytes: new TextEncoder().encode('  acme/from-host\n'),
            },
          };
        },
        async dispose() {
          disposed += 1;
        },
      };
    },
  };
  const text = await readClipboardTextAsync({
    core,
    platform: 'linux',
    spawnSyncImpl: () => {
      spawnCalls += 1;
      return { status: 0, stdout: 'should not be called' };
    },
  });
  assert.equal(text, 'acme/from-host');
  assert.equal(disposed, 1);
  assert.equal(spawnCalls, 0);
});

test('readClipboardTextAsync falls back to platform tools when the host clipboard is unavailable', async () => {
  let disposed = 0;
  const core = {
    createHostClipboard() {
      return {
        async read() {
          return { status: 'unsupported' };
        },
        async dispose() {
          disposed += 1;
        },
      };
    },
  };
  const text = await readClipboardTextAsync({
    core,
    platform: 'linux',
    spawnSyncImpl: (command, args) => {
      assert.equal(command, 'wl-paste');
      assert.deepEqual(args, ['--no-newline']);
      return { status: 0, stdout: '  fallback/repo \n' };
    },
  });
  assert.equal(text, 'fallback/repo');
  assert.equal(disposed, 1);

  const empty = await readClipboardTextAsync({
    core: {
      createHostClipboard: () => ({
        async read() {
          return { status: 'empty' };
        },
        async dispose() {},
      }),
    },
    platform: 'linux',
    spawnSyncImpl: () => ({ status: 1, stdout: '' }),
  });
  assert.equal(empty, '');
});
