import { RGBA, SyntaxStyle, type CliRenderer } from '@opentui/core';

export const THEME = {
  bg: '#0d1117',
  surface: '#161b22',
  surfaceAlt: '#1c2128',
  border: '#30363d',
  borderFocus: '#3fb950',
  text: '#e6edf3',
  muted: '#8b949e',
  subtle: '#6e7681',
  green: '#3fb950',
  blue: '#58a6ff',
  yellow: '#e3b341',
  red: '#f85149',
  purple: '#bc8cff',
  onAccent: '#0d1117',
} as const;

export const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;

export const WIDE_SPLIT_MIN_WIDTH = 110;
export const MEDIUM_SPLIT_MIN_WIDTH = 80;

export type ImageProtocolSetting = 'auto' | 'kitty' | 'sixel' | 'blocks' | 'off';
export type PreviewMode = 'auto' | 'split' | 'full' | 'hidden';
export type FocusPane = 'list' | 'readme';

export function createMarkdownSyntaxStyle(renderer: CliRenderer): SyntaxStyle {
  return SyntaxStyle.fromStyles(
    {
      default: { fg: RGBA.fromHex(THEME.text) },
      'markup.heading.1': { fg: RGBA.fromHex(THEME.blue), bold: true },
      'markup.heading.2': { fg: RGBA.fromHex(THEME.green), bold: true },
      'markup.heading.3': { fg: RGBA.fromHex(THEME.purple), bold: true },
      'markup.heading.4': { fg: RGBA.fromHex(THEME.yellow), bold: true },
      'markup.heading': { fg: RGBA.fromHex(THEME.blue), bold: true },
      'markup.strong': { fg: RGBA.fromHex(THEME.text), bold: true },
      'markup.italic': { fg: RGBA.fromHex(THEME.text), italic: true },
      'markup.strikethrough': { fg: RGBA.fromHex(THEME.muted), dim: true },
      'markup.list': { fg: RGBA.fromHex(THEME.green) },
      'markup.quote': { fg: RGBA.fromHex(THEME.muted), italic: true },
      'markup.raw': { fg: RGBA.fromHex('#a5d6ff') },
      'markup.link': { fg: RGBA.fromHex(THEME.blue), underline: true },
      'markup.link.label': { fg: RGBA.fromHex(THEME.blue), underline: true },
      'markup.link.url': { fg: RGBA.fromHex(THEME.subtle) },
      keyword: { fg: RGBA.fromHex('#ff7b72'), bold: true },
      string: { fg: RGBA.fromHex('#a5d6ff') },
      number: { fg: RGBA.fromHex('#79c0ff') },
      comment: { fg: RGBA.fromHex(THEME.muted), italic: true },
      function: { fg: RGBA.fromHex(THEME.purple) },
      type: { fg: RGBA.fromHex(THEME.yellow) },
      variable: { fg: RGBA.fromHex(THEME.text) },
      operator: { fg: RGBA.fromHex('#ff7b72') },
      punctuation: { fg: RGBA.fromHex(THEME.muted) },
    },
    renderer.nativeScene,
  );
}
