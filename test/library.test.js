import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  normalizeTag,
  normalizeTags,
  parseTags,
  defaultTags,
  MAX_TAGS,
  MAX_TAG_LENGTH,
} from '../src/tags.js';
import {
  MANIFEST_FILE,
  resolveLibraryDir,
  repoDir,
  readManifest,
  writeManifest,
  listCatalogue,
  makeCatalogueEntry,
  addCatalogueEntry,
  updateCatalogueEntry,
  touchCatalogueEntry,
  removeCatalogueEntry,
  removePackage,
  parseRepoInput,
} from '../src/library.js';

function tempLibrary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghtrend-library-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const REPO = {
  rank: 1,
  owner: 'acme',
  name: 'widget',
  fullName: 'acme/widget',
  url: 'https://github.com/acme/widget',
  description: 'Fast & small widget',
  language: 'Python',
  languageColor: '#3572A5',
  stars: 22565,
  forks: 2956,
  periodStars: 1851,
  periodWord: 'today',
};

/* -------------------------------------------------------------------------- */
/* Tags                                                                        */
/* -------------------------------------------------------------------------- */

test('normalizeTag lowercases, hyphenates and cleans tags', () => {
  assert.equal(normalizeTag(' Machine Learning '), 'machine-learning');
  assert.equal(normalizeTag('#AI'), 'ai');
  assert.equal(normalizeTag('C++'), 'c++');
  assert.equal(normalizeTag('  Web   Dev!! '), 'web-dev');
  assert.equal(normalizeTag('....'), '');
  assert.equal(normalizeTag(null), '');
  assert.equal(normalizeTag(undefined), '');
  const long = normalizeTag('x'.repeat(80));
  assert.equal(long.length, MAX_TAG_LENGTH);
});

test('parseTags splits on commas, cleans and de-duplicates', () => {
  assert.deepEqual(parseTags('ai, agents,  ai , #CLI'), ['ai', 'agents', 'cli']);
  assert.deepEqual(parseTags(''), []);
  assert.deepEqual(parseTags('   ,  ,'), []);
  assert.deepEqual(parseTags(['AI', 'ai', 'Tools']), ['ai', 'tools']);
  assert.deepEqual(parseTags('one\ntwo'), ['one', 'two']);
});

test('normalizeTags caps the number of tags', () => {
  const many = Array.from({ length: MAX_TAGS + 5 }, (_, i) => `tag-${i}`);
  assert.equal(normalizeTags(many).length, MAX_TAGS);
});

test('defaultTags uses the language plus "trending"', () => {
  assert.deepEqual(defaultTags({ language: 'Jupyter Notebook' }), ['jupyter-notebook', 'trending']);
  assert.deepEqual(defaultTags({ language: null }), ['trending']);
  assert.deepEqual(defaultTags({}), ['trending']);
});

/* -------------------------------------------------------------------------- */
/* Library                                                                     */
/* -------------------------------------------------------------------------- */

test('resolveLibraryDir defaults to ~/Projects/github and honours the env override', () => {
  assert.equal(
    resolveLibraryDir({ env: {}, home: path.join('C:', 'Users', 'me') }),
    path.join(path.join('C:', 'Users', 'me'), 'Projects', 'github'),
  );
  assert.equal(
    resolveLibraryDir({ env: { GHTREND_LIBRARY_DIR: 'D:\\packages' }, home: 'C:\\Users\\me' }),
    path.resolve('D:\\packages'),
  );
  assert.equal(
    resolveLibraryDir({ env: { GHTREND_LIBRARY_DIR: '   ' }, home: '/home/me' }),
    path.join('/home/me', 'Projects', 'github'),
  );
});

test('makeCatalogueEntry captures trending metadata and default tags', () => {
  const entry = makeCatalogueEntry(REPO, { now: 123456 });
  assert.equal(entry.id, 'acme/widget');
  assert.equal(entry.owner, 'acme');
  assert.equal(entry.name, 'widget');
  assert.equal(entry.fullName, 'acme/widget');
  assert.equal(entry.url, 'https://github.com/acme/widget');
  assert.equal(entry.description, 'Fast & small widget');
  assert.equal(entry.language, 'Python');
  assert.equal(entry.stars, 22565);
  assert.deepEqual(entry.tags, ['python', 'trending']);
  assert.equal(entry.path, 'acme/widget');
  assert.equal(entry.downloadedAt, 123456);
  assert.equal(entry.updatedAt, null);

  const custom = makeCatalogueEntry(REPO, { tags: ['AI', 'ai', 'web'], now: 1 });
  assert.deepEqual(custom.tags, ['ai', 'web']);
  assert.throws(() => makeCatalogueEntry({ fullName: '../escape' }), /Invalid repository/);
});

