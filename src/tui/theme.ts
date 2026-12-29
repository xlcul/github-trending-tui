import { RGBA, SyntaxStyle, type CliRenderer } from '@opentui/core';

/**
 * Modern OpenTUI dark palette inspired by OpenCode / Ghostty / Tokyo-GitHub:
 * layered tonal surfaces, crisp contrast, restrained accent color, and soft
 * muted hairlines instead of heavy terminal boxes.
 */
export const THEME = {
  // Layered surfaces (deep -> elevated)
  bg: '#0b0e14',
  panel: '#10141c',
  panelFocus: '#121824',
  surface: '#161c28',
  surfaceAlt: '#1c2433',
  selectedBg: '#192334',
  pillBg: '#1c2536',
  inputBg: '#0b0e14',

  // Hairlines & focus borders
  border: '#1f2837',
  borderMuted: '#1a2230',
  borderFocus: '#4c8dff',

  // Typography
  text: '#e6edf3',
  textSoft: '#c9d1d9',
  muted: '#8b949e',
  subtle: '#5c6675',

  // Semantic accents
  accent: '#58a6ff',
  green: '#3fb950',
  greenSoft: '#162d22',
  blue: '#58a6ff',
  blueSoft: '#15253d',
  yellow: '#e3b341',
  red: '#f85149',
  redSoft: '#31171b',
  purple: '#bc8cff',
  purpleSoft: '#251d36',
  onAccent: '#0b0e14',
} as const;

export const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;

export const WIDE_SPLIT_MIN_WIDTH = 110;
export const MEDIUM_SPLIT_MIN_WIDTH = 80;

export type ImageProtocolSetting = 'auto' | 'kitty' | 'sixel' | 'blocks' | 'off';
export type PreviewMode = 'auto' | 'split' | 'full' | 'hidden';
export type FocusPane = 'list' | 'readme';

export function formatCompactCount(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Math.trunc(Number(value));
  if (n >= 100000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

export function createMarkdownSyntaxStyle(renderer: CliRenderer): SyntaxStyle {
  return SyntaxStyle.fromStyles(
    {
      default: { fg: RGBA.fromHex(THEME.textSoft) },
      'markup.heading.1': { fg: RGBA.fromHex(THEME.text), bold: true },
      'markup.heading.2': { fg: RGBA.fromHex(THEME.blue), bold: true },
      'markup.heading.3': { fg: RGBA.fromHex(THEME.purple), bold: true },
      'markup.heading.4': { fg: RGBA.fromHex(THEME.yellow), bold: true },
      'markup.heading': { fg: RGBA.fromHex(THEME.blue), bold: true },
      'markup.strong': { fg: RGBA.fromHex(THEME.text), bold: true },
      'markup.italic': { fg: RGBA.fromHex(THEME.textSoft), italic: true },
      'markup.strikethrough': { fg: RGBA.fromHex(THEME.subtle), dim: true },
      'markup.list': { fg: RGBA.fromHex(THEME.green) },
      'markup.quote': { fg: RGBA.fromHex(THEME.muted), italic: true },
      'markup.raw': { fg: RGBA.fromHex('#a5d6ff') },
      'markup.link': { fg: RGBA.fromHex(THEME.blue), underline: true },
      'markup.link.label': { fg: RGBA.fromHex(THEME.blue), underline: true },
      'markup.link.url': { fg: RGBA.fromHex(THEME.subtle) },
      keyword: { fg: RGBA.fromHex('#ff7b72'), bold: true },
      string: { fg: RGBA.fromHex('#a5d6ff') },
      number: { fg: RGBA.fromHex('#79c0ff') },
      comment: { fg: RGBA.fromHex(THEME.subtle), italic: true },
      function: { fg: RGBA.fromHex(THEME.purple) },
      type: { fg: RGBA.fromHex(THEME.yellow) },
      variable: { fg: RGBA.fromHex(THEME.textSoft) },
      operator: { fg: RGBA.fromHex('#ff7b72') },
      punctuation: { fg: RGBA.fromHex(THEME.muted) },
    },
    renderer.nativeScene,
  );
}
