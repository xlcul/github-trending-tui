/**
 * Pure renderer for the GitHub Trending explorer.
 *
 * Everything here is a function of (state, width, height, spinnerFrame, color):
 * no terminal APIs are touched, so frames can be unit tested as plain strings.
 */

import path from 'node:path';

import { PERIODS, PERIOD_META, normalizeTopicSlug } from './trending.js';
import {
  PAGE_SIZE,
  VIEWS,
  confirmationChoice,
  visibleCatalogue,
  catalogueSortLabel,
} from './state.js';
import { isJobRunning } from './downloads.js';

export const MIN_WIDTH = 56;
export const MIN_HEIGHT = 12;
export const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

const COLORS = {
  green: '#3fb950',
  blue: '#58a6ff',
  yellow: '#e3b341',
  red: '#f85149',
  purple: '#bc8cff',
  onAccent: '#0d1117',
};

const VIEW_META = [
  { id: 'trending', label: 'Trending' },
  { id: 'catalogue', label: 'Catalogue' },
  { id: 'downloads', label: 'Downloads' },
];

/* -------------------------------------------------------------------------- */
/* Display width helpers (grapheme-aware, good enough for terminal UI text)   */
/* -------------------------------------------------------------------------- */

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

export function graphemes(text) {
  const out = [];
  for (const { segment } of segmenter.segment(String(text ?? ''))) out.push(segment);
  return out;
}

function isZeroWidth(cp) {
  return (
    cp === 0 ||
    cp < 0x20 ||
    (cp >= 0x7f && cp < 0xa0) ||
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    cp === 0x200b ||
    cp === 0x200c ||
    cp === 0x200d ||
    cp === 0x2060 ||
    (cp >= 0x1160 && cp <= 0x11ff) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

function isWide(cp) {
  return (
    cp >= 0x1100 &&
    (cp <= 0x115f ||
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0x303e) ||
      (cp >= 0x3041 && cp <= 0x33ff) ||
      (cp >= 0x3400 && cp <= 0x4dbf) ||
      (cp >= 0x4e00 && cp <= 0x9fff) ||
      (cp >= 0xa000 && cp <= 0xa4cf) ||
      (cp >= 0xa960 && cp <= 0xa97f) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f000 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd))
  );
}

function isEmoji(cp) {
  return cp >= 0x1f000 && cp <= 0x1faff;
}

export function graphemeWidth(g) {
  const cps = Array.from(g, (ch) => ch.codePointAt(0));
  if (cps.length === 0) return 0;
  if (cps.some(isEmoji)) return 2;
  if (cps.includes(0xfe0f)) return 2;
  let width = 0;
  for (const cp of cps) {
    if (isZeroWidth(cp)) continue;
    width += isWide(cp) ? 2 : 1;
  }
  return width;
}

/** Visible column width of a plain (unstyled) string. */
export function visibleWidth(text) {
  let width = 0;
  for (const g of graphemes(text)) width += graphemeWidth(g);
  return width;
}

/** Truncate plain text to a column width, appending an ellipsis if needed. */
export function truncate(text, width, ellipsis = '…') {
  const str = String(text ?? '');
  const max = Math.max(0, Math.floor(width));
  if (max === 0) return '';
  if (visibleWidth(str) <= max) return str;
  const ellipsisWidth = visibleWidth(ellipsis);
  if (ellipsisWidth > max) return '';
  let out = '';
  let used = 0;
  const budget = max - ellipsisWidth;
  for (const g of graphemes(str)) {
    const w = graphemeWidth(g);
    if (used + w > budget) break;
    out += g;
    used += w;
  }
  return out + ellipsis;
}

/** Truncate from the left, keeping the end of the text (for text inputs). */
export function truncateStart(text, width, ellipsis = '…') {
  const str = String(text ?? '');
  const max = Math.max(0, Math.floor(width));
  if (max === 0) return '';
  if (visibleWidth(str) <= max) return str;
  const ellipsisWidth = visibleWidth(ellipsis);
  if (ellipsisWidth > max) return '';
  let out = '';
  let used = 0;
  const budget = max - ellipsisWidth;
  for (const g of graphemes(str).reverse()) {
    const w = graphemeWidth(g);
    if (used + w > budget) break;
    out = g + out;
    used += w;
  }
  return ellipsis + out;
}

/** Word-wrap plain text to a column width. Long words are split by grapheme. */
export function wrapText(text, width) {
  const max = Math.max(1, Math.floor(width));
  const out = [];
  for (const paragraph of String(text ?? '').split(/\r?\n/)) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = '';
    const flush = () => {
      if (line) {
        out.push(line);
        line = '';
      }
    };
    for (const word of words) {
      if (visibleWidth(word) > max) {
        flush();
        let chunk = '';
        for (const g of graphemes(word)) {
          if (chunk && visibleWidth(chunk + g) > max) {
            out.push(chunk);
            chunk = '';
          }
          chunk += g;
        }
        line = chunk;
        continue;
      }
      const candidate = line ? `${line} ${word}` : word;
      if (visibleWidth(candidate) <= max) {
        line = candidate;
      } else {
        flush();
        line = word;
      }
    }
    flush();
  }
  return out.length ? out : [''];
}

/* -------------------------------------------------------------------------- */
/* Styling                                                                     */
/* -------------------------------------------------------------------------- */

function parseHexColor(hex) {
  if (typeof hex !== 'string') return null;
  let value = hex.trim();
  if (!value.startsWith('#')) return null;
  value = value.slice(1);
  if (value.length === 3) value = [...value].map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(value)) return null;
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

/**
 * Wrap text in SGR codes. Returns the text unchanged when color is disabled.
 *
 * @param {string} text
 * @param {{bold?: boolean, dim?: boolean, underline?: boolean, fg?: string, bg?: string}} style
 * @param {boolean} color
 */
export function paintText(text, style = {}, color = true) {
  const str = String(text ?? '');
  if (!color || !str || !style) return str;
  const codes = [];
  if (style.bold) codes.push('1');
  if (style.dim) codes.push('2');
  if (style.underline) codes.push('4');
  const fg = parseHexColor(style.fg);
  if (fg) codes.push(`38;2;${fg[0]};${fg[1]};${fg[2]}`);
  const bg = parseHexColor(style.bg);
  if (bg) codes.push(`48;2;${bg[0]};${bg[1]};${bg[2]}`);
  if (codes.length === 0) return str;
  return `\x1b[${codes.join(';')}m${str}\x1b[0m`;
}

/* -------------------------------------------------------------------------- */
/* Small formatters                                                            */
/* -------------------------------------------------------------------------- */

