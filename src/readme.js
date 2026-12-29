/**
 * GitHub README fetcher, local-first loader, LRU cache, and Markdown/image
 * block splitter for the OpenTUI preview pane.
 *
 * Splits raw Markdown into ordered blocks:
 *   - { type: 'markdown', content }
 *   - { type: 'badges', items: [{ label, url }] }
 *   - { type: 'image', src, alt, linkUrl, isLocal }
 *
 * Badges and SVG URLs are collapsed into compact pills because OpenTUI's
 * native <image> renderable decodes raster formats (PNG, JPEG, WebP, GIF).
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const README_CACHE_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_MAX_IMAGES = 6;

const LOCAL_README_CANDIDATES = [
  'README.md',
  'readme.md',
  'Readme.md',
  'README.MD',
  'README.markdown',
  'README.txt',
  'README',
];

const BADGE_HOSTS = [
  'img.shields.io',
  'shields.io',
  'badgen.net',
  'flat.badgen.net',
  'badge.fury.io',
  'codecov.io',
  'coveralls.io',
  'travis-ci.org',
  'travis-ci.com',
  'circleci.com',
  'david-dm.org',
  'snyk.io',
  'sonarcloud.io',
  'repology.org',
  'pepy.tech',
  'api.star-history.com',
  'star-history.com',
  'komarev.com',
  'visitor-badge.laobi.icu',
  'hits.seeyoufarm.com',
  'forthebadge.com',
];

const RASTER_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

function stripQueryAndHash(url) {
  return String(url ?? '').split(/[?#]/, 1)[0];
}

function getExtension(url) {
  const clean = stripQueryAndHash(url).toLowerCase();
  const lastDot = clean.lastIndexOf('.');
  if (lastDot === -1) return '';
  const ext = clean.slice(lastDot);
  return ext.length <= 6 ? ext : '';
}

/**
 * Rewrite GitHub blob URLs and relative paths into fetchable raw URLs or
 * verified local file paths.
 */
export function resolveReadmeImageUrl(
  rawSrc,
  { owner = '', repo = '', branch = 'HEAD', localDir = '' } = {},
) {
  const trimmed = String(rawSrc ?? '').trim().replace(/^<|>$/g, '');
  if (!trimmed || trimmed.startsWith('data:')) {
    return { src: trimmed, isLocal: false };
  }

  if (trimmed.startsWith('//')) {
    return { src: `https:${trimmed}`, isLocal: false };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname === 'github.com') {
        const parts = parsed.pathname.split('/').filter(Boolean);
        // github.com/:owner/:repo/blob/:branch/:path...
        if (parts.length >= 5 && (parts[2] === 'blob' || parts[2] === 'raw')) {
          const rawUrl = `https://raw.githubusercontent.com/${parts[0]}/${parts[1]}/${parts.slice(3).join('/')}`;
          return { src: rawUrl, isLocal: false };
        }
      }
      return { src: parsed.toString(), isLocal: false };
    } catch {
      return { src: trimmed, isLocal: false };
    }
  }

  // Relative path inside the repository
  const cleanRelative = stripQueryAndHash(trimmed)
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');

  if (localDir && cleanRelative) {
    const root = path.resolve(localDir);
    const candidate = path.resolve(root, cleanRelative);
    if (
      (candidate === root || candidate.startsWith(root + path.sep)) &&
      existsSync(candidate)
    ) {
      return { src: candidate, isLocal: true };
    }
  }

  if (owner && repo && cleanRelative) {
    return {
      src: `https://raw.githubusercontent.com/${owner}/${repo}/${branch || 'HEAD'}/${cleanRelative}`,
      isLocal: false,
    };
  }

  return { src: trimmed, isLocal: false };
}

/**
 * Detect SVG images and status/shield badges that should render as compact
 * text pills rather than raster screenshot boxes.
 */
