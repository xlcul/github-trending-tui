#!/usr/bin/env node

import { main } from '../src/cli.js';

main()
  .then((code) => {
    if (typeof code === 'number' && code !== 0) process.exitCode = code;
  })
  .catch((err) => {
    console.error(`ghtrend: ${err?.stack || err}`);
    process.exitCode = 1;
  });