export function formatCount(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return String(Math.trunc(Number(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatClock(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/* -------------------------------------------------------------------------- */
/* Header                                                                      */
/* -------------------------------------------------------------------------- */

const BRAND_WIDTH = 17; // "◆ GitHub Trending"
const SINGLE_ROW_MIN_WIDTH = 81; // brand + gap + view tabs + gap + period tabs

function viewTabsWidth() {
  return VIEW_META.reduce(
    (sum, view, index) => sum + visibleWidth(view.label) + 2 + (index > 0 ? 1 : 0),
    0,
  );
}

function periodTabsWidth() {
  return PERIODS.reduce(
    (sum, id, index) => sum + visibleWidth(PERIOD_META[id].label) + 2 + (index > 0 ? 1 : 0),
    0,
  );
}

function renderViewTabs(view, paint) {
  return VIEW_META.map((item) => {
    const label = ` ${item.label} `;
    return item.id === view
      ? paint(label, { fg: COLORS.onAccent, bg: COLORS.green, bold: true })
      : paint(label, { dim: true });
  }).join(' ');
}

function renderPeriodTabs(state, paint) {
  return PERIODS.map((id) => {
    const label = ` ${PERIOD_META[id].label} `;
    return id === state.period
      ? paint(label, { fg: COLORS.onAccent, bg: COLORS.green, bold: true })
      : paint(label, { dim: true });
  }).join(' ');
}

function renderCatalogueChip(state, maxWidth, paint) {
  if (maxWidth <= 0) return { plain: '', styled: '' };
  const query = String(state.catalogueQuery ?? '').replace(/\s+/g, ' ').trim();
  const filterPlain = query ? `filter "${query}"` : '';
  const sortPlain = `sort ${catalogueSortLabel(state.catalogueSort)}`;
  const plain = filterPlain ? `${filterPlain} · ${sortPlain}` : sortPlain;
  const shown = truncate(plain, maxWidth);
  if (!shown) return { plain: '', styled: '' };
  if (shown !== plain) {
    return { plain: shown, styled: paint(shown, { fg: COLORS.blue }) };
  }
  const styled = filterPlain
    ? paint(filterPlain, { fg: COLORS.blue, bold: true }) +
      paint(' · ', { dim: true }) +
      paint(sortPlain, { fg: COLORS.yellow })
    : paint(sortPlain, { fg: COLORS.yellow });
  return { plain: shown, styled };
}

function renderTopicChip(topic, maxWidth, paint) {
  if (maxWidth <= 0) return { plain: '', styled: '' };
  const plain = `topic #${topic.slug ?? ''}`;
  const shown = truncate(plain, maxWidth);
  return {
    plain: shown,
    styled: shown ? paint(shown, { fg: COLORS.blue, bold: true }) : '',
  };
}

/**
 * Header rows: one row when the terminal is wide enough, two rows otherwise.
 * The two-row layout is used for every tab at a given width so switching tabs
 * does not make the body jump. Period pills (Trending), the active topic
 * chip (Trending search) and the filter/sort chip (Catalogue) sit on the
 * second row when they do not fit next to the brand.
 */
function renderHeaderLines({ state, width, paint }) {
  const view = VIEWS.includes(state.view) ? state.view : 'trending';
  const brand = paint('◆', { fg: COLORS.green }) + ' ' + paint('GitHub Trending', { bold: true });
  const views = renderViewTabs(view, paint);
  const viewsWidth = viewTabsWidth();
  const periodsWidth = periodTabsWidth();
  const topic = view === 'trending' && state.topic?.active ? state.topic : null;

  if (width >= SINGLE_ROW_MIN_WIDTH) {
    if (view === 'trending') {
      const maxTrailing = Math.max(1, width - BRAND_WIDTH - viewsWidth - 4);
      let trailingStyled;
      let trailingWidth;
      if (topic) {
        const chip = renderTopicChip(topic, maxTrailing, paint);
        trailingStyled = chip.styled;
        trailingWidth = visibleWidth(chip.plain);
      } else {
        trailingStyled = renderPeriodTabs(state, paint);
        trailingWidth = periodsWidth;
      }
      const gap = Math.max(2, width - BRAND_WIDTH - viewsWidth - 2 - trailingWidth);
      return [brand + ' '.repeat(gap) + views + '  ' + trailingStyled];
    }
    if (view === 'catalogue') {
      const maxChip = Math.max(0, width - BRAND_WIDTH - viewsWidth - 4);
      const chip = renderCatalogueChip(state, maxChip, paint);
      if (chip.plain) {
        const gap1 = 2;
        const gap2 = Math.max(
          1,
          width - BRAND_WIDTH - visibleWidth(chip.plain) - viewsWidth - gap1,
        );
        return [brand + ' '.repeat(gap1) + chip.styled + ' '.repeat(gap2) + views];
      }
    }
    const gap = Math.max(1, width - BRAND_WIDTH - viewsWidth);
    return [brand + ' '.repeat(gap) + views];
  }

  const gap = Math.max(1, width - BRAND_WIDTH - viewsWidth);
  const row1 = brand + ' '.repeat(gap) + views;
  let row2 = '';
  if (view === 'trending') {
    if (topic) {
      const chip = renderTopicChip(topic, width, paint);
      row2 = ' '.repeat(Math.max(0, width - visibleWidth(chip.plain))) + chip.styled;
    } else {
      row2 = ' '.repeat(Math.max(0, width - periodsWidth)) + renderPeriodTabs(state, paint);
    }
  } else if (view === 'catalogue') {
    const chip = renderCatalogueChip(state, width, paint);
    row2 = ' '.repeat(Math.max(0, width - visibleWidth(chip.plain))) + chip.styled;
  }
  return [row1, row2];
}

/* -------------------------------------------------------------------------- */
/* Footer hints                                                                */
/* -------------------------------------------------------------------------- */

function hintTokensFor(view, browser, { filtering = false, topicActive = false } = {}) {
  if (view === 'catalogue') {
    const tokens = [
      { key: '↑↓', label: 'move', priority: 1 },
      { key: '1/2', label: 'list', priority: 2 },
      { key: 'Enter', label: 'open', priority: 3 },
      { key: 'u/U', label: 'update', priority: 4 },
      { key: 'Tab', label: 'tabs', priority: 5 },
      { key: '/', label: 'filter', priority: 6 },
      { key: 's', label: 'sort', priority: 7 },
      { key: 'a', label: 'add', priority: 8 },
      { key: '?', label: 'help', priority: 9 },
      { key: 'x', label: 'remove', priority: 10 },
      { key: 't', label: 'tags', priority: 11 },
      { key: 'd', label: 'clone', priority: 12 },
      { key: 'b', label: browser === 'zen' ? 'Little Zen' : 'open', priority: 13 },
      { key: 'q', label: 'quit', priority: 14 },
    ];
    if (filtering) tokens.push({ key: 'Esc', label: 'clear filter', priority: 0 });
    return tokens;
  }
  if (view === 'downloads') {
    return [
      { key: '↑↓', label: 'move', priority: 1 },
      { key: 'x', label: 'cancel', priority: 2 },
      { key: 'Enter', label: 'folder', priority: 3 },
      { key: '?', label: 'help', priority: 4 },
      { key: 'Tab', label: 'tabs', priority: 5 },
      { key: 'q', label: 'quit', priority: 6 },
    ];
  }
  const tokens = [
    { key: '↑↓', label: 'move', priority: 1 },
    { key: 'Enter', label: browser === 'zen' ? 'Little Zen' : 'open', priority: 2 },
    { key: 's', label: 'star', priority: 3 },
    { key: 'd', label: 'download', priority: 4 },
    { key: 'Ctrl+D', label: 'url', priority: 5 },
    { key: 'Tab', label: 'tabs', priority: 6 },
    { key: '←→', label: 'page', priority: 7 },
    { key: 't', label: topicActive ? 'sort' : 'period', priority: 8 },
    { key: '/', label: 'topic', priority: 9 },
    { key: 'r', label: 'refresh', priority: 10 },
    { key: '?', label: 'help', priority: 11 },
    { key: 'q', label: 'quit', priority: 12 },
  ];
  if (topicActive) tokens.push({ key: 'Esc', label: 'trending', priority: 0 });
  return tokens;
}

function helpTokens() {
  return [
    { key: '?/Esc', label: 'close', priority: 1 },
    { key: '↑↓', label: 'scroll', priority: 2 },
    { key: 'PgUp/PgDn', label: 'page', priority: 3 },
    { key: 'g/G', label: 'top/end', priority: 4 },
  ];
}

function promptTokens(prompt) {
  if (prompt.type === 'tags') {
    return [
      { key: 'Enter', label: 'save', priority: 1 },
      { key: 'Esc', label: 'cancel', priority: 2 },
      { key: 'Ctrl+U', label: 'clear', priority: 3 },
    ];
  }
  if (prompt.type === 'filter') {
    return [
      { key: 'Enter', label: 'apply', priority: 1 },
      { key: 'Esc', label: 'revert', priority: 2 },
      { key: 'Ctrl+U', label: 'clear', priority: 3 },
    ];
  }
  if (prompt.type === 'add') {
    return [
      { key: 'Enter', label: prompt.mode === 'download' ? 'download' : 'add', priority: 1 },
      { key: 'Esc', label: 'cancel', priority: 2 },
      { key: 'Ctrl+U', label: 'clear', priority: 3 },
    ];
  }
  if (prompt.type === 'topic') {
    return [
      { key: 'Enter', label: 'search', priority: 1 },
      { key: 'Esc', label: 'cancel', priority: 2 },
      { key: 'Ctrl+U', label: 'clear', priority: 3 },
    ];
  }
  return [
    { key: '←→', label: 'select', priority: 1 },
    { key: 'Enter', label: 'confirm', priority: 2 },
    { key: 'y', label: 'yes', priority: 3 },
    { key: 'n', label: 'no', priority: 4 },
    { key: 'Esc', label: 'cancel', priority: 5 },
  ];
}

/** Pick as many hint tokens as fit in the budget, in priority order. */
function renderHintTokens(tokens, budget, paint) {
  const chosen = new Set();
  let used = 0;
  for (const token of [...tokens].sort((a, b) => a.priority - b.priority)) {
    const tokenWidth = visibleWidth(token.key) + 1 + visibleWidth(token.label);
    const extra = chosen.size === 0 ? tokenWidth : tokenWidth + 2;
    if (used + extra <= budget) {
      chosen.add(token);
      used += extra;
    }
  }
  const visible = tokens.filter((token) => chosen.has(token));
  if (visible.length === 0) return { plain: '', styled: '' };
  return {
    plain: visible.map((token) => `${token.key} ${token.label}`).join('  '),
    styled: visible
      .map(
        (token) => paint(token.key, { bold: true }) + ' ' + paint(token.label, { dim: true }),
      )
      .join('  '),
  };
}

/* -------------------------------------------------------------------------- */
/* Shared line builders                                                        */
/* -------------------------------------------------------------------------- */

function fitBody(lines, rows) {
  return [...lines, ...Array(Math.max(0, rows - lines.length)).fill('')].slice(0, rows);
}

function centerBlock(lines, rows) {
  if (lines.length >= rows) return lines.slice(0, rows);
  const top = Math.floor((rows - lines.length) / 2);
  const out = [...Array(top).fill(''), ...lines];
  return fitBody(out, rows);
}

function layoutWindow(total, selected, capacity) {
  const visible = Math.min(total, capacity);
  const start =
    visible >= total || visible === 0
      ? 0
      : clamp(selected - Math.floor(visible / 2), 0, total - visible);
  return { visible, start };
}

/**
 * Title row shared by Trending and Catalogue: selection bar, item number,
 * title and right-aligned stats that are dropped in a fixed order when tight.
 */
function titleLine({ selected, number, titleText, titleStyle, stats, dropOrder, width, paint }) {
  const prefixWidth = 6;
  const active = new Set(stats.map((part) => part.key));
  const order = stats.map((part) => part.key);
  const byKey = Object.fromEntries(stats.map((part) => [part.key, part]));
  const statWidth = () =>
    order
      .filter((key) => active.has(key))
      .reduce(
        (sum, key, index) => sum + (index > 0 ? 2 : 0) + visibleWidth(byKey[key].plain),
        0,
      );

  // Keep room for a readable repository name; shed the least important stats first.
  const statsBudget = width - prefixWidth - 2 - 8;
  while (statWidth() > statsBudget && active.size > 0) {
    const victim = dropOrder.find((key) => active.has(key));
    if (!victim) break;
    active.delete(victim);
  }

  const shownKeys = order.filter((key) => active.has(key));
  const statsPlain = shownKeys.map((key) => byKey[key].plain).join('  ');
  const statsStyled = shownKeys.map((key) => byKey[key].styled).join('  ');
  const statsWidth = visibleWidth(statsPlain);

  const titleBudget = Math.max(1, width - prefixWidth - (statsWidth > 0 ? statsWidth + 2 : 0));
  const titlePlain = truncate(titleText, titleBudget);
  const titleStyled = paint(titlePlain, titleStyle);

  const bar = selected ? paint('▌', { fg: COLORS.green }) : ' ';
  const numberPlain = String(number).padStart(2, ' ');
  const numberStyled = selected
    ? paint(numberPlain, { fg: COLORS.green, bold: true })
    : paint(numberPlain, { dim: true });

  const gap = width - prefixWidth - visibleWidth(titlePlain) - statsWidth;
  return (
    bar +
    ' ' +
    numberStyled +
    '  ' +
    titleStyled +
    (statsWidth > 0 ? ' '.repeat(Math.max(2, gap)) + statsStyled : '')
  );
}

function continuationPrefix(selected, paint) {
  return (selected ? paint('▌', { fg: COLORS.green }) : ' ') + '     ';
}

/* -------------------------------------------------------------------------- */
/* Trending items                                                              */
/* -------------------------------------------------------------------------- */

function renderItemLines({ repo, number, selected, width, paint }) {
  const contentWidth = Math.max(1, width - 6);
  const stats = [];

  if (repo.stars != null) {
    const text = `★ ${formatCount(repo.stars)}`;
    stats.push({ key: 'stars', plain: text, styled: paint(text, { fg: COLORS.yellow }) });
  }
  if (repo.periodStars != null) {
    const text = `+${formatCount(repo.periodStars)} ${repo.periodWord}`;
    stats.push({ key: 'gain', plain: text, styled: paint(text, { fg: COLORS.green, bold: true }) });
  }
  if (repo.language) {
    const text = `● ${repo.language}`;
    const dotColor = parseHexColor(repo.languageColor) ? repo.languageColor : COLORS.green;
    stats.push({
      key: 'lang',
      plain: text,
      styled: paint('●', { fg: dotColor }) + ' ' + paint(repo.language, { dim: true }),
    });
  }
  if (repo.forks != null) {
    const text = `${formatCount(repo.forks)} forks`;
    stats.push({ key: 'forks', plain: text, styled: paint(text, { dim: true }) });
  }

  const title = titleLine({
    selected,
    number,
    titleText: repo.fullName,
    titleStyle: selected ? { bold: true, fg: COLORS.green } : { bold: true },
    stats,
    dropOrder: ['forks', 'lang', 'gain', 'stars'],
    width,
    paint,
  });

  const continuation = continuationPrefix(selected, paint);
  const descSource = repo.description?.trim() ?? '';
  const descPlain = truncate(descSource || 'No description provided', contentWidth);
  const descStyled = descSource ? paint(descPlain) : paint(descPlain, { dim: true });

  const urlPlain = truncate(repo.url, contentWidth);
  const urlStyled = selected
    ? paint(urlPlain, { fg: COLORS.blue, underline: true })
    : paint(urlPlain, { fg: COLORS.blue });

  return [title, continuation + descStyled, continuation + urlStyled];
}

/* -------------------------------------------------------------------------- */
/* Catalogue items                                                             */
/* -------------------------------------------------------------------------- */

function renderCatalogueItemLines({ entry, number, selected, width, libraryDir, paint }) {
  const contentWidth = Math.max(1, width - 6);
  const stats = [];

  if (entry.language) {
    const language = truncate(entry.language, 24);
    const text = `● ${language}`;
    stats.push({
      key: 'lang',
      plain: text,
      styled: paint('●', { fg: COLORS.green }) + ' ' + paint(language, { dim: true }),
    });
  }
  if (entry.stars != null) {
    const text = `★ ${formatCount(entry.stars)}`;
    stats.push({ key: 'stars', plain: text, styled: paint(text, { fg: COLORS.yellow }) });
  }
  if (entry.available === false) {
    stats.push({
      key: 'badge',
      plain: 'missing',
      styled: paint('missing', { fg: COLORS.red, bold: true }),
    });
  }

  const title = titleLine({
    selected,
    number,
    titleText: entry.fullName,
    titleStyle: selected ? { bold: true, fg: COLORS.green } : { bold: true },
    stats,
    dropOrder: ['stars', 'lang'],
    width,
    paint,
  });

  const continuation = continuationPrefix(selected, paint);
  const hasTags = Array.isArray(entry.tags) && entry.tags.length > 0;
  const tagsText = hasTags
    ? entry.tags.map((tag) => `#${tag}`).join('  ')
    : 'No tags — press t to add';
  const tagsPlain = truncate(tagsText, contentWidth);
  const tagsStyled = hasTags
    ? paint(tagsPlain, { fg: COLORS.purple })
    : paint(tagsPlain, { dim: true });

  const base = libraryDir || path.join('Projects', 'github');
  const folder = path.join(base, entry.owner, entry.name);
  const pathPlain = truncate(`→ ${folder}`, contentWidth);
  const pathStyle =
    entry.available === false
      ? { fg: COLORS.red }
      : selected
        ? { fg: COLORS.blue, underline: true }
        : { fg: COLORS.blue };

  return [title, continuation + tagsStyled, continuation + paint(pathPlain, pathStyle)];
}

/* -------------------------------------------------------------------------- */
/* Download items                                                              */
/* -------------------------------------------------------------------------- */

function jobVisual(job, spinnerFrame, paint) {
  const spinner = SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length];
  if (job.status === 'cloning' || job.status === 'updating') {
    const cancelling = job.phase === 'Cancelling';
    const label = cancelling
      ? 'Cancelling'
      : job.kind === 'update'
        ? 'Updating'
        : 'Downloading';
    return {
      icon: spinner,
      iconStyle: { fg: COLORS.blue, bold: true },
      label,
      labelStyle: { fg: COLORS.blue, bold: true },
    };
  }
  if (job.status === 'queued') {
    return {
      icon: '○',
      iconStyle: { dim: true },
      label: job.kind === 'update' ? 'Queued update' : 'Queued',
      labelStyle: { dim: true },
    };
  }
  if (job.status === 'done') {
    return {
      icon: '✔',
      iconStyle: { fg: COLORS.green, bold: true },
      label: job.kind === 'update' ? 'Updated' : 'Downloaded',
      labelStyle: { fg: COLORS.green, bold: true },
    };
  }
  if (job.status === 'failed') {
    return {
      icon: '✖',
      iconStyle: { fg: COLORS.red, bold: true },
      label: 'Failed',
      labelStyle: { fg: COLORS.red, bold: true },
    };
  }
  return {
    icon: '–',
    iconStyle: { dim: true },
    label: 'Cancelled',
    labelStyle: { dim: true },
  };
}

function renderDownloadItemLines({ job, number, selected, width, spinnerFrame, paint }) {
  const prefixWidth = 6;
  const contentWidth = Math.max(1, width - prefixWidth);
  const withPrefix = (text) =>
    (selected ? paint('▌', { fg: COLORS.green }) : ' ') + '     ' + text;

  const visual = jobVisual(job, spinnerFrame, paint);
  const statusPlain = `${visual.icon} ${visual.label}`;
  const statusStyled = paint(visual.icon, visual.iconStyle) + ' ' + paint(visual.label, visual.labelStyle);

  const running = isJobRunning(job.status) && job.phase !== 'Cancelling';
  const suffixPlain = running && job.percent != null ? `${job.percent}%` : '';
  const suffixStyled = suffixPlain ? paint(suffixPlain, { fg: COLORS.green, bold: true }) : '';

  const nameBudget = Math.max(
    1,
    width - prefixWidth - visibleWidth(statusPlain) - 2 - (suffixPlain ? visibleWidth(suffixPlain) + 2 : 0),
  );
  const namePlain = truncate(job.fullName, nameBudget);
  const nameStyled = paint(namePlain, selected ? { bold: true, fg: COLORS.green } : { bold: true });

  const bar = selected ? paint('▌', { fg: COLORS.green }) : ' ';
  const numberPlain = String(number).padStart(2, ' ');
  const numberStyled = selected
    ? paint(numberPlain, { fg: COLORS.green, bold: true })
    : paint(numberPlain, { dim: true });
  const gap =
    width -
    prefixWidth -
    visibleWidth(statusPlain) -
    2 -
    visibleWidth(namePlain) -
    (suffixPlain ? visibleWidth(suffixPlain) + 2 : 0);
  const title =
    bar +
    ' ' +
    numberStyled +
    '  ' +
    statusStyled +
    '  ' +
    nameStyled +
    (suffixPlain ? ' '.repeat(Math.max(2, gap)) + suffixStyled : '');

  let secondStyled;
  if (running) {
    const percent = clamp(Number(job.percent ?? 0), 0, 100);
    const barWidth = clamp(Math.floor(contentWidth / 5), 8, 18);
    const pctPlain = `${String(Math.round(percent)).padStart(3, ' ')}%`;
    const phaseBudget = Math.max(1, contentWidth - barWidth - 7);
    const phasePlain = truncate(job.phase || (job.kind === 'update' ? 'Updating' : 'Downloading'), phaseBudget);
    const filled = Math.round((barWidth * percent) / 100);
    const barFilled = paint('█'.repeat(filled), { fg: COLORS.blue });
    const barEmpty = paint('░'.repeat(barWidth - filled), { dim: true });
    secondStyled =
      paint(phasePlain, { dim: true }) +
      '  ' +
      barFilled +
      barEmpty +
      ' ' +
      paint(pctPlain, { fg: COLORS.blue, bold: true });
  } else if (job.phase === 'Cancelling') {
    secondStyled = paint(truncate('Stopping git…', contentWidth), { dim: true });
  } else if (job.status === 'queued') {
    const msg =
      job.kind === 'update'
        ? 'Waiting for the current git operation to finish…'
        : 'Waiting in the download queue…';
    secondStyled = paint(truncate(msg, contentWidth), { dim: true });
  } else if (job.status === 'done') {
    const msg =
      job.kind === 'update'
        ? 'Pulled the latest changes.'
        : 'Added to your catalogue — press Enter to open the folder.';
    secondStyled = paint(truncate(msg, contentWidth), { fg: COLORS.green });
  } else if (job.status === 'failed') {
    secondStyled = paint(truncate(job.error || 'git failed', contentWidth), { fg: COLORS.red });
  } else {
    const msg =
      job.kind === 'download'
        ? 'Cancelled — any partial clone was removed.'
        : 'Cancelled.';
    secondStyled = paint(truncate(msg, contentWidth), { dim: true });
  }

  const pathPlain = truncate(`→ ${job.dest || ''}`, contentWidth);
  const pathStyled = paint(pathPlain, {
    fg: job.status === 'failed' ? COLORS.red : COLORS.blue,
    ...(selected && job.status !== 'failed' ? { underline: true } : {}),
  });

  return [title, withPrefix(secondStyled), withPrefix(pathStyled)];
}

/* -------------------------------------------------------------------------- */
/* Panels (loading, empty, error, prompt)                                      */
/* -------------------------------------------------------------------------- */

function renderLoadingPanel({ state, width, rows, spinnerFrame, paint, topic = null }) {
  const spinner = SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length];
  const titlePlain = topic
    ? `Fetching GitHub topic #${topic.slug}…`
    : `Fetching GitHub Trending · ${PERIOD_META[state.period].label}…`;
  const subtitlePlain = 'This usually takes a second.';
  const entries = [
    {
      plain: `${spinner} ${titlePlain}`,
      styled:
        paint(spinner, { fg: COLORS.blue, bold: true }) + ' ' + paint(titlePlain, { bold: true }),
    },
    { plain: '', styled: '' },
    { plain: subtitlePlain, styled: paint(subtitlePlain, { dim: true }) },
  ];
  const lines = entries.map(({ plain, styled }) =>
    ' '.repeat(Math.max(0, Math.floor((width - visibleWidth(plain)) / 2))) + styled,
  );
  return centerBlock(lines, rows);
}

function limitWrapped(text, width, maxLines) {
  const lines = wrapText(text, width);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, Math.max(1, maxLines));
  const last = kept.length - 1;
  kept[last] = truncate(`${kept[last]}…`, width);
  return kept;
}

/**
 * Generic centered panel: title, paragraphs and an optional dim hint. Lines
 * that do not fit are dropped from the paragraphs, never from the hint.
 */
function renderPanel({
  title,
  titleStyle = { bold: true },
  paragraphs = [],
  hint = '',
  width,
  rows,
  paint,
}) {
  const indent = Math.max(2, Math.min(8, Math.floor(width * 0.08)));
  const textWidth = Math.max(10, width - indent * 2);

  const titleLines = limitWrapped(title, textWidth, Math.max(1, rows - 2));
  const hintLines = hint ? wrapText(hint, textWidth) : [];

  const bodyEntries = [];
  paragraphs.forEach((paragraph, index) => {
    const style = paragraph.style ?? {};
    if (index > 0) bodyEntries.push({ text: '', style });
    for (const line of wrapText(paragraph.text, textWidth)) bodyEntries.push({ text: line, style });
  });

  const reserved = titleLines.length + 1 + (hintLines.length > 0 ? 1 + hintLines.length : 0);
  const maxBody = Math.max(0, rows - reserved);
  const bodyKept = bodyEntries.slice(0, maxBody);
  if (bodyEntries.length > maxBody && bodyKept.length > 0) {
    const last = bodyKept.length - 1;
    if (bodyKept[last].text) {
      bodyKept[last] = {
        ...bodyKept[last],
        text: truncate(`${bodyKept[last].text}…`, textWidth),
      };
    }
  }

  const lines = [];
  for (const line of titleLines) lines.push(paint(line, titleStyle));
  if (bodyKept.length > 0) {
    lines.push('');
    for (const entry of bodyKept) lines.push(entry.text ? paint(entry.text, entry.style) : '');
  }
  if (hintLines.length > 0) {
    lines.push('');
    for (const line of hintLines) lines.push(paint(line, { dim: true }));
  }

  const indented = lines.map((line) => (line ? ' '.repeat(indent) + line : ''));
  return centerBlock(indented, rows);
}

function renderEmptyTrendingPanel({ width, rows, paint, topic = null }) {
  if (topic) {
    return renderPanel({
      title: `No repositories for #${topic.slug}.`,
      paragraphs: [{ text: 'Try another tag with s, or press Esc to go back to Trending.' }],
      width,
      rows,
      paint,
    });
  }
  return renderPanel({
    title: 'Nothing trending right now.',
    paragraphs: [{ text: 'Pick another time period (t) or refresh (r).' }],
    width,
    rows,
    paint,
  });
}

function renderErrorPanel({ message, width, rows, paint, topic = null }) {
  return renderPanel({
    title: topic ? `▲ Couldn't load #${topic.slug}` : "▲ Couldn't load GitHub Trending",
    titleStyle: { fg: COLORS.red, bold: true },
    paragraphs: [{ text: message }],
    hint: topic
      ? 'Press r to retry, or Esc to go back to Trending.'
      : 'Press r to retry, or pick another time period with 1–3 / t.',
    width,
    rows,
    paint,
  });
}

function renderEmptyCataloguePanel({ state, width, rows, paint }) {
  const libraryDir = state.libraryDir || path.join('Projects', 'github');
  return renderPanel({
    title: 'No downloaded repositories yet',
    paragraphs: [
      { text: 'Open Trending with Tab, then press d on a repository to download it.' },
      { text: 'Press a to add owner/repo or a GitHub URL.' },
      { text: 'Packages are cloned into:', style: { dim: true } },
      { text: libraryDir, style: { fg: COLORS.blue } },
    ],
    hint: 'Ctrl+D or Shift+D downloads a repository by URL.',
    width,
    rows,
    paint,
  });
}

function renderNoMatchesPanel({ query, width, rows, paint }) {
  return renderPanel({
    title: `No packages match "${query}".`,
    paragraphs: [
      { text: 'Try another search, or press Esc to clear the filter.' },
      { text: 'Use #tag to match a tag, or / to edit the filter.' },
    ],
    hint: 'Press a to add a repository, s to change the sort.',
    width,
    rows,
    paint,
  });
}

function renderEmptyDownloadsPanel({ state, width, rows, paint }) {
  const libraryDir = state.libraryDir || path.join('Projects', 'github');
  return renderPanel({
    title: 'Nothing in the download queue',
    paragraphs: [
      { text: 'Press d on a trending repository to download it.' },
      { text: `Packages are cloned into ${libraryDir}.`, style: { dim: true } },
    ],
    hint: 'Tab cycles views; Ctrl+D downloads a repository by URL.',
    width,
    rows,
    paint,
  });
}

function renderConfirmPrompt({ prompt, width, rows, libraryDir, paint }) {
  const indent = Math.max(2, Math.min(8, Math.floor(width * 0.08)));
  const textWidth = Math.max(10, width - indent * 2);
  const isDownload = prompt.type === 'download';
  const repo = isDownload ? prompt.repo : prompt.entry;
  const base = libraryDir || path.join('Projects', 'github');
  const dest = path.join(base, repo.owner, repo.name);

  const titlePlain = truncate(
    isDownload ? `Download ${repo.fullName}?` : `Remove ${repo.fullName}?`,
    textWidth,
  );
  const titleStyle = isDownload
    ? { bold: true, fg: COLORS.green }
    : { bold: true, fg: COLORS.red };

  // Keep the title, one explanation line, up to (rows - 5) path lines, and
  // the yes/no options visible even in the smallest supported terminal.
  const pathLines = limitWrapped(dest, textWidth, Math.max(1, rows - 5));
  const choice = confirmationChoice(prompt);
  const yesColor = isDownload ? COLORS.green : COLORS.red;
  // The highlighted button is marked with a bar (still visible without color)
  // and a colored label when colors are enabled.
  const button = (label, selected, accent) => {
    const marker = selected ? paint('▌ ', { fg: accent, bold: true }) : '  ';
    const text = selected
      ? paint(label, { fg: COLORS.onAccent, bg: accent, bold: true })
      : paint(label, { dim: true });
    return marker + text;
  };
  const options =
    button(`[y] ${isDownload ? 'Yes, download' : 'Yes, delete'}`, choice === 'yes', yesColor) +
    '    ' +
    button('[n] No', choice === 'no', COLORS.green);

  const lines = [
    paint(titlePlain, titleStyle),
    '',
    paint(isDownload ? 'Clones the repository into:' : 'Deletes this folder and its catalogue entry:', {
      dim: true,
    }),
    ...pathLines.map((line) => paint(line)),
    '',
    options,
  ];
  return centerBlock(
    lines.map((line) => (line ? ' '.repeat(indent) + line : '')),
    rows,
  );
}

/**
 * Shared renderer for the editable text prompts (tags, catalogue filter,
 * add repository, topic search). Shows the prompt title, a wrapped hint, the
 * input line and one optional live info/error line.
 */
function renderTextPrompt({ prompt, state, width, rows, paint }) {
  const indent = Math.max(2, Math.min(8, Math.floor(width * 0.08)));
  const textWidth = Math.max(10, width - indent * 2);
  const value = String(prompt.value ?? '');

  let titlePlain = '';
  let hintText = '';
  let info = '';
  let infoTone = 'dim';

  if (prompt.type === 'tags') {
    titlePlain = `Tags for ${prompt.entry?.fullName ?? ''}`;
    hintText = 'Comma-separated tags, e.g. ai, agents, cli. Press Enter to save.';
  } else if (prompt.type === 'filter') {
    titlePlain = 'Filter catalogue';
    hintText = 'Match name, owner, language, #tag or description. Enter keeps it, Esc reverts.';
    const trimmed = value.trim();
    const visibleCount = visibleCatalogue({ ...state, catalogueQuery: value }).length;
    const total = Array.isArray(state.catalogue) ? state.catalogue.length : 0;
    if (trimmed) {
      info = `${visibleCount} of ${total} ${total === 1 ? 'package matches' : 'packages match'}.`;
      infoTone = 'info';
    } else {
      info = `${total} ${total === 1 ? 'package' : 'packages'} in the catalogue.`;
      infoTone = 'dim';
    }
  } else if (prompt.type === 'add') {
    const isDownload = prompt.mode === 'download';
    titlePlain = isDownload ? 'Download a repository' : 'Add a repository';
    hintText = isDownload
      ? 'Enter a GitHub URL or owner/repo. Clipboard text is preselected; Enter downloads, Esc cancels.'
      : 'Enter owner/repo or a GitHub URL (e.g. microsoft/vscode).';
    if (prompt.error) {
      info = prompt.error;
      infoTone = 'error';
    } else if (prompt.selected && value) {
      info = 'Clipboard text selected — type to replace it or press Enter to download.';
    }
  } else if (prompt.type === 'topic') {
    titlePlain = 'Search GitHub by tag';
    hintText = 'Type a topic tag, e.g. ai, cli or react. Enter browses github.com/topics.';
    if (prompt.error) {
      info = prompt.error;
      infoTone = 'error';
    } else {
      const slug = normalizeTopicSlug(value);
      if (slug) info = `Topic: #${slug}`;
    }
  }

  const infoLines = info ? limitWrapped(info, textWidth, 2) : [];
  // title + blank + hint lines + blank + input + info lines must fit in rows.
  const reserved = 4 + infoLines.length;
  const hintLines = limitWrapped(hintText, textWidth, Math.max(1, rows - reserved));
  const shownValue = truncateStart(value, Math.max(1, textWidth - 3));
  const valueStyled = prompt.selected && shownValue
    ? paint(shownValue, { fg: COLORS.onAccent, bg: COLORS.blue, bold: true })
    : paint(shownValue, { fg: COLORS.blue });
  const inputLine =
    paint('>', { bold: true, fg: COLORS.green }) +
    ' ' +
    valueStyled +
    paint('▌', { fg: COLORS.green });
  const infoStyle =
    infoTone === 'error'
      ? { fg: COLORS.red, bold: true }
      : infoTone === 'info'
        ? { fg: COLORS.blue }
        : { dim: true };

  const lines = [
    paint(truncate(titlePlain, textWidth), { bold: true }),
    '',
    ...hintLines.map((line) => (line ? paint(line, { dim: true }) : '')),
    '',
    inputLine,
    ...infoLines.map((line) => (line ? paint(line, infoStyle) : '')),
  ];
  return centerBlock(
    lines.map((line) => (line ? ' '.repeat(indent) + line : '')),
    rows,
  );
}

/* -------------------------------------------------------------------------- */
/* Help overlay                                                                */
/* -------------------------------------------------------------------------- */

function helpEntriesFor(view) {
  const entries = [];
  if (view === 'catalogue') {
    entries.push(
      { header: 'Catalogue' },
      { keys: '1 / 2', label: 'Switch between Downloaded and ★ Starred lists' },
      { keys: '↑/k, ↓/j', label: 'Move between packages' },
      { keys: 'PgUp/PgDn', label: 'Move a page (also ←/h and →/l)' },
      { keys: 'Home/End, g/G', label: 'First or last package' },
      { keys: 'Enter / o', label: 'Open folder (or Little Zen for starred-only repos)' },
      { keys: 'u / Shift+U', label: 'Update selected package / update all downloaded packages' },
      { keys: 'x / Delete', label: 'Remove downloaded package (asks first) or unstar' },
      { keys: 't', label: 'Edit tags' },
      { keys: 'b', label: 'Open the repository page in the browser' },
      { keys: 'd / R', label: 'Clone a starred-only or missing package' },
      { keys: 'a', label: 'Add a repository by owner/repo or GitHub URL' },
      { keys: '/', label: 'Filter by name, owner, language, #tag or description' },
      { keys: 's', label: 'Cycle sort: Recent, Updated, Name, Stars, Language' },
      { keys: 'r', label: 'Reload the catalogue from disk' },
    );
  } else if (view === 'downloads') {
    entries.push(
      { header: 'Downloads' },
      { keys: '↑/k, ↓/j', label: 'Move between jobs' },
      { keys: 'PgUp/PgDn', label: 'Move a page (also ←/h and →/l)' },
      { keys: 'Home/End, g/G', label: 'First or last job' },
      { keys: 'x / Delete', label: 'Cancel the selected queued or running job' },
      { keys: 'Enter / o', label: 'Open the folder of a finished download' },
    );
  } else {
    entries.push(
      { header: 'Trending' },
      { keys: '↑/k, ↓/j', label: 'Move between repositories (↓ on last item loads more)' },
      { keys: '←/h, →/l', label: 'Previous or next page (also PgUp/PgDn, p/n)' },
      { keys: 'Home/End, g/G', label: 'First or last repository' },
      { keys: '1 / 2 / 3', label: 'Daily/Weekly/Monthly (or Rising/Active/All-Time in Topic)' },
      { keys: 't', label: 'Cycle period (or topic sort mode while in a topic search)' },
      { keys: 'Enter', label: 'Open the repository in Little Zen' },
      { keys: 's', label: 'Star / unstar repository (bookmarks to Catalogue without cloning)' },
      { keys: 'd', label: 'Download the selected repository (asks first)' },
      { keys: 'r', label: 'Refresh the current list (bypasses the cache)' },
      { keys: '/ or Shift+S', label: 'Search repositories by GitHub topic tag' },
      { keys: 'Esc', label: 'Leave a topic search and return to Trending' },
    );
  }
  entries.push(
    { header: 'Every tab' },
    { keys: 'Tab/Shift+Tab', label: 'Cycle Trending, Catalogue and Downloads' },
    { keys: 'Ctrl+D / Shift+D', label: 'Download a repository by GitHub URL or owner/repo (pastes clipboard)' },
    { keys: '?', label: 'Open or close this help' },
    { keys: 'q / Ctrl+C', label: 'Quit (Ctrl+C also works inside dialogs)' },
    { keys: 'Esc', label: 'Close help or a dialog, clear a filter, or go back a tab' },
    { header: 'Dialogs and text prompts' },
    { keys: '←/→, h/l', label: 'Choose Yes or No in a confirmation' },
    { keys: 'Enter', label: 'Activate the highlighted choice, save input or run a search' },
    { keys: 'y / n', label: 'Answer a confirmation directly' },
    { keys: 'Backspace', label: 'Delete the last character in a text prompt' },
    { keys: 'Ctrl+U', label: 'Clear a text prompt' },
    { keys: 'Esc', label: 'Cancel a dialog without changing anything' },
  );
  return entries;
}

function buildHelpLines({ view, width, paint }) {
  const entries = helpEntriesFor(view);
  const keyCol = Math.min(
    14,
    entries.reduce((max, item) => (item.keys ? Math.max(max, visibleWidth(item.keys)) : max), 0),
  );
  const gap = 2;
  const labelWidth = Math.max(8, width - keyCol - gap);
  const lines = [];
  for (const item of entries) {
    if (item.header) {
      if (lines.length > 0) lines.push({ plain: '', styled: '' });
      lines.push({
        plain: item.header,
        styled: paint(item.header, { bold: true, fg: COLORS.yellow }),
      });
      continue;
    }
    for (const [index, part] of wrapText(item.label, labelWidth).entries()) {
      const keyText = index === 0 ? item.keys.padEnd(keyCol, ' ') : ' '.repeat(keyCol);
      const plain = `${keyText}${' '.repeat(gap)}${part}`;
      const styled =
        (index === 0 ? paint(keyText, { bold: true, fg: COLORS.blue }) : keyText) +
        ' '.repeat(gap) +
        part;
      lines.push({ plain, styled });
    }
  }
  return lines;
}

function helpGeometry(width, rows) {
  const indent = Math.max(2, Math.min(6, Math.floor(width * 0.06)));
  const textWidth = Math.max(10, width - indent * 2);
  const visibleRows = Math.max(1, rows - 2); // title + blank line
  return { indent, textWidth, visibleRows };
}

/**
 * Highest useful help scroll offset for the current view and terminal size
 * (rows is the full terminal height, the same value passed to renderApp).
 * The app clamps state.helpScroll with this after drawing so G/End can be
 * stepped back with k or PgUp.
 */
export function maxHelpScroll({ view = 'trending', width = 100, rows = 30 } = {}) {
  const cols = Math.max(1, Math.floor(Number(width) || 0));
  const height = Math.max(1, Math.floor(Number(rows) || 0));
  const headerRows = cols >= SINGLE_ROW_MIN_WIDTH ? 1 : 2;
  const bodyRows = Math.max(1, height - headerRows - 3);
  const { textWidth, visibleRows } = helpGeometry(cols, bodyRows);
  const lines = buildHelpLines({ view, width: textWidth, paint: (text) => text });
  return Math.max(0, lines.length - visibleRows);
}

function renderHelpOverlay({ state, view, width, rows, paint }) {
  const { indent, textWidth, visibleRows } = helpGeometry(width, rows);
  const lines = buildHelpLines({ view, width: textWidth, paint });
  const viewLabel = VIEW_META.find((item) => item.id === view)?.label ?? 'Trending';
  const title = truncate(`Keys — ${viewLabel}`, textWidth);
  const maxScroll = Math.max(0, lines.length - visibleRows);
  const scroll = clamp(Math.floor(Number(state.helpScroll) || 0), 0, maxScroll);
  const slice = lines.slice(scroll, scroll + visibleRows);
  const out = [
    ' '.repeat(indent) + paint(title, { bold: true, fg: COLORS.green }),
    '',
    ...slice.map((line) => (line.plain ? ' '.repeat(indent) + line.styled : '')),
  ];
  return {
    lines: fitBody(out, rows),
    scroll,
    shown: slice.length,
    total: lines.length,
  };
}

/* -------------------------------------------------------------------------- */
/* Too-small terminal                                                          */
/* -------------------------------------------------------------------------- */

function renderTooSmall({ width, height, color }) {
  const paint = (text, style) => paintText(text, style, color);
  return [
    paint('Terminal too small', { bold: true, fg: COLORS.yellow }),
    paint(
      `Resize to at least ${MIN_WIDTH} × ${MIN_HEIGHT} columns (now ${width} × ${height}).`,
      { dim: true },
    ),
    paint('Press q to quit.', { dim: true }),
  ].join('\r\n');
}

/* -------------------------------------------------------------------------- */
/* Main renderer                                                               */
/* -------------------------------------------------------------------------- */

function summarizeActiveJob(job, spinner, budget) {
  const running = isJobRunning(job.status);
  const verb = job.kind === 'update' ? 'Updating' : 'Downloading';
  let text = running
    ? `${spinner} ${verb} ${job.fullName}…${job.percent != null ? ` ${job.percent}%` : ''}`
    : `${spinner} Queued: ${job.fullName}…`;
  const suffix = '  ·  Tab downloads';
  if (visibleWidth(text) + visibleWidth(suffix) <= budget) text += suffix;
  return truncate(text, budget);
}

/**
 * Render a full frame.
 *
 * @param {object} options
 * @param {object} options.state      state from state.js
 * @param {number} options.width      terminal columns
 * @param {number} options.height     terminal rows
 * @param {number} [options.spinnerFrame]
 * @param {boolean} [options.color]
 * @returns {string} frame lines joined with CRLF (one line per terminal row)
 */
export function renderApp({
  state,
  width,
  height,
  spinnerFrame = 0,
  color = true,
}) {
  const cols = Math.max(1, Math.floor(width));
  const rows = Math.max(1, Math.floor(height));
  const paint = (text, style) => paintText(text, style, color);

  if (cols < MIN_WIDTH || rows < MIN_HEIGHT) {
    return renderTooSmall({ width: cols, height: rows, color });
  }

  const view = VIEWS.includes(state.view) ? state.view : 'trending';
  const prompt = state.prompt ?? null;

  // ---- Header -------------------------------------------------------------
  const headerLines = renderHeaderLines({ state: { ...state, view }, width: cols, paint });
  const bodyRows = rows - headerLines.length - 3; // header + rule + body + rule + footer
  const rule = paint('─'.repeat(cols), { dim: true });

  // ---- Trending layout ----------------------------------------------------
  const topicActive = view === 'trending' && Boolean(state.topic?.active);
  const topic = topicActive ? state.topic : null;
  const entry = topicActive
    ? state.topic
    : (state.cache?.[state.period] ?? {
        items: [],
        fetchedAt: null,
        loading: false,
        error: null,
      });
  const items = Array.isArray(entry.items) ? entry.items : [];
  const total = items.length;
  const selected = total > 0 ? clamp(state.selected, 0, total - 1) : 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages - 1, Math.floor(selected / PAGE_SIZE));
  const localIndex = selected - page * PAGE_SIZE;
  const pageItems = items.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  const capacity = Math.max(1, Math.floor((bodyRows + 1) / 4));
  const pageWindow = layoutWindow(pageItems.length, localIndex, capacity);
  const first = total > 0 ? page * PAGE_SIZE + pageWindow.start + 1 : 0;
  const last = total > 0 ? page * PAGE_SIZE + pageWindow.start + pageWindow.visible : 0;

  // ---- Catalogue / downloads layout ---------------------------------------
  const catalogue = Array.isArray(state.catalogue) ? state.catalogue : [];
  const catalogueVisible = visibleCatalogue(state);
  const catTotal = catalogue.length;
  const catVisibleTotal = catalogueVisible.length;
  const catSelected =
    catVisibleTotal > 0 ? clamp(state.catalogueSelected ?? 0, 0, catVisibleTotal - 1) : 0;
  const catWindow = layoutWindow(catVisibleTotal, catSelected, capacity);
  const catFirst = catVisibleTotal > 0 ? catWindow.start + 1 : 0;
  const catLast = catVisibleTotal > 0 ? catWindow.start + catWindow.visible : 0;
  const catalogueQuery = String(state.catalogueQuery ?? '').trim();
  const filtering = catalogueQuery.length > 0;

  const jobs = Array.isArray(state.jobs) ? state.jobs : [];
  const jobTotal = jobs.length;
  const jobSelected = jobTotal > 0 ? clamp(state.downloadsSelected ?? 0, 0, jobTotal - 1) : 0;
  const jobWindow = layoutWindow(jobTotal, jobSelected, capacity);
  const activeJob =
    jobs.find((job) => isJobRunning(job.status)) ?? jobs.find((job) => job.status === 'queued');

  // ---- Body ---------------------------------------------------------------
  let body = [];
  let helpInfo = null;
  if (state.helpOpen) {
    helpInfo = renderHelpOverlay({ state, view, width: cols, rows: bodyRows, paint });
    body = helpInfo.lines;
  } else if (prompt) {
    if (prompt.type === 'download' || prompt.type === 'remove') {
      body = renderConfirmPrompt({
        prompt,
        width: cols,
        rows: bodyRows,
        libraryDir: state.libraryDir,
        paint,
      });
    } else {
      body = renderTextPrompt({ prompt, state, width: cols, rows: bodyRows, paint });
    }
  } else if (view === 'trending') {
    if (total === 0) {
      if (entry.error && !entry.loading) {
        body = renderErrorPanel({ message: entry.error, width: cols, rows: bodyRows, paint, topic });
      } else if (entry.loading || entry.fetchedAt == null) {
        body = renderLoadingPanel({ state, width: cols, rows: bodyRows, spinnerFrame, paint, topic });
      } else {
        body = renderEmptyTrendingPanel({ width: cols, rows: bodyRows, paint, topic });
      }
    } else {
      for (let i = pageWindow.start; i < pageWindow.start + pageWindow.visible; i += 1) {
        if (i > pageWindow.start) body.push(rule);
        body.push(
          ...renderItemLines({
            repo: pageItems[i],
            number: i + 1,
            selected: page * PAGE_SIZE + i === selected,
            width: cols,
            paint,
          }),
        );
      }
      body = fitBody(body, bodyRows);
    }
  } else if (view === 'catalogue') {
    if (catTotal === 0) {
      body = renderEmptyCataloguePanel({ state, width: cols, rows: bodyRows, paint });
    } else if (catVisibleTotal === 0) {
      body = renderNoMatchesPanel({ query: catalogueQuery, width: cols, rows: bodyRows, paint });
    } else {
      for (let i = catWindow.start; i < catWindow.start + catWindow.visible; i += 1) {
        if (i > catWindow.start) body.push(rule);
        body.push(
          ...renderCatalogueItemLines({
            entry: catalogueVisible[i],
            number: i + 1,
            selected: i === catSelected,
            width: cols,
            libraryDir: state.libraryDir,
            paint,
          }),
        );
      }
      body = fitBody(body, bodyRows);
    }
  } else {
    if (jobTotal === 0) {
      body = renderEmptyDownloadsPanel({ state, width: cols, rows: bodyRows, paint });
    } else {
      for (let i = jobWindow.start; i < jobWindow.start + jobWindow.visible; i += 1) {
        if (i > jobWindow.start) body.push(rule);
        body.push(
          ...renderDownloadItemLines({
            job: jobs[i],
            number: i + 1,
            selected: i === jobSelected,
            width: cols,
            spinnerFrame,
            paint,
          }),
        );
      }
      body = fitBody(body, bodyRows);
    }
  }

  // ---- Footer -------------------------------------------------------------
  const spinner = SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length];

  let rightPlain = '';
  if (state.helpOpen && helpInfo) {
    rightPlain = `lines ${helpInfo.total === 0 ? 0 : helpInfo.scroll + 1}–${
      helpInfo.scroll + helpInfo.shown
    } of ${helpInfo.total}`;
  } else if (view === 'trending') {
    if (total > 0) {
      // A trailing "+" means another page can be loaded on demand.
      const more = entry.exhausted === true ? '' : '+';
      rightPlain = `${first}–${last} of ${total} · p.${page + 1}/${pages}${more}`;
      if (cols >= 84 && entry.fetchedAt != null) {
        rightPlain += ` · ${formatClock(entry.fetchedAt)}`;
      }
    }
  } else if (view === 'catalogue') {
    if (catTotal > 0) {
      const missing = catalogueVisible.filter((item) => item.available === false).length;
      rightPlain = `${catFirst}–${catLast} of ${catVisibleTotal}`;
      if (filtering) rightPlain += ` · ${catTotal - catVisibleTotal} hidden`;
      if (missing > 0) rightPlain += ` · ${missing} missing`;
    }
  } else if (jobTotal > 0) {
    const runningCount = jobs.filter((job) => isJobRunning(job.status)).length;
    const queuedCount = jobs.filter((job) => job.status === 'queued').length;
    const finishedCount = jobTotal - runningCount - queuedCount;
    const parts = [`${runningCount} active`];
    if (queuedCount > 0) parts.push(`${queuedCount} queued`);
    if (finishedCount > 0) parts.push(`${finishedCount} finished`);
    rightPlain = parts.join(' · ');
  }

  const rightStyled = paint(rightPlain, { dim: true });
  const rightWidth = visibleWidth(rightPlain);
  const leftBudget = Math.max(0, cols - rightWidth - (rightWidth > 0 ? 2 : 0));

  let left;
  if (state.helpOpen) {
    left = renderHintTokens(helpTokens(), leftBudget, paint);
  } else if (prompt) {
    left = renderHintTokens(promptTokens(prompt), leftBudget, paint);
  } else if (view === 'trending' && entry.loading) {
    const listLabel = topic ? `#${topic.slug}` : PERIOD_META[state.period].label.toLowerCase();
    const text = truncate(
      `${spinner} ${total > 0 ? `Refreshing ${listLabel}…` : `Loading ${listLabel}…`}`,
      leftBudget,
    );
    left = { plain: text, styled: paint(text, { fg: COLORS.blue }) };
  } else if (state.status?.text) {
    const text = truncate(state.status.text, leftBudget);
    const toneStyle =
      state.status.tone === 'error'
        ? { fg: COLORS.red, bold: true }
        : state.status.tone === 'success'
          ? { fg: COLORS.green }
          : { fg: COLORS.blue };
    left = { plain: text, styled: paint(text, toneStyle) };
  } else if (view !== 'downloads' && activeJob) {
    const text = summarizeActiveJob(activeJob, spinner, leftBudget);
    left = { plain: text, styled: paint(text, { fg: COLORS.blue }) };
  } else if (view === 'trending' && total > 0 && entry.loadingMore) {
    const listLabel = topic
      ? `#${topic.slug}`
      : `${PERIOD_META[state.period].label.toLowerCase()} trending`;
    const text = truncate(`${spinner} Loading more ${listLabel}…`, leftBudget);
    left = { plain: text, styled: paint(text, { fg: COLORS.blue }) };
  } else if (view === 'trending' && total > 0 && (entry.error || entry.moreError)) {
    const text = truncate(
      entry.error ? `▲ ${entry.error}  (r to retry)` : `▲ ${entry.moreError}  (l to retry)`,
      leftBudget,
    );
    left = { plain: text, styled: paint(text, { fg: COLORS.red }) };
  } else {
    left = renderHintTokens(
      hintTokensFor(view, state.browser, { filtering, topicActive }),
      leftBudget,
      paint,
    );
  }

  const gap = Math.max(0, cols - visibleWidth(left.plain) - rightWidth);
  const footerLine =
    rightWidth > 0 ? left.styled + ' '.repeat(gap) + rightStyled : left.styled;

  return [...headerLines, rule, ...body, rule, footerLine].join('\r\n');
}