export function isBadgeOrVectorUrl(url, alt = '') {
  const value = String(url ?? '').trim();
  if (!value) return true;
  if (value.startsWith('data:image/svg')) return true;

  const ext = getExtension(value);
  if (ext === '.svg') return true;

  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    if (BADGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
      return true;
    }
    if (
      host === 'github.com' &&
      /\/actions\/workflows\/.+\/badge(\.svg)?$/i.test(parsed.pathname)
    ) {
      return true;
    }
    if (/badge/i.test(parsed.pathname) && !RASTER_EXTENSIONS.has(ext)) {
      return true;
    }
  } catch {
    // Local path or non-URL
    if (ext === '.svg') return true;
  }

  if (/badge/i.test(alt) && !RASTER_EXTENSIONS.has(ext)) {
    return true;
  }

  return false;
}

/**
 * Check whether an image URL/path is likely a raster format OpenTUI can decode.
 */
export function isSupportedRasterImage(url) {
  const value = String(url ?? '').trim();
  if (!value) return false;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);/i.test(value)) return true;

  const ext = getExtension(value);
  if (RASTER_EXTENSIONS.has(ext)) return true;

  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    // GitHub user-attachments / uploaded screenshots often omit extensions.
    if (
      host === 'user-images.githubusercontent.com' ||
      host === 'private-user-images.githubusercontent.com' ||
      (host === 'github.com' && parsed.pathname.startsWith('/user-attachments/assets/'))
    ) {
      return true;
    }
  } catch {
    /* ignore */
  }

  return false;
}

function extractHtmlAttribute(tag, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = tag.match(re);
  if (!match) return '';
  return (match[1] ?? match[2] ?? match[3] ?? '').trim();
}

function stripOuterHtmlWrappers(line) {
  return line
    .replace(/<\/?(?:p|div|center|picture|source|figure|figcaption|a|br)\b[^>]*>/gi, '')
    .trim();
}

function parseImageLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Linked markdown image(s) or plain markdown image(s) on one line:
  // e.g. [![Build](https://img.shields.io/...)](https://...) ![Demo](./demo.png)
  const mdImagePattern =
    /(?:\[\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*\]\(([^)\s]+)\)|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\))/g;

  const mdMatches = [...trimmed.matchAll(mdImagePattern)];
  if (mdMatches.length > 0) {
    const remainder = trimmed.replace(mdImagePattern, '').replace(/[\s|·•-]+/g, '');
    if (remainder.length === 0) {
      return mdMatches.map((m) =>
        m[2]
          ? { alt: (m[1] || '').trim(), src: m[2].trim(), linkUrl: m[3].trim() }
          : { alt: (m[4] || '').trim(), src: m[5].trim(), linkUrl: '' },
      );
    }
  }

  // HTML <img> tags (optionally wrapped in <p>, <div>, <a>, <picture>)
  const imgTagPattern = /<img\b[^>]*>/gi;
  const imgTags = trimmed.match(imgTagPattern);
  if (imgTags && imgTags.length > 0) {
    const withoutImgs = stripOuterHtmlWrappers(trimmed.replace(imgTagPattern, ''));
    if (withoutImgs.length === 0) {
      const linkMatch = trimmed.match(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const outerHref = (linkMatch?.[1] ?? linkMatch?.[2] ?? '').trim();
      return imgTags
        .map((tag) => ({
          alt: extractHtmlAttribute(tag, 'alt') || extractHtmlAttribute(tag, 'title'),
          src: extractHtmlAttribute(tag, 'src'),
          linkUrl: outerHref,
        }))
        .filter((item) => Boolean(item.src));
    }
  }

  return null;
}

function cleanBadgeLabel(alt, src) {
  const text = String(alt ?? '').replace(/\s+/g, ' ').trim();
  if (text) return text;
  try {
    const parsed = new URL(src);
    const segment = parsed.pathname.split('/').filter(Boolean).pop() || parsed.hostname;
    return decodeURIComponent(segment).replace(/\.svg$/i, '');
  } catch {
    return 'badge';
  }
}

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  middot: '·',
  bull: '•',
  rarr: '→',
  larr: '←',
};

