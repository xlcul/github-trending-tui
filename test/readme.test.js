import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  resolveReadmeImageUrl,
  isBadgeOrVectorUrl,
  isSupportedRasterImage,
  parseReadmeBlocks,
  loadLocalReadme,
  fetchReadme,
  createReadmeCache,
} from '../src/readme.js';

describe('readme URL resolution and classification', () => {
  it('rewrites GitHub blob URLs and relative paths to raw URLs', () => {
    const blob = resolveReadmeImageUrl(
      'https://github.com/acme/demo/blob/main/docs/hero.png?raw=true',
    );
    assert.equal(blob.src, 'https://raw.githubusercontent.com/acme/demo/main/docs/hero.png');
    assert.equal(blob.isLocal, false);

    const rel = resolveReadmeImageUrl('./assets/screenshot.webp', {
      owner: 'acme',
      repo: 'demo',
      branch: 'main',
    });
    assert.equal(rel.src, 'https://raw.githubusercontent.com/acme/demo/main/assets/screenshot.webp');
    assert.equal(rel.isLocal, false);
  });

  it('prefers existing local files when localDir is provided and blocks traversal', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ghtrend-readme-'));
    try {
      mkdirSync(path.join(dir, 'docs'));
      const imgPath = path.join(dir, 'docs', 'ui.png');
      writeFileSync(imgPath, Buffer.from([137, 80, 78, 71]));

      const local = resolveReadmeImageUrl('./docs/ui.png', {
        owner: 'acme',
        repo: 'demo',
        localDir: dir,
      });
      assert.equal(local.src, imgPath);
      assert.equal(local.isLocal, true);

      const escaped = resolveReadmeImageUrl('../../etc/passwd.png', {
        owner: 'acme',
        repo: 'demo',
        localDir: dir,
      });
      assert.equal(escaped.isLocal, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('classifies badges/SVGs vs raster screenshots accurately', () => {
    assert.equal(isBadgeOrVectorUrl('https://img.shields.io/badge/license-MIT-green'), true);
    assert.equal(isBadgeOrVectorUrl('https://raw.githubusercontent.com/a/b/main/logo.svg'), true);
    assert.equal(
      isBadgeOrVectorUrl('https://github.com/a/b/actions/workflows/ci.yml/badge.svg'),
      true,
    );
    assert.equal(isBadgeOrVectorUrl('https://raw.githubusercontent.com/a/b/main/demo.png'), false);

    assert.equal(isSupportedRasterImage('https://example.com/shot.png'), true);
    assert.equal(isSupportedRasterImage('https://github.com/user-attachments/assets/abc-123'), true);
    assert.equal(isSupportedRasterImage('https://example.com/diagram.svg'), false);
  });
});

describe('parseReadmeBlocks', () => {
  it('interleaves markdown, compact badges, and raster screenshots while preserving code fences', () => {
    const md = [
      '# Awesome Tool',
      '',
      '[![CI](https://img.shields.io/badge/ci-passing-green)](https://github.com/acme/demo/actions) ![License](https://img.shields.io/badge/license-MIT-blue)',
      '',
      'A fast terminal tool.',
      '',
      '![Main screenshot](./docs/main.png)',
      '',
      '```markdown',
      '![Inside code fence](./docs/not-an-image.png)',
      '```',
      '',
      '<p align="center">',
      '  <img src="https://github.com/acme/demo/blob/main/docs/second.webp" alt="Second view" />',
      '</p>',
      '',
      '<!-- hidden comment -->',
      'Done.',
    ].join('\n');

    const parsed = parseReadmeBlocks(md, { owner: 'acme', repo: 'demo', branch: 'main' });
    assert.equal(parsed.totalRasterImages, 2);
    assert.equal(parsed.hiddenImages, 0);

    const types = parsed.blocks.map((b) => b.type);
    assert.deepEqual(types, ['markdown', 'badges', 'markdown', 'image', 'markdown', 'image', 'markdown']);

    assert.equal(parsed.blocks[1].items.length, 2);
    assert.equal(parsed.blocks[1].items[0].label, 'CI');
    assert.equal(
      parsed.blocks[3].src,
      'https://raw.githubusercontent.com/acme/demo/main/docs/main.png',
    );
    assert.equal(parsed.blocks[3].alt, 'Main screenshot');
    assert.ok(parsed.blocks[4].content.includes('![Inside code fence](./docs/not-an-image.png)'));
    assert.equal(
      parsed.blocks[5].src,
      'https://raw.githubusercontent.com/acme/demo/main/docs/second.webp',
    );
    assert.equal(parsed.blocks[5].alt, 'Second view');
    assert.equal(parsed.blocks[6].content, 'Done.');
  });

  it('respects maxImages cap and reports hiddenImages count', () => {
    const md = [
      '![One](./1.png)',
      '![Two](./2.png)',
      '![Three](./3.png)',
    ].join('\n\n');

    const parsed = parseReadmeBlocks(md, { owner: 'acme', repo: 'demo', maxImages: 2 });
    assert.equal(parsed.totalRasterImages, 3);
    assert.equal(parsed.hiddenImages, 1);
    assert.equal(parsed.blocks.filter((b) => b.type === 'image').length, 2);
  });

  it('converts HTML <a>, <picture>, headings, lists, details/summary, formatting and entities while preserving code', () => {
    const htmlMd = [
      '<p align="center">',
      '  <h1>Project &amp; Docs</h1>',
      '  <a href="https://example.com/docs" target="_blank">Read <b>the docs</b></a> · <a href="./GUIDE.md">Guide</a> · <a href="#top">Back to top</a>',
      '  <a name="anchor-only"></a>',
      '</p>',
      '',
      '<picture>',
      '  <source media="(prefers-color-scheme: dark)" srcset="./docs/dark.png">',
      '  <img alt="Hero" src="./docs/light.png">',
      '</picture>',
      '',
      '<a href="https://example.com">',
      '  <img src="https://img.shields.io/badge/test-pass-green" alt="Tests" />',
      '</a>',
      '',
      '<details><summary>More info</summary><ul><li>Press <kbd>Enter</kbd></li></ul></details>',
      '',
      'Inline code stays verbatim: `<a href="raw">keep</a>`.',
      '',
      '```html',
      '<a href="https://keep.me">verbatim</a>',
      '```',
    ].join('\n');

    const parsed = parseReadmeBlocks(htmlMd, { owner: 'acme', repo: 'demo', branch: 'main' });
    const mdText = parsed.blocks
      .filter((b) => b.type === 'markdown')
      .map((b) => b.content)
      .join('\n');

    assert.ok(mdText.includes('# Project & Docs'));
    assert.ok(mdText.includes('[Read **the docs**](https://example.com/docs)'));
    assert.ok(mdText.includes('[Guide](https://github.com/acme/demo/blob/main/GUIDE.md)'));
    assert.ok(mdText.includes('Back to top'));
    assert.ok(!mdText.includes('target="_blank"'));
    assert.ok(!mdText.includes('anchor-only'));
    assert.ok(mdText.includes('**▸ More info**'));
    assert.ok(mdText.includes('- Press `Enter`'));
    assert.ok(mdText.includes('`<a href="raw">keep</a>`'));
    assert.ok(mdText.includes('<a href="https://keep.me">verbatim</a>'));

    const images = parsed.blocks.filter((b) => b.type === 'image');
    assert.equal(images.length, 1);
    assert.equal(images[0].src, 'https://raw.githubusercontent.com/acme/demo/main/docs/dark.png');
    assert.equal(images[0].alt, 'Hero');

    const badges = parsed.blocks.filter((b) => b.type === 'badges');
    assert.equal(badges.length, 1);
    assert.equal(badges[0].items[0].label, 'Tests');
    assert.equal(badges[0].items[0].url, 'https://example.com');
  });
});

describe('fetchReadme and cache', () => {
  it('loads local README without network when cloned', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ghtrend-local-'));
    try {
      writeFileSync(path.join(dir, 'README.md'), '# Local Copy\n');
      const local = loadLocalReadme(dir);
      assert.equal(local?.source, 'local');
      assert.equal(local?.content, '# Local Copy\n');

      let networkCalled = false;
      const result = await fetchReadme({
        owner: 'acme',
        repo: 'demo',
        localDir: dir,
        fetchImpl: async () => {
          networkCalled = true;
          throw new Error('should not fetch');
        },
      });
      assert.equal(networkCalled, false);
      assert.equal(result.source, 'local');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to raw.githubusercontent.com when API returns 403', async () => {
    const urls = [];
    const result = await fetchReadme({
      owner: 'acme',
      repo: 'demo',
      fetchImpl: async (url) => {
        urls.push(String(url));
        if (String(url).includes('api.github.com')) {
          return { ok: false, status: 403, text: async () => 'rate limited' };
        }
        return { ok: true, status: 200, text: async () => '# Raw README' };
      },
    });
    assert.equal(result.source, 'raw');
    assert.equal(result.content, '# Raw README');
    assert.equal(urls.length, 2);
  });

  it('evicts oldest entries and expires TTL in createReadmeCache', () => {
    const cache = createReadmeCache({ maxEntries: 2, ttlMs: 1000 });
    cache.set('a', { content: 'A' }, 100);
    cache.set('b', { content: 'B' }, 100);
    assert.equal(cache.get('a', 200)?.content, 'A'); // refresh 'a'
    cache.set('c', { content: 'C' }, 200); // evicts 'b'
    assert.equal(cache.get('b', 300), null);
    assert.equal(cache.get('a', 300)?.content, 'A');
    assert.equal(cache.get('a', 1500), null); // expired
  });
});