test('catalogue entries persist in the manifest and report folder availability', (t) => {
  const lib = tempLibrary(t);
  const manifestFile = path.join(lib, MANIFEST_FILE);

  assert.deepEqual(listCatalogue(lib), []);
  assert.equal(fs.existsSync(manifestFile), false);

  const entry = makeCatalogueEntry(REPO, { now: 1000 });
  let entries = addCatalogueEntry(lib, entry);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].available, false, 'folder has not been created yet');
  assert.equal(fs.existsSync(manifestFile), true);

  fs.mkdirSync(repoDir(lib, 'acme', 'widget'), { recursive: true });
  entries = listCatalogue(lib);
  assert.equal(entries[0].available, true);

  const stored = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  assert.equal(stored.version, 1);
  assert.equal(stored.repos.length, 1);
  assert.equal(stored.repos[0].fullName, 'acme/widget');
  assert.equal(stored.repos[0].id, 'acme/widget');
  assert.equal('available' in stored.repos[0], false, 'derived fields are not persisted');
});

test('adding an existing repository keeps its download date and merges tags', (t) => {
  const lib = tempLibrary(t);
  let entries = addCatalogueEntry(lib, makeCatalogueEntry(REPO, { tags: ['cli', 'custom'], now: 1000 }));
  const again = makeCatalogueEntry(
    { ...REPO, description: 'Updated description', stars: 30000 },
    { tags: ['python', 'trending'], now: 5000 },
  );
  entries = addCatalogueEntry(lib, again);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].downloadedAt, 1000, 'original download date survives');
  assert.equal(entries[0].description, 'Updated description');
  assert.equal(entries[0].stars, 30000);
  assert.deepEqual(entries[0].tags, ['cli', 'custom', 'python', 'trending']);
});

test('updateCatalogueEntry can edit tags and timestamps; missing ids are ignored', (t) => {
  const lib = tempLibrary(t);
  addCatalogueEntry(lib, makeCatalogueEntry(REPO, { now: 1000 }));

  let entries = updateCatalogueEntry(lib, 'acme/widget', { tags: parseTags('ai, Agents') });
  assert.deepEqual(entries[0].tags, ['ai', 'agents']);

  entries = touchCatalogueEntry(lib, 'acme/widget', { updatedAt: 9000 });
  assert.equal(entries[0].updatedAt, 9000);
  assert.equal(entries[0].downloadedAt, 1000);

  entries = updateCatalogueEntry(lib, 'nobody/nothing', { tags: ['x'] });
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0].tags, ['ai', 'agents']);

  entries = removeCatalogueEntry(lib, 'acme/widget');
  assert.deepEqual(entries, []);
  assert.deepEqual(readManifest(lib).repos, []);
});

test('removePackage deletes the folder and entry and prunes empty owner folders', (t) => {
  const lib = tempLibrary(t);
  const dir = repoDir(lib, 'acme', 'widget');
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), 'hello');
  addCatalogueEntry(lib, makeCatalogueEntry(REPO, { now: 1000 }));
  // A second repository by the same owner keeps its owner folder.
  const otherDir = repoDir(lib, 'acme', 'other');
  fs.mkdirSync(otherDir, { recursive: true });
  addCatalogueEntry(lib, makeCatalogueEntry({ ...REPO, name: 'other', fullName: 'acme/other' }, { now: 1000 }));

  let entries = removePackage(lib, { owner: 'acme', name: 'widget', fullName: 'acme/widget' });
  assert.equal(fs.existsSync(dir), false, 'package folder is removed');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].fullName, 'acme/other');
  assert.equal(fs.existsSync(path.dirname(otherDir)), true, 'owner folder stays while another package uses it');

  entries = removePackage(lib, { owner: 'acme', name: 'other', fullName: 'acme/other' });
  assert.deepEqual(entries, []);
  assert.equal(fs.existsSync(otherDir), false);
  assert.equal(fs.existsSync(path.join(lib, 'acme')), false, 'empty owner folder is pruned');
  assert.equal(fs.existsSync(path.join(lib, MANIFEST_FILE)), true);
});

test('removePackage still drops the catalogue entry when the folder is already gone', (t) => {
  const lib = tempLibrary(t);
  addCatalogueEntry(lib, makeCatalogueEntry(REPO, { now: 1000 }));
  const entries = removePackage(lib, { owner: 'acme', name: 'widget', fullName: 'acme/widget' });
  assert.deepEqual(entries, []);
});