export function decodeHtmlEntities(text) {
  return String(text ?? '').replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (full, entity) => {
      const lower = entity.toLowerCase();
      if (lower.startsWith('#x')) {
        const cp = parseInt(lower.slice(2), 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
      }
      if (lower.startsWith('#')) {
        const cp = parseInt(lower.slice(1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
      }
      return NAMED_ENTITIES[lower] ?? full;
    },
  );
}

function resolveReadmeLinkUrl(rawHref, { owner = '', repo = '', branch = 'HEAD' } = {}) {
  const trimmed = decodeHtmlEntities(String(rawHref ?? '').trim());
  if (!trimmed) return '';
  if (/^(?:https?:|mailto:)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('#')) return trimmed;
  if (owner && repo) {
    const clean = trimmed.replace(/^\.\/+/, '').replace(/^\/+/, '');
    if (clean) return `https://github.com/${owner}/${repo}/blob/${branch || 'HEAD'}/${clean}`;
  }
  return trimmed;
}

function normalizeNonFenceHtml(segment, ctx) {
  // Protect inline code spans (`...`) so HTML examples inside backticks stay verbatim.
  const codeSpans = [];
  let text = segment.replace(/(`+)([\s\S]*?)\1/g, (match) => {
    const idx = codeSpans.push(match) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  // 1. Strip HTML comments.
  text = text.replace(/<!--[\s\S]*?-->/g, '');

  // 2. Convert <pre><code>...</code></pre> blocks to fenced Markdown code blocks.
  text = text.replace(
    /<pre\b[^>]*>\s*<code\b([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/gi,
    (_, attrs, code) => {
      const langMatch = String(attrs || '').match(/\blang(?:uage)?-([a-z0-9_+-]+)/i);
      const lang = langMatch ? langMatch[1] : '';
      return `\n\`\`\`${lang}\n${decodeHtmlEntities(code).replace(/^\n+|\n+$/g, '')}\n\`\`\`\n`;
    },
  );
  text = text.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, code) => {
    return `\n\`\`\`\n${decodeHtmlEntities(code).replace(/^\n+|\n+$/g, '')}\n\`\`\`\n`;
  });

  // 3. Collapse <picture>...</picture> (prefer dark-mode <source> if present, else fallback <img>).
  text = text.replace(/<picture\b[^>]*>([\s\S]*?)<\/picture>/gi, (_, inner) => {
    const imgMatch = inner.match(/<img\b[^>]*>/i);
    if (!imgMatch) return '';
    const alt = decodeHtmlEntities(
      extractHtmlAttribute(imgMatch[0], 'alt') || extractHtmlAttribute(imgMatch[0], 'title'),
    );
    let src = decodeHtmlEntities(extractHtmlAttribute(imgMatch[0], 'src'));
    const darkSource = inner.match(
      /<source\b[^>]*prefers-color-scheme\s*:\s*dark[^>]*>/i,
    );
    if (darkSource) {
      const srcset = decodeHtmlEntities(extractHtmlAttribute(darkSource[0], 'srcset'));
      const firstUrl = srcset.split(/[\s,]+/).find(Boolean);
      if (firstUrl) src = firstUrl;
    }
    return src ? `\n![${alt}](${src})\n` : '';
  });

  // 4. Convert linked images <a href="..."><img ...></a> (single or multiline) to [![alt](src)](href).
  text = text.replace(
    /<a\b([^>]*)>\s*(<img\b[^>]*>)\s*<\/a>/gi,
    (_, aAttrs, imgTag) => {
      const href = resolveReadmeLinkUrl(extractHtmlAttribute(aAttrs, 'href'), ctx);
      const src = decodeHtmlEntities(extractHtmlAttribute(imgTag, 'src'));
      const alt = decodeHtmlEntities(
        extractHtmlAttribute(imgTag, 'alt') || extractHtmlAttribute(imgTag, 'title'),
      );
      if (!src) return '';
      return href && !href.startsWith('#') ? `[![${alt}](${src})](${href})` : `![${alt}](${src})`;
    },
  );

  // 5. Convert remaining standalone/inline <img ...> tags to ![alt](src).
  text = text.replace(/<img\b[^>]*>/gi, (imgTag) => {
    const src = decodeHtmlEntities(extractHtmlAttribute(imgTag, 'src'));
    if (!src) return '';
    const alt = decodeHtmlEntities(
      extractHtmlAttribute(imgTag, 'alt') || extractHtmlAttribute(imgTag, 'title'),
    );
    return `![${alt}](${src})`;
  });

  // 6. Convert inline formatting tags before <a>/headings so nested tags become Markdown.
  text = text.replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_, inner) => {
    const clean = inner.trim();
    return clean ? `**${clean}**` : '';
  });
  text = text.replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_, inner) => {
    const clean = inner.trim();
    return clean ? `*${clean}*` : '';
  });
  text = text.replace(/<(?:del|s|strike)\b[^>]*>([\s\S]*?)<\/(?:del|s|strike)>/gi, (_, inner) => {
    const clean = inner.trim();
    return clean ? `~~${clean}~~` : '';
  });
  text = text.replace(/<(?:code|kbd)\b[^>]*>([\s\S]*?)<\/(?:code|kbd)>/gi, (_, inner) => {
    const clean = decodeHtmlEntities(inner).trim();
    return clean ? `\`${clean}\`` : '';
  });

  // 7. Convert <a href="...">text</a> (including multiline & nested inline formatting).
  text = text.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_, attrs, inner) => {
    const href = resolveReadmeLinkUrl(extractHtmlAttribute(attrs, 'href'), ctx);
    const label = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (!href) return label; // Empty anchor like <a name="top"></a>
    if (!label) return href.startsWith('#') ? '' : `<${href}>`;
    if (href.startsWith('#')) return label;
    return `[${label}](${href})`;
  });

  // 8. Convert HTML headings <h1>..<h6>.
  text = text.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, inner) => {
    const hashes = '#'.repeat(Number(level));
    const clean = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    return clean ? `\n\n${hashes} ${clean}\n\n` : '';
  });

  // 9. Convert <summary>, <li>, <blockquote>, <br>, <hr>.
  text = text.replace(/<summary\b[^>]*>([\s\S]*?)<\/summary>/gi, (_, inner) => {
    const clean = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    return clean ? `\n\n**▸ ${clean}**\n\n` : '';
  });
  text = text.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => {
    const clean = inner.replace(/\s+/g, ' ').trim();
    return clean ? `\n- ${clean}` : '';
  });
  text = text.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
    const quoted = inner
      .trim()
      .split('\n')
      .map((line) => `> ${line.trim()}`)
      .join('\n');
    return `\n\n${quoted}\n\n`;
  });
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<hr\s*\/?>/gi, '\n\n---\n\n');

  // 10. Unwrap remaining structural/presentational HTML tags (preserving their inner text).
  text = text.replace(
    /<\/?(?:p|div|center|span|details|ul|ol|section|article|header|footer|nav|main|aside|figure|figcaption|sub|sup|small|mark|font|ins|u|dl|dt|dd|tbody|thead|tfoot|tr|td|th|table)\b[^>]*>/gi,
    (tag) => (/^<\/?(?:p|div|center|details|ul|ol|section|figure|figcaption|tr|table)\b/i.test(tag) ? '\n' : ''),
  );

  // 11. Decode HTML entities in prose.
  text = decodeHtmlEntities(text);

  // 12. Restore protected inline code spans and collapse excess blank lines.
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSpans[Number(idx)] ?? '');
  text = text.replace(/\n{3,}/g, '\n\n');

  return text;
}

