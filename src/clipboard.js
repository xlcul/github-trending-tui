/**
 * Cross-platform clipboard reader for the download prompt.
 *
 * The OpenTUI app uses OpenTUI's native host clipboard when it is available
 * (fast and works without spawning a shell). The synchronous platform helper
 * remains the fallback for unsupported environments and the legacy TUI.
 */

import { spawnSync } from 'node:child_process';

function platformClipboardCommands(platform) {
  if (platform === 'win32') {
    return [
      ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Raw']],
      ['powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Raw']],
    ];
  }
  if (platform === 'darwin') {
    return [['pbpaste', []]];
  }
  if (platform === 'linux') {
    return [
      ['wl-paste', ['--no-newline']],
      ['xclip', ['-selection', 'clipboard', '-o']],
      ['xsel', ['--clipboard', '--output']],
    ];
  }
  return [];
}

/** Read plain text from the system clipboard synchronously. Returns '' when unavailable. */
export function readClipboardText({
  platform = process.platform,
  spawnSyncImpl = spawnSync,
  env = process.env,
  timeout = 1500,
} = {}) {
  for (const [command, args] of platformClipboardCommands(platform)) {
    try {
      const result = spawnSyncImpl(command, args, {
        encoding: 'utf8',
        timeout,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env,
      });
      if (result && !result.error && result.status === 0 && typeof result.stdout === 'string') {
        return result.stdout.trim();
      }
    } catch {
      /* try the next clipboard helper */
    }
  }
  return '';
}

/**
 * Read plain text from the system clipboard asynchronously.
 * Prefers OpenTUI's native host clipboard and falls back to platform tools.
 */
export async function readClipboardTextAsync(options = {}) {
  const { core, ...fallbackOptions } = options;
  let host = null;
  try {
    const opentui = core ?? (await import('@opentui/core'));
    if (typeof opentui.createHostClipboard === 'function') {
      host = opentui.createHostClipboard();
      const result = await host.read({
        preferredTypes: ['text/plain'],
        selection: 'clipboard',
        ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? { signal: AbortSignal.timeout(1500) }
          : {}),
      });
      if (result?.status === 'read' && result.representation) {
        const bytes = result.representation.bytes;
        return new TextDecoder().decode(bytes).trim();
      }
      if (result?.status === 'empty') return '';
    }
  } catch {
    /* fall back to platform tools */
  } finally {
    try {
      await host?.dispose?.();
    } catch {
      /* ignore cleanup failures */
    }
  }
  return readClipboardText(fallbackOptions);
}