test('removePackage rejects invalid identities', (t) => {
  const lib = tempLibrary(t);
  assert.throws(() => removePackage(lib, { fullName: '../outside' }), /invalid package identity/i);
  assert.throws(() => removePackage(lib, { owner: '..', name: 'outside' }), /invalid package identity/i);
  assert.throws(() => removePackage(lib, { owner: 'a/b', name: 'c' }), /invalid package identity/i);
});

test('parseRepoInput accepts owner/repo and GitHub URLs', () => {
  const expected = {
    ok: true,
    repo: {
      owner: 'microsoft',
      name: 'vscode',
      fullName: 'microsoft/vscode',
      url: 'https://github.com/microsoft/vscode',
    },
  };
  for (const input of [
    'microsoft/vscode',
    '  microsoft/vscode  ',
    'microsoft/vscode/',
    'microsoft/vscode.git',
    'github.com/microsoft/vscode',
    'www.github.com/microsoft/vscode',
    'https://github.com/microsoft/vscode',
    'https://github.com/microsoft/vscode/',
    'https://github.com/microsoft/vscode.git',
    'http://www.github.com/microsoft/vscode/',
    'https://github.com/microsoft/vscode?tab=readme',
  ]) {
    assert.deepEqual(parseRepoInput(input), expected, `${input} should parse`);
  }
  assert.deepEqual(parseRepoInput('acme/my.repo_1-x'), {
    ok: true,
    repo: {
      owner: 'acme',
      name: 'my.repo_1-x',
      fullName: 'acme/my.repo_1-x',
      url: 'https://github.com/acme/my.repo_1-x',
    },
  });
});

test('parseRepoInput rejects empty, unsafe, non-GitHub and extra-path input', () => {
  assert.match(parseRepoInput('').error, /Enter owner\/repo/);
  assert.match(parseRepoInput('   ').error, /Enter owner\/repo/);
  assert.match(parseRepoInput('just-a-name').error, /Use owner\/repo/);
  assert.match(parseRepoInput('a/b/c').error, /Use owner\/repo/);
  assert.match(parseRepoInput('https://gitlab.com/acme/widget').error, /Use owner\/repo/);
  assert.match(parseRepoInput('https://github.com/acme/widget/issues').error, /repository URL/);
  assert.match(parseRepoInput('https://github.com/acme').error, /repository URL/);
  assert.match(parseRepoInput('../widget').error, /may only contain/);
  assert.match(parseRepoInput('acme/..').error, /may only contain/);
  assert.match(parseRepoInput('ac me/widget').error, /may only contain/);
  assert.match(parseRepoInput('acme/wid get').error, /may only contain/);
  assert.match(parseRepoInput('https://github.com/acme/wid%20get').error, /may only contain/);
  assert.match(parseRepoInput(`https://github.com/acme/${'x'.repeat(300)}`).error, /too long/);
});

test('readManifest tolerates a missing, corrupt or hostile manifest', (t) => {
  const lib = tempLibrary(t);
  fs.writeFileSync(path.join(lib, MANIFEST_FILE), '{not json');
  assert.deepEqual(readManifest(lib), { version: 1, repos: [] });

  fs.writeFileSync(
    path.join(lib, MANIFEST_FILE),
    JSON.stringify({
      version: 99,
      repos: [
        'nonsense',
        { owner: '..', name: 'escape', tags: ['x'] },
        { owner: 'good', name: 'repo', tags: 'not-an-array', downloadedAt: 'oops' },
        { owner: 'good', name: 'repo', description: 'second wins', tags: ['#One', 'two'] },
      ],
    }),
  );
  const manifest = readManifest(lib);
  assert.equal(manifest.version, 1);
  assert.equal(manifest.repos.length, 1);
  assert.equal(manifest.repos[0].fullName, 'good/repo');
  assert.equal(manifest.repos[0].description, 'second wins');
  assert.deepEqual(manifest.repos[0].tags, ['one', 'two']);
  assert.equal(manifest.repos[0].downloadedAt, null);
});

test('writeManifest round-trips and never writes non-github URLs or bad folders', (t) => {
  const lib = tempLibrary(t);
  writeManifest(lib, {
    version: 1,
    repos: [
      {
        owner: 'good',
        name: 'repo',
        url: 'javascript:alert(1)',
        tags: ['ok'],
        path: '../../etc',
      },
    ],
  });
  const entries = listCatalogue(lib);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].url, 'https://github.com/good/repo');
  assert.equal(entries[0].path, 'good/repo');
});