/**
 * Normalize raw HTML tags in GitHub READMEs into clean CommonMark/GFM while
 * keeping fenced code blocks and inline code spans untouched.
 */
export function normalizeReadmeHtml(markdown, ctx = {}) {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let nonFence = [];
  let inFence = false;
  let fenceMarker = '';

  const flushNonFence = () => {
    if (nonFence.length === 0) return;
    out.push(normalizeNonFenceHtml(nonFence.join('\n'), ctx));
    nonFence = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      if (!inFence) {
        flushNonFence();
        inFence = true;
        fenceMarker = fenceMatch[1][0];
        out.push(line);
      } else if (trimmed.startsWith(fenceMarker.repeat(3))) {
        inFence = false;
        fenceMarker = '';
        out.push(line);
      } else {
        out.push(line);
      }
      continue;
    }

    if (inFence) {
      out.push(line);
    } else {
      nonFence.push(line);
    }
  }

  flushNonFence();
  return out.join('\n');
}

/**
 * Parse Markdown into ordered display blocks for OpenTUI.
 *
 * @param {string} markdown
 * @param {object} [options]
 * @param {string} [options.owner]
 * @param {string} [options.repo]
 * @param {string} [options.branch]
 * @param {string} [options.localDir]
 * @param {number} [options.maxImages]
 */
