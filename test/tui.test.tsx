import React from 'react';
import { describe, it, expect } from 'bun:test';
import { testRender } from '@opentui/react/test-utils';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { App } from '../src/tui/App.tsx';

const SAMPLE_REPOS = [
  {
    owner: 'acme',
    name: 'horizon',
    fullName: 'acme/horizon',
    url: 'https://github.com/acme/horizon',
    description: 'Fast terminal radar for GitHub Trending.',
    language: 'TypeScript',
    languageColor: '#3178c6',
    stars: 12450,
    forks: 840,
    periodStars: 920,
    periodWord: 'today',
  },
  {
    owner: 'acme',
    name: 'anvil',
    fullName: 'acme/anvil',
    url: 'https://github.com/acme/anvil',
    description: 'Zero-overhead build system in Rust.',
    language: 'Rust',
    languageColor: '#dea584',
    stars: 5300,
    forks: 210,
    periodStars: 310,
    periodWord: 'today',
  },
];

const SAMPLE_README = [
  '# Horizon',
  '',
  '![CI](https://img.shields.io/badge/CI-passing-green) ![MIT](https://img.shields.io/badge/license-MIT-blue)',
  '',
  'A **blazing fast** terminal explorer with tables:',
  '',
  '| Feature | Status |',
  '| --- | --- |',
  '| Mouse wheel | Ready |',
  '| Screenshots | Ready |',
  '',
  '![Main UI](./docs/screenshot.png)',
].join('\n');

async function settle(renderOnce: () => Promise<void>, ms = 250) {
  await new Promise((r) => setTimeout(r, ms));
  await renderOnce();
}

describe('OpenTUI prototype', () => {
  it('auto-splits on wide terminals and renders README markdown + badges + screenshot card', async () => {
    const tmpLib = mkdtempSync(path.join(os.tmpdir(), 'ghtrend-tui-test-'));
    const session = await testRender(
      <App
        libraryDir={tmpLib}
        imageProtocol="off"
        fetchImpl={async () => ({ items: SAMPLE_REPOS, fetchedAt: Date.now() })}
        fetchReadmeImpl={async () => ({
          content: SAMPLE_README,
          source: 'github-api',
          branch: 'main',
          localDir: '',
        })}
      />,
      { width: 124, height: 34 },
    );

    try {
      await settle(session.renderOnce, 300);
      const frame = session.captureCharFrame();
      expect(frame).toContain('ghtrend');
      expect(frame).toContain('acme/horizon');
      expect(frame).toContain('acme/anvil');
      expect(frame).toContain('README · acme/horizon (github)');
      expect(frame).toContain('Horizon');
      expect(frame).toContain('[CI]');
      expect(frame).toContain('[MIT]');
      expect(frame).toContain('1 image');
    } finally {
      session.renderer.destroy();
      rmSync(tmpLib, { recursive: true, force: true });
    }
  });

  it('starts list-only on narrow terminals and toggles preview with p', async () => {
    const tmpLib = mkdtempSync(path.join(os.tmpdir(), 'ghtrend-tui-narrow-'));
    const session = await testRender(
      <App
        libraryDir={tmpLib}
        imageProtocol="off"
        fetchImpl={async () => ({ items: SAMPLE_REPOS, fetchedAt: Date.now() })}
        fetchReadmeImpl={async () => ({
          content: '# Horizon\n\nPreview body.',
          source: 'github-api',
          branch: 'main',
          localDir: '',
        })}
      />,
      { width: 84, height: 24 },
    );

    try {
      await settle(session.renderOnce, 120);
      const before = session.captureCharFrame();
      expect(before).toContain('acme/horizon');
      expect(before).not.toContain('README · acme/horizon');

      session.mockInput.pressKey('p');
      await settle(session.renderOnce, 300);
      const after = session.captureCharFrame();
      expect(after).toContain('README · acme/horizon');
      expect(after).toContain('Preview body.');
    } finally {
      session.renderer.destroy();
      rmSync(tmpLib, { recursive: true, force: true });
    }
  });

  it('opens help modal with ?, confirm modal with d, and quits with q', async () => {
    const tmpLib = mkdtempSync(path.join(os.tmpdir(), 'ghtrend-tui-keys-'));
    let quitCalled = false;
    const session = await testRender(
      <App
        libraryDir={tmpLib}
        imageProtocol="off"
        fetchImpl={async () => ({ items: SAMPLE_REPOS, fetchedAt: Date.now() })}
        fetchReadmeImpl={async () => ({
          content: '# Horizon',
          source: 'github-api',
          branch: 'main',
          localDir: '',
        })}
        onQuit={() => {
          quitCalled = true;
        }}
      />,
      { width: 120, height: 30 },
    );

    try {
      await settle(session.renderOnce, 120);

      // Open help
      session.mockInput.pressKey('?');
      await settle(session.renderOnce, 60);
      expect(session.captureCharFrame()).toContain('OpenTUI Preview & Mouse');

      // Close help
      session.mockInput.pressEscape();
      await settle(session.renderOnce, 60);
      expect(session.captureCharFrame()).not.toContain('OpenTUI Preview & Mouse');

      // Open download confirmation
      session.mockInput.pressKey('d');
      await settle(session.renderOnce, 60);
      expect(session.captureCharFrame()).toContain('Download acme/horizon?');

      // Cancel confirmation
      session.mockInput.pressKey('n');
      await settle(session.renderOnce, 60);
      expect(session.captureCharFrame()).not.toContain('Download acme/horizon?');

      // Quit
      session.mockInput.pressKey('q');
      await settle(session.renderOnce, 40);
      expect(quitCalled).toBe(true);
    } finally {
      session.renderer.destroy();
      rmSync(tmpLib, { recursive: true, force: true });
    }
  });

  it('automatically loads more trending repos when down is pressed on the last loaded entry', async () => {
    const tmpLib = mkdtempSync(path.join(os.tmpdir(), 'ghtrend-tui-more-'));
    let fetchMoreCalls = 0;
    const session = await testRender(
      <App
        libraryDir={tmpLib}
        imageProtocol="off"
        fetchImpl={async () => ({ items: SAMPLE_REPOS, fetchedAt: Date.now() })}
        fetchMoreImpl={async () => {
          fetchMoreCalls += 1;
          return {
            items: [
              {
                owner: 'acme',
                name: 'spark',
                fullName: 'acme/spark',
                url: 'https://github.com/acme/spark',
                description: 'Loaded on demand when scrolling past the end.',
                language: 'Go',
                stars: 4200,
                periodStars: 180,
                periodWord: 'today',
              },
            ],
            languages: ['python'],
            exhausted: true,
          };
        }}
        fetchReadmeImpl={async () => ({
          content: '# Readme',
          source: 'github-api',
          branch: 'main',
          localDir: '',
        })}
      />,
      { width: 120, height: 30 },
    );

    try {
      await settle(session.renderOnce, 150);
      // Move to second (last) repo
      session.mockInput.pressArrow('down');
      await settle(session.renderOnce, 60);
      expect(fetchMoreCalls).toBe(0);

      // Press down on the last repo -> automatically fetches more
      session.mockInput.pressArrow('down');
      await settle(session.renderOnce, 200);
      expect(fetchMoreCalls).toBe(1);
      expect(session.captureCharFrame()).toContain('acme/spark');
    } finally {
      session.renderer.destroy();
      rmSync(tmpLib, { recursive: true, force: true });
    }
  });
});
