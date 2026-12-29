/**
 * Opens repository URLs.
 *
 * Zen Browser's "Little Zen" (its mini browser window) receives links that come
 * from other applications. Launching `zen.exe -url <url>` while Zen is running
 * hands the URL to Zen's external-link router, which sends it to a Little Zen
 * window by default (Zen 1.25b+). No special CLI flag exists for Little Zen
 * itself, so this is the supported way to trigger it from outside Zen.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function joinFor(platform) {
  return platform === 'win32' ? path.win32.join : path.posix.join;
}

function pathValue(env) {
  return env.PATH ?? env.Path ?? '';
}

function findOnPath(names, { env, platform, exists }) {
  const join = joinFor(platform);
  const dirs = pathValue(env)
    .split(platform === 'win32' ? ';' : ':')
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
  const extensions =
    platform === 'win32'
      ? (env.PATHEXT || '.EXE;.CMD;.BAT;.COM')
          .split(';')
          .filter(Boolean)
          .map((ext) => ext.toLowerCase())
      : [];

  for (const name of names) {
    for (const dir of dirs) {
      const candidates =
        platform === 'win32'
          ? [name, ...extensions.map((ext) => name + ext)]
          : [name];
      for (const candidate of candidates) {
        const full = join(dir, candidate);
        if (exists(full)) return full;
      }
    }
  }
  return null;
}

/** Well-known Zen Browser executable locations for the current platform. */
export function zenCandidates({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const join = joinFor(platform);
  if (platform === 'win32') {
    const dirs = [
      env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Zen Browser'),
      env.ProgramFiles && join(env.ProgramFiles, 'Zen Browser'),
      env.ProgramW6432 && join(env.ProgramW6432, 'Zen Browser'),
      env['ProgramFiles(x86)'] && join(env['ProgramFiles(x86)'], 'Zen Browser'),
    ].filter(Boolean);
    return [...new Set(dirs.map((dir) => join(dir, 'zen.exe')))];
  }
  if (platform === 'darwin') {
    return [
      '/Applications/Zen Browser.app/Contents/MacOS/zen',
      join(home, 'Applications/Zen Browser.app/Contents/MacOS/zen'),
    ];
  }
  return [
    '/usr/bin/zen',
    '/usr/local/bin/zen',
    '/opt/zen/zen',
    join(home, '.local/bin/zen'),
    '/var/lib/flatpak/exports/bin/app.zen_browser.zen',
    join(home, '.local/share/flatpak/exports/bin/app.zen_browser.zen'),
  ];
}

/**
 * Locate the Zen executable.
 *
 * @returns {{ path: string, source: 'env'|'known'|'path' } | null}
 */
export function resolveZen({
  env = process.env,
  platform = process.platform,
  home = os.homedir(),
  exists = existsSync,
  zenPath,
} = {}) {
  const explicit = zenPath || env.GHTREND_ZEN_PATH;
  if (explicit) {
    return exists(explicit) ? { path: explicit, source: 'env' } : null;
  }

  for (const candidate of zenCandidates({ platform, env, home })) {
    if (exists(candidate)) return { path: candidate, source: 'known' };
  }

  const onPath = findOnPath(
    platform === 'win32' ? ['zen', 'zen-browser'] : ['zen', 'zen-browser'],
    { env, platform, exists },
  );
  if (onPath) return { path: onPath, source: 'path' };

  return null;
}

function spawnDetached(spawnImpl, command, args, { onError, windowsHide = true } = {}) {
  try {
    const child = spawnImpl(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide,
      shell: false,
    });
    child.on?.('error', (err) => {
      onError?.(err);
    });
    child.unref?.();
    return { ok: true, command, args };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * Open a URL in Zen's Little Zen mini browser.
 *
 * @returns {{ ok: true, command: string, args: string[] } | { ok: false, error: string }}
 */
export function openInZen(url, options = {}) {
  const {
    env = process.env,
    platform = process.platform,
    home = os.homedir(),
    exists = existsSync,
    spawnImpl = spawn,
    zenPath,
    onError,
  } = options;

  const resolved = resolveZen({ env, platform, home, exists, zenPath });
  if (!resolved) {
    const explicit = zenPath || env.GHTREND_ZEN_PATH;
    const error = explicit
      ? `Zen Browser was not found at "${explicit}". Check --zen or GHTREND_ZEN_PATH.`
      : 'Zen Browser was not found. Set GHTREND_ZEN_PATH to zen.exe or pass --browser default.';
    return { ok: false, error };
  }

  // `-url` marks the argument as an external link, which Zen routes to Little Zen.
  const result = spawnDetached(spawnImpl, resolved.path, ['-url', url], { onError });
  return result.ok ? { ...result, zenPath: resolved.path } : result;
}

/** Open a URL in the operating system's default browser. */
export function openInDefaultBrowser(url, options = {}) {
  const { platform = process.platform, spawnImpl = spawn, onError } = options;
  if (platform === 'win32') {
    // `start` needs an empty title argument before the URL when run through cmd.
    return spawnDetached(spawnImpl, 'cmd.exe', ['/c', 'start', '', url], { onError });
  }
  if (platform === 'darwin') {
    return spawnDetached(spawnImpl, 'open', [url], { onError });
  }
  return spawnDetached(spawnImpl, 'xdg-open', [url], { onError });
}

/** Open a URL in the chosen browser. */
export function openUrl(url, options = {}) {
  const browser = options.browser ?? 'zen';
  return browser === 'default'
    ? openInDefaultBrowser(url, options)
    : openInZen(url, options);
}

/**
 * Open a local folder in the operating system's file manager (Explorer on
 * Windows, Finder on macOS, the default file manager on Linux).
 */
export function resolveExplorer({
  env = process.env,
  exists = existsSync,
} = {}) {
  const roots = [env.SystemRoot, env.windir, env.WINDIR].filter(Boolean);
  for (const root of roots) {
    const candidate = path.win32.join(root, 'explorer.exe');
    if (exists(candidate)) return candidate;
  }
  return 'explorer.exe';
}

export function openFolderInExplorer(folderPath, options = {}) {
  const {
    platform = process.platform,
    spawnImpl = spawn,
    onError,
    exists = existsSync,
    env = process.env,
  } = options;
  if (!folderPath || !exists(folderPath)) {
    return { ok: false, error: `Folder not found: ${folderPath || '(none)'}` };
  }
  if (platform === 'win32') {
    // Explorer is a GUI process: launch the absolute %SystemRoot% executable
    // with a normalized path and without CREATE_NO_WINDOW, which can keep the
    // new window from appearing on some Windows builds.
    const explorer = resolveExplorer({ env, exists });
    return spawnDetached(spawnImpl, explorer, [path.win32.normalize(folderPath)], {
      onError,
      windowsHide: false,
    });
  }
  if (platform === 'darwin') {
    return spawnDetached(spawnImpl, 'open', [folderPath], { onError });
  }
  return spawnDetached(spawnImpl, 'xdg-open', [folderPath], { onError });
}
