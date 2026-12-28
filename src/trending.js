/**
 * Fetches and parses https://github.com/trending.
 *
 * GitHub has no official trending API, so this module scrapes the server-rendered
 * HTML page and turns each <article class="Box-row"> into a plain repository object.
 */

export const PERIODS = ['daily', 'weekly', 'monthly'];

export const PERIOD_META = {
  daily: { label: 'Daily', word: 'today' },
  weekly: { label: 'Weekly', word: 'this week' },
  monthly: { label: 'Monthly', word: 'this month' },
};

export const TRENDING_URL = 'https://github.com/trending';

export class TrendingError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'TrendingError';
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
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  divide: '÷',
  deg: '°',
  laquo: '«',
  raquo: '»',
};

function fromCodePoint(code) {
  try {
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : '';
  } catch {
    return '';
  }
}

/** Decode the HTML entities that show up in trending descriptions. */
export function decodeEntities(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z][a-z0-9]+);/gi, (match, name) => {
      const value = NAMED_ENTITIES[name.toLowerCase()];
      return value === undefined ? match : value;
    });
}

/** Strip tags, decode entities and collapse whitespace into a single line. */
export function cleanText(html) {
  return decodeEntities(String(html).replace(/<[^>]*>/g, ' '))
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parse "12,345" (or any text containing a number) into an integer. */
export function parseCount(text) {
  const match = String(text ?? '').replace(/\s+/g, '').match(/[\d,]+/);
  if (!match) return null;
  const value = Number(match[0].replace(/,/g, ''));
  return Number.isFinite(value) ? value : null;
}

function anchorText(article, suffix) {
  const re = new RegExp(
    `<a\\b[^>]*href="[^"]*/${suffix}"[^>]*>([\\s\\S]*?)<\\/a>`,
    'i',
  );
  const match = article.match(re);
  return match ? cleanText(match[1]) : '';
}

function firstHexColor(article) {
  const match = article.match(
    /class="[^"]*repo-language-color[^"]*"[^>]*style="[^"]*background-color:\s*([^";]+)/i,
  );
  const color = match?.[1]?.trim();
  return color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : null;
}

/**
 * Parse the trending HTML into repository objects.
 *
 * @param {string} html
 * @param {'daily'|'weekly'|'monthly'} since
 */
export function parseTrendingHtml(html, since = 'daily') {
  const meta = PERIOD_META[since] ?? PERIOD_META.daily;
  const articleRe =
    /<article\b[^>]*class="[^"]*\bBox-row\b[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;

  const repos = [];
  let match;
  while ((match = articleRe.exec(String(html))) !== null) {
    const article = match[1];
    const heading = article.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
    if (!heading) continue;

    const repoLink = heading[1].match(
      /<a\b[^>]*href="(?:https?:\/\/github\.com)?\/([^"/?#]+)\/([^"/?#]+)"/i,
    );
    if (!repoLink) continue;

    const owner = decodeEntities(safeDecode(repoLink[1]));
    const name = decodeEntities(safeDecode(repoLink[2]));
    const fullName = `${owner}/${name}`;

    const descMatch =
      article.match(
        /<p\b[^>]*class="[^"]*(?:color-fg-muted|col-9)[^"]*"[^>]*>([\s\S]*?)<\/p>/i,
      ) ?? article.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
    const description = descMatch ? cleanText(descMatch[1]) : '';

    const stars = parseCount(anchorText(article, 'stargazers'));
    const forks = parseCount(anchorText(article, 'forks'));

    const gainSpan = article.match(
      /<span\b[^>]*class="[^"]*float-sm-right[^"]*"[^>]*>([\s\S]*?)<\/span>/i,
    );
    const gainText = gainSpan ? cleanText(gainSpan[1]) : '';
    const gainMatch = gainText.match(
      /^([\d,]+)\s+stars?\s+(today|this week|this month)$/i,
    );

    const langMatch = article.match(
      /itemprop="programmingLanguage"[^>]*>([^<]+)</i,
    );

    repos.push({
      rank: repos.length + 1,
      owner,
      name,
      fullName,
      url: `https://github.com/${owner}/${name}`,
      description,
      language: langMatch ? cleanText(langMatch[1]) : null,
      languageColor: langMatch ? firstHexColor(article) : null,
      stars,
      forks,
      periodStars: gainMatch ? parseCount(gainMatch[1]) : null,
      periodWord: gainMatch ? gainMatch[2].toLowerCase() : meta.word,
    });
  }

  return repos;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function httpErrorMessage(status) {
  if (status === 429) {
    return 'GitHub is rate limiting requests (HTTP 429). Try again in a few minutes.';
  }
  if (status === 403) {
    return 'GitHub refused the request (HTTP 403). Wait a moment and press r to retry.';
  }
  if (status === 404) {
    return 'GitHub Trending could not be found (HTTP 404).';
  }
  return `GitHub responded with HTTP ${status}.`;
}

/**
 * Fetch and parse the trending page.
 *
 * @param {object} [options]
 * @param {'daily'|'weekly'|'monthly'} [options.since]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.timeoutMs]
 */
export async function fetchTrending({
  since = 'daily',
  fetchImpl = fetch,
  signal,
  timeoutMs = 20000,
} = {}) {
  if (!PERIODS.includes(since)) {
    throw new RangeError(`Unknown period "${since}"`);
  }

  const url = `${TRENDING_URL}?since=${since}`;
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`timeout after ${timeoutMs}ms`));
  }, timeoutMs);

  const onAbort = () => controller.abort(signal.reason ?? new Error('aborted'));
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    let response;
    try {
      response = await fetchImpl(url, {
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ghtrend/1.0 (+https://github.com/trending)',
        },
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      if (timedOut) {
        throw new TrendingError(
          `The request timed out after ${Math.round(timeoutMs / 1000)}s. Check your connection and press r to retry.`,
          { cause: err },
        );
      }
      const detail = err?.cause?.message || err?.message || String(err);
      throw new TrendingError(
        `Could not reach GitHub (${detail}). Check your connection and press r to retry.`,
        { cause: err },
      );
    }

    if (!response.ok) {
      throw new TrendingError(httpErrorMessage(response.status));
    }

    let html;
    try {
      html = await response.text();
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new TrendingError('The connection closed while reading GitHub\'s response.', {
        cause: err,
      });
    }

    const items = parseTrendingHtml(html, since);
    if (items.length === 0) {
      throw new TrendingError(
        'GitHub returned a page with no trending repositories. Its layout may have changed.',
      );
    }

    return { items, fetchedAt: Date.now(), url };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
