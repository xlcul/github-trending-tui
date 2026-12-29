import test from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs, main, HELP, VERSION } from '../src/cli.js';

function makeIo({ tty = false } = {}) {
  const out = { text: '' };
  const err = { text: '' };
  return {
    out,
    err,
    io: {
      stdin: { isTTY: tty },
      stdout: {
        isTTY: tty,
        write(chunk) {
          out.text += chunk;
          return true;
        },
      },
      stderr: {
        write(chunk) {
          err.text += chunk;
          return true;
        },
      },
      env: {},
    },
  };
}

test('parseArgs defaults to daily, zen and no JSON', () => {
  assert.deepEqual(parseArgs([]), {
    help: false,
    version: false,
    period: 'daily',
    browser: 'zen',
    zenPath: null,
    library: null,
    json: false,
    error: null,
  });
});

test('parseArgs accepts --library in both forms', () => {
  assert.equal(parseArgs(['--library', 'D:\\packages']).library, 'D:\\packages');
  assert.equal(parseArgs(['--library=D:\\packages']).library, 'D:\\packages');
  assert.match(parseArgs(['--library']).error, /--library needs a value/);
  assert.match(parseArgs(['--library', '--json']).error, /--library needs a value/);
  assert.match(parseArgs(['--library=']).error, /--library needs a value/);
});

test('parseArgs accepts period and browser flags in both forms', () => {
  const long = parseArgs(['--period', 'weekly', '--browser', 'default']);
  assert.equal(long.period, 'weekly');
  assert.equal(long.browser, 'default');
  assert.equal(long.error, null);

  const eq = parseArgs(['--period=monthly', '--browser=zen', '--zen=C:\\Zen\\zen.exe']);
  assert.equal(eq.period, 'monthly');
  assert.equal(eq.browser, 'zen');
  assert.equal(eq.zenPath, 'C:\\Zen\\zen.exe');

  const short = parseArgs(['-p', 'daily', '-b', 'default', '--zen', 'D:\\Zen\\zen.exe']);
  assert.equal(short.period, 'daily');
  assert.equal(short.browser, 'default');
  assert.equal(short.zenPath, 'D:\\Zen\\zen.exe');
});

test('parseArgs handles help, version and json', () => {
  const parsed = parseArgs(['--help', '--version', '--json']);
  assert.equal(parsed.help, true);
  assert.equal(parsed.version, true);
  assert.equal(parsed.json, true);
  assert.equal(parseArgs(['-h']).help, true);
  assert.equal(parseArgs(['-v']).version, true);
});

test('parseArgs reports invalid values and stray arguments', () => {
  assert.match(parseArgs(['--period', 'yearly']).error, /invalid period "yearly"/);
  assert.match(parseArgs(['--period=yearly']).error, /invalid period/);
  assert.match(parseArgs(['--browser', 'firefox']).error, /invalid browser "firefox"/);
  assert.match(parseArgs(['--period']).error, /--period needs a value/);
  assert.match(parseArgs(['--period', '--json']).error, /--period needs a value/);
  assert.match(parseArgs(['--zen']).error, /--zen needs a value/);
  assert.match(parseArgs(['--wat']).error, /unknown option "--wat"/);
  assert.match(parseArgs(['hello']).error, /unexpected argument "hello"/);
  assert.match(parseArgs(['--', 'x']).error, /unexpected argument "x"/);
  assert.equal(parseArgs(['--']).error, null);
});

test('main prints help and version without touching the network', async () => {
  let capture = makeIo();
  assert.equal(await main(['--help'], capture.io), 0);
  assert.equal(capture.out.text, HELP);
  assert.match(HELP, /GitHub Trending explorer TUI/);
  assert.match(HELP, /--period/);
  assert.match(HELP, /Little Zen/);
  assert.match(HELP, /--library/);
  assert.match(HELP, /Catalogue/);
  assert.match(HELP, /Downloads/);
  assert.match(HELP, /Shift\+D/);
  assert.match(HELP, /download the selected repository/i);
  assert.match(HELP, /Search GitHub by topic tag/);
  assert.match(HELP, /Filter by name, owner, language, #tag or description/);
  assert.match(HELP, /Cycle sort/);
  assert.match(HELP, /Add a repository by owner\/repo or a GitHub URL/);
  assert.match(HELP, /Clone a starred-only or missing package/);
  assert.match(HELP, /Star \/ unstar repository/);
  assert.match(HELP, /update all downloaded packages/);
  assert.match(HELP, /help overlay/i);
  assert.match(HELP, /retrieves more pages on demand/);

  capture = makeIo();
  assert.equal(await main(['--version'], capture.io), 0);
  assert.equal(capture.out.text, `${VERSION}\n`);
  assert.equal(VERSION, '1.2.0');
});

test('main returns exit code 2 and explains bad arguments', async () => {
  const capture = makeIo();
  assert.equal(await main(['--period', 'hourly'], capture.io), 2);
  assert.match(capture.err.text, /^ghtrend: invalid period "hourly"/);
  assert.match(capture.err.text, /--help/);
  assert.equal(capture.out.text, '');
});

test('main refuses to start the interactive UI without a TTY', async () => {
  const capture = makeIo({ tty: false });
  assert.equal(await main([], capture.io), 1);
  assert.match(capture.err.text, /needs a terminal \(TTY\)/);
  assert.match(capture.err.text, /--json/);
});
