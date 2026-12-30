import React from 'react';
import { describe, it, expect } from 'bun:test';
import { testRender } from '@opentui/react/test-utils';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { EventEmitter } from 'node:events';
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
        fetchRepoTopicsImpl={async () => ['ai-agents', 'terminal']}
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
      expect(frame).toContain('#ai-agents');
      expect(frame).toContain('#terminal');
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

  it('cycles topic search sort modes (Rising -> Active -> All-Time) with t', async () => {
    const tmpLib = mkdtempSync(path.join(os.tmpdir(), 'ghtrend-tui-topic-'));
    const requestedSorts: string[] = [];
    const session = await testRender(
      <App
        libraryDir={tmpLib}
        imageProtocol="off"
        fetchImpl={async () => ({ items: SAMPLE_REPOS, fetchedAt: Date.now() })}
        fetchTopicImpl={async (slug, ctx) => {
          const sort = ctx.sort || 'rising';
          requestedSorts.push(sort);
          return {
            items: [
              {
                owner: 'topic-org',
                name: `${slug}-${sort}`,
                fullName: `topic-org/${slug}-${sort}`,
                url: `https://github.com/topic-org/${slug}-${sort}`,
                description: `Topic ${slug} sorted by ${sort}`,
                language: 'TypeScript',
                stars: 900,
                periodStars: null,
                periodWord: sort,
              },
            ],
            fetchedAt: Date.now(),
            page: 1,
            exhausted: true,
          };
        }}
        fetchReadmeImpl={async () => ({
          content: '# Topic Repo',
          source: 'github-api',
          branch: 'main',
          localDir: '',
        })}
      />,
      { width: 120, height: 30 },
    );

    try {
      await settle(session.renderOnce, 120);
      // Open topic search prompt with /, type "ai", press Enter
      session.mockInput.pressKey('/');
      await settle(session.renderOnce, 60);
      await session.mockInput.typeText('ai');
      session.mockInput.pressEnter();
      await settle(session.renderOnce, 200);

      expect(requestedSorts).toEqual(['rising']);
      const frame1 = session.captureCharFrame();
      expect(frame1).toContain('#ai');
      expect(frame1).toContain('Rising');
      expect(frame1).toContain('Active');
      expect(frame1).toContain('All-Time');
      expect(frame1).toContain('topic-org/ai-rising');

      // Press t -> Active
      session.mockInput.pressKey('t');
      await settle(session.renderOnce, 200);
      expect(requestedSorts).toEqual(['rising', 'active']);
      expect(session.captureCharFrame()).toContain('topic-org/ai-active');

      // Press t -> All-Time (stars)
      session.mockInput.pressKey('t');
      await settle(session.renderOnce, 200);
      expect(requestedSorts).toEqual(['rising', 'active', 'stars']);
      expect(session.captureCharFrame()).toContain('topic-org/ai-stars');
    } finally {
      session.renderer.destroy();
      rmSync(tmpLib, { recursive: true, force: true });
    }
  });

  it('triggers load more on mouse wheel down when at the bottom of the list', async () => {
    const tmpLib = mkdtempSync(path.join(os.tmpdir(), 'ghtrend-tui-wheel-'));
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
                name: 'wheel-loaded',
                fullName: 'acme/wheel-loaded',
                url: 'https://github.com/acme/wheel-loaded',
                description: 'Loaded by mouse wheel at bottom.',
                language: 'Rust',
                stars: 2100,
                periodStars: 120,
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
      // Scroll wheel down over the left list pane (x=15, y=10) when already at bottom
      await session.mockMouse.scroll(15, 10, 'down');
      await settle(session.renderOnce, 200);
      expect(fetchMoreCalls).toBe(1);
      expect(session.captureCharFrame()).toContain('acme/wheel-loaded');
    } finally {
      session.renderer.destroy();
      rmSync(tmpLib, { recursive: true, force: true });
    }
  });

  it('opens the URL download prompt on Ctrl+D / Shift+D with clipboard text selected', async () => {
    const tmpLib = mkdtempSync(path.join(os.tmpdir(), 'ghtrend-tui-download-url-'));
    let clipboard = 'https://github.com/acme/from-clipboard.git';
    const spawnCalls: any[] = [];
    const spawnImpl = (command: string, args: string[]) => {
      const child: any = new EventEmitter();
      child.stderr = new EventEmitter();
      child.killed = false;
      child.kill = () => {
        child.killed = true;
        queueMicrotask(() => child.emit('close', null, 'SIGTERM'));
      };
      spawnCalls.push({ command, args, child });
      return child;
    };
    const finishClone = (call: any) => {
      mkdirSync(call.args.at(-1), { recursive: true });
      call.child.emit('close', 0, null);
    };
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
        fetchRepoTopicsImpl={async () => []}
        readClipboardImpl={async () => clipboard}
        spawnImpl={spawnImpl}
      />,
      { width: 120, height: 30 },
    );

    try {
      await settle(session.renderOnce, 120);

      // Ctrl+D opens the modal, pre-fills the clipboard URL and highlights it.
      session.mockInput.pressKey('d', { ctrl: true });
      await settle(session.renderOnce, 120);
      let frame = session.captureCharFrame();
      expect(frame).toContain('Download repository');
      expect(frame).toContain('from-clipboard.git');
      expect(frame).toContain('Clipboard text selected');

      // Typing replaces the selected text; Enter rejects invalid input.
      session.mockInput.pressKey('m');
      await settle(session.renderOnce, 80);
      frame = session.captureCharFrame();
      expect(frame).not.toContain('from-clipboard');
      session.mockInput.pressEnter();
      await settle(session.renderOnce, 80);
      frame = session.captureCharFrame();
      expect(frame).toContain('Use owner/repo');
      expect(spawnCalls.length).toBe(0);

      session.mockInput.pressEscape();
      await settle(session.renderOnce, 80);
      expect(session.captureCharFrame()).not.toContain('Download repository');

      // Ctrl+D + Enter downloads a full GitHub URL from the clipboard.
      clipboard = 'https://github.com/acme/from-clipboard.git';
      session.mockInput.pressKey('d', { ctrl: true });
      await settle(session.renderOnce, 120);
      expect(session.captureCharFrame()).toContain('from-clipboard.git');
      session.mockInput.pressEnter();
      await settle(session.renderOnce, 80);
      expect(spawnCalls.length).toBe(1);
      expect(spawnCalls[0].command).toBe('git');
      expect(spawnCalls[0].args).toEqual([
        'clone', '--depth', '1', '--progress', '--',
        'https://github.com/acme/from-clipboard',
        path.join(tmpLib, 'acme', 'from-clipboard'),
      ]);
      finishClone(spawnCalls[0]);
      await settle(session.renderOnce, 80);

      // Shift+D works from another tab and accepts owner/repo.
      clipboard = 'microsoft/vscode';
      session.mockInput.pressTab();
      await settle(session.renderOnce, 80);
      session.mockInput.pressKey('d', { shift: true });
      await settle(session.renderOnce, 120);
      frame = session.captureCharFrame();
      expect(frame).toContain('Download repository');
      expect(frame).toContain('microsoft/vscode');
      session.mockInput.pressEnter();
      await settle(session.renderOnce, 80);
      expect(spawnCalls.length).toBe(2);
      expect(spawnCalls[1].args).toEqual([
        'clone', '--depth', '1', '--progress', '--',
        'https://github.com/microsoft/vscode',
        path.join(tmpLib, 'microsoft', 'vscode'),
      ]);
      finishClone(spawnCalls[1]);
      await settle(session.renderOnce, 80);
    } finally {
      session.renderer.destroy();
      rmSync(tmpLib, { recursive: true, force: true });
    }
  });

  it('stars repos with s without downloading and shows them in Catalogue -> Starred', async () => {
    const tmpLib = mkdtempSync(path.join(os.tmpdir(), 'ghtrend-tui-star-'));
    const session = await testRender(
      <App
        libraryDir={tmpLib}
        imageProtocol="off"
        fetchImpl={async () => ({ items: SAMPLE_REPOS, fetchedAt: Date.now() })}
        fetchReadmeImpl={async () => ({
          content: '# Awesome List',
          source: 'github-api',
          branch: 'main',
          localDir: '',
        })}
        fetchRepoTopicsImpl={async () => ['awesome-list']}
      />,
      { width: 124, height: 32 },
    );

    try {
      await settle(session.renderOnce, 250);
      // Press s to star acme/horizon without cloning
      session.mockInput.pressKey('s');
      await settle(session.renderOnce, 120);
      expect(session.captureCharFrame()).toContain('★ Starred');

      // Switch to Catalogue tab (Tab) -> Downloaded (0), Starred (1)
      session.mockInput.pressTab();
      await settle(session.renderOnce, 100);
      const catDownloaded = session.captureCharFrame();
      expect(catDownloaded).toContain('Downloaded (0)');
      expect(catDownloaded).toContain('★ Starred (1)');

      // Press 2 to view Starred list
      session.mockInput.pressKey('2');
      await settle(session.renderOnce, 120);
      const catStarred = session.captureCharFrame();
      expect(catStarred).toContain('★ STARRED · 1');
      expect(catStarred).toContain('acme/horizon');
      expect(catStarred).toContain('★ starred');
    } finally {
      session.renderer.destroy();
      rmSync(tmpLib, { recursive: true, force: true });
    }
  });
});
