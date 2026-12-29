#!/usr/bin/env bun
/**
 * OpenTUI prototype entrypoint for ghtrend.
 *
 * Run alongside the legacy zero-dependency Node CLI:
 *   bun run tui
 *   bun bin/ghtrend-opentui.ts --period weekly --image-protocol auto
 */

import React from 'react';
import { createCliRenderer } from '@opentui/core';
import { createRoot } from '@opentui/react';

import { parseArgs, VERSION } from '../src/cli.js';
import { fetchTrending } from '../src/trending.js';
import { App } from '../src/tui/App.tsx';
import type { ImageProtocolSetting } from '../src/tui/theme.ts';

const VALID_PROTOCOLS = new Set<ImageProtocolSetting>(['auto', 'kitty', 'sixel', 'blocks', 'off']);

const PROTOTYPE_HELP = `ghtrend-tui — GitHub Trending explorer (OpenTUI prototype)

Usage
  bun run tui -- [options]

Options
  -p, --period <daily|weekly|monthly>            Starting time period (default: daily)
  -b, --browser <zen|default>                    Where Enter opens links (default: zen)
      --zen <path>                               Path to Zen Browser executable
      --library <dir>                            Download folder (default: ~/Projects/github)
      --image-protocol <auto|kitty|sixel|blocks|off>
                                                 README screenshot rendering mode (default: auto)
      --json                                     Print trending JSON and exit
  -h, --help                                     Show this help
  -v, --version                                  Show version

New in the OpenTUI prototype
  • Auto split-pane README preview on wide terminals (>= 110 cols) with GFM tables & syntax highlighting
  • Inline raster screenshots (Kitty / Sixel / Unicode blocks) with compact SVG badge pills
  • Native mouse wheel scrolling, clickable tabs/cards, double-click to open, OSC-52 copy (c)
  • Press p to cycle layout (Split -> Full README -> List), Space to switch pane focus, i for images
`;

async function main() {
  const rawArgs = process.argv.slice(2);
  let imageProtocol: ImageProtocolSetting = 'auto';
  const forwardedArgs: string[] = [];

  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (arg === '--image-protocol') {
      const value = rawArgs[i + 1] as ImageProtocolSetting | undefined;
      if (!value || !VALID_PROTOCOLS.has(value)) {
        console.error(
          `Invalid --image-protocol "${value ?? ''}". Use: auto, kitty, sixel, blocks, or off.`,
        );
        process.exit(1);
      }
      imageProtocol = value;
      i += 1;
    } else if (arg.startsWith('--image-protocol=')) {
      const value = arg.slice('--image-protocol='.length) as ImageProtocolSetting;
      if (!VALID_PROTOCOLS.has(value)) {
        console.error(
          `Invalid --image-protocol "${value}". Use: auto, kitty, sixel, blocks, or off.`,
        );
        process.exit(1);
      }
      imageProtocol = value;
    } else {
      forwardedArgs.push(arg);
    }
  }

  const options = parseArgs(forwardedArgs);
  if (options.error) {
    console.error(`Error: ${options.error}`);
    process.exit(1);
  }
  if (options.help) {
    console.log(PROTOTYPE_HELP);
    process.exit(0);
  }
  if (options.version) {
    console.log(`ghtrend-tui ${VERSION} (OpenTUI prototype)`);
    process.exit(0);
  }
  if (options.json) {
    const data = await fetchTrending({ since: options.period as 'daily' | 'weekly' | 'monthly' });
    console.log(JSON.stringify(data.items, null, 2));
    process.exit(0);
  }

  const renderer = await createCliRenderer({
    exitOnCtrlC: false,
  });

  createRoot(renderer).render(
    React.createElement(App, {
      period: options.period as 'daily' | 'weekly' | 'monthly',
      browser: options.browser as 'zen' | 'default',
      zenPath: options.zenPath ?? undefined,
      libraryDir: options.library ?? undefined,
      imageProtocol,
    }),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