export function parseReadmeBlocks(
  markdown,
  {
    owner = '',
    repo = '',
    branch = 'HEAD',
    localDir = '',
    maxImages = DEFAULT_MAX_IMAGES,
  } = {},
) {
  const source = normalizeReadmeHtml(markdown, { owner, repo, branch });
  const rawLines = source.split('\n');

  const blocks = [];
  let mdBuffer = [];
  let badgeBuffer = [];
  let inFence = false;
  let fenceMarker = '';
  let inHtmlComment = false;
  let totalRasterImages = 0;
  let hiddenImages = 0;

  const flushMarkdown = () => {
    const text = mdBuffer.join('\n').trim();
    mdBuffer = [];
    if (text) blocks.push({ type: 'markdown', content: text });
  };

  const flushBadges = () => {
    if (badgeBuffer.length === 0) return;
    blocks.push({ type: 'badges', items: badgeBuffer });
    badgeBuffer = [];
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();

    // Track fenced code blocks so we never strip comments or images inside code.
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (!inHtmlComment && fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fenceMatch[1][0];
      } else if (trimmed.startsWith(fenceMarker.repeat(3))) {
        inFence = false;
        fenceMarker = '';
      }
      flushBadges();
      mdBuffer.push(rawLine);
      continue;
    }

    if (inFence) {
      mdBuffer.push(rawLine);
      continue;
    }

    // Strip HTML comments outside code fences.
    if (inHtmlComment) {
      if (rawLine.includes('-->')) inHtmlComment = false;
      continue;
    }
    if (trimmed.startsWith('<!--')) {
      if (!trimmed.includes('-->')) inHtmlComment = true;
      continue;
    }
    const line = rawLine.replace(/<!--[\s\S]*?-->/g, '');

    // Ignore pure HTML structural wrapper lines (<p align="center">, </p>, <picture>, <source ...>, etc.)
    const strippedWrapper = line.trim();
    if (
      /^<\/?(?:p|div|center|picture|source|figure|figcaption|br|details|summary)\b[^>]*>$/i.test(
        strippedWrapper,
      )
    ) {
      continue;
    }

    const extracted = parseImageLine(line);
    if (extracted && extracted.length > 0) {
      for (const item of extracted) {
        const resolved = resolveReadmeImageUrl(item.src, { owner, repo, branch, localDir });
        if (isBadgeOrVectorUrl(resolved.src, item.alt)) {
          flushMarkdown();
          badgeBuffer.push({
            label: cleanBadgeLabel(item.alt, resolved.src),
            url: item.linkUrl || resolved.src,
          });
          continue;
        }

        if (isSupportedRasterImage(resolved.src)) {
          flushMarkdown();
          flushBadges();
          totalRasterImages += 1;
          if (maxImages <= 0 || totalRasterImages <= maxImages) {
            blocks.push({
              type: 'image',
              src: resolved.src,
              alt: item.alt || path.basename(stripQueryAndHash(resolved.src)) || 'Screenshot',
              linkUrl: item.linkUrl || resolved.src,
              isLocal: resolved.isLocal,
            });
          } else {
            hiddenImages += 1;
          }
          continue;
        }

        // Unknown non-raster image URL: keep as a subtle link pill.
        flushMarkdown();
        badgeBuffer.push({
          label: cleanBadgeLabel(item.alt, resolved.src),
          url: item.linkUrl || resolved.src,
        });
      }
      continue;
    }

    if (badgeBuffer.length > 0 && trimmed === '') {
      flushBadges();
      continue;
    }

    flushBadges();
    mdBuffer.push(line);
  }

  flushMarkdown();
  flushBadges();

  return { blocks, totalRasterImages, hiddenImages };
}

/**
 * Load a README file from an already-cloned local repository folder.
 */
export function loadLocalReadme(localDir) {
  if (!localDir || !existsSync(localDir)) return null;
  for (const name of LOCAL_README_CANDIDATES) {
    const filePath = path.join(localDir, name);
    if (existsSync(filePath)) {
      try {
        const content = readFileSync(filePath, 'utf8');
        return {
          content,
          source: 'local',
          branch: 'HEAD',
          localDir,
          filename: name,
          fetchedAt: Date.now(),
        };
      } catch {
        /* try next candidate */
      }
    }
  }
  return null;
}

/**
 * Fetch a repository README (local-first, then GitHub API raw, then
 * raw.githubusercontent.com fallback).
 */
export async function fetchReadme({
  owner,
  repo,
  localDir = '',
  signal,
  fetchImpl = globalThis.fetch,
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '',
} = {}) {
  const local = loadLocalReadme(localDir);
  if (local) return local;

  if (!owner || !repo) {
    throw new Error('Missing repository owner or name.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available in this runtime.');
  }

  const headers = {
    'User-Agent': 'github-trending-tui/opentui-prototype',
    Accept: 'application/vnd.github.raw+json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`;
  try {
    const res = await fetchImpl(apiUrl, { headers, signal });
    if (res.ok) {
      const content = await res.text();
      return {
        content,
        source: 'github-api',
        branch: 'HEAD',
        localDir: '',
        fetchedAt: Date.now(),
      };
    }
    if (res.status === 404) {
      return {
        content: '',
        source: 'missing',
        branch: 'HEAD',
        localDir: '',
        fetchedAt: Date.now(),
      };
    }
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    // Fall through to raw.githubusercontent.com
  }

  for (const filename of ['README.md', 'readme.md', 'Readme.md']) {
    const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/HEAD/${filename}`;
    const res = await fetchImpl(rawUrl, {
      headers: { 'User-Agent': 'github-trending-tui/opentui-prototype' },
      signal,
    });
    if (res.ok) {
      const content = await res.text();
      return {
        content,
        source: 'raw',
        branch: 'HEAD',
        localDir: '',
        fetchedAt: Date.now(),
      };
    }
  }

  return {
    content: '',
    source: 'missing',
    branch: 'HEAD',
    localDir: '',
    fetchedAt: Date.now(),
  };
}

/**
 * Simple bounded LRU cache with TTL for fetched READMEs.
 */
export function createReadmeCache({ maxEntries = 25, ttlMs = README_CACHE_TTL_MS } = {}) {
  const store = new Map();

  return {
    get(key, now = Date.now()) {
      const entry = store.get(key);
      if (!entry) return null;
      if (now - entry.cachedAt > ttlMs) {
        store.delete(key);
        return null;
      }
      // Refresh LRU order
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },
    set(key, value, now = Date.now()) {
      if (store.has(key)) store.delete(key);
      store.set(key, { value, cachedAt: now });
      while (store.size > maxEntries) {
        const oldest = store.keys().next().value;
        store.delete(oldest);
      }
    },
    clear() {
      store.clear();
    },
    get size() {
      return store.size;
    },
  };
}
