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
export const TOPIC_URL = 'https://github.com/topics';

/** Normalise a user-typed tag/topic into a GitHub topics slug. */
export function normalizeTopicSlug(input) {
  return String(input ?? '')
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 50)
    .replace(/[-.]+$/g, '');
}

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
 * Fetch a GitHub HTML page with the shared timeout/abort/network handling.
 * Returns the raw Response (so callers can map HTTP errors) and its text.
 */
async function fetchHtmlPage(url, { fetchImpl = fetch, signal, timeoutMs = 20000 } = {}) {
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

    let html = '';
    if (response.ok) {
      try {
        html = await response.text();
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new TrendingError('The connection closed while reading GitHub\'s response.', {
          cause: err,
        });
      }
    }
    return { response, html };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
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
  const { response, html } = await fetchHtmlPage(url, { fetchImpl, signal, timeoutMs });
  if (!response.ok) {
    throw new TrendingError(httpErrorMessage(response.status));
  }

  const items = parseTrendingHtml(html, since);
  if (items.length === 0) {
    throw new TrendingError(
      'GitHub returned a page with no trending repositories. Its layout may have changed.',
    );
  }
  return { items, fetchedAt: Date.now(), url };
}

/**
 * Extra trending pages beyond the main list.
 *
 * The main GitHub Trending page has no pagination, but it accepts a language
 * filter and every language page lists more trending repositories in the same
 * HTML shape. Fetching a few language pages gives us a batch of extra entries
 * for the requested period. Popular languages come first; each batch moves on
 * to the next unused languages.
 */
export const TRENDING_LANGUAGES = [
  'python',
  'typescript',
  'javascript',
  'go',
  'rust',
  'java',
  'c++',
  'c#',
  'php',
  'ruby',
  'swift',
  'kotlin',
  'shell',
  'c',
  'html',
  'css',
  'vue',
  'dart',
  'jupyter-notebook',
  'svelte',
  'astro',
  'zig',
  'lua',
  'scala',
  'elixir',
  'haskell',
  'r',
  'julia',
  'objective-c',
  'perl',
  'clojure',
  'ocaml',
];

/** Number of language pages fetched per batch (each yields roughly 10-20 items). */
export const TRENDING_MORE_LANGUAGES = 3;
/** Upper bound on new entries appended by one lazy-load batch. */
export const TRENDING_MORE_MAX_ENTRIES = 50;
/** How many language batches the app tries before giving up on an empty result. */
export const TRENDING_MORE_MAX_BATCHES = 3;
/** Repositories per GitHub topic page. */
export const TOPIC_PAGE_SIZE = 20;

/** Next languages to fetch for a period, skipping the ones already retrieved. */
export function nextTrendingLanguages(fetched = [], count = TRENDING_MORE_LANGUAGES) {
  const used = new Set(
    (Array.isArray(fetched) ? fetched : []).map((language) => String(language).toLowerCase()),
  );
  const wanted = Math.max(0, Math.floor(Number(count) || 0));
  return TRENDING_LANGUAGES.filter((language) => !used.has(language)).slice(0, wanted);
}

export function trendingLanguageUrl(since, language) {
  return `${TRENDING_URL}/${encodeURIComponent(language)}?since=${since}`;
}

/**
 * Fetch extra trending repositories from language-filtered trending pages.
 *
 * @param {object} [options]
 * @param {'daily'|'weekly'|'monthly'} [options.since]
 * @param {string[]} [options.languages]  language pages to fetch
 * @param {string[]} [options.exclude]    full names already shown (case-insensitive)
 * @param {typeof fetch} [options.fetchImpl]
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.limit]
 * @returns {Promise<{items: object[], languages: string[], fetchedAt: number}>}
 */
export async function fetchTrendingMore({
  since = 'daily',
  languages = [],
  exclude = [],
  fetchImpl = fetch,
  signal,
  timeoutMs = 20000,
  limit = TRENDING_MORE_MAX_ENTRIES,
} = {}) {
  if (!PERIODS.includes(since)) {
    throw new RangeError(`Unknown period "${since}"`);
  }
  const wanted = [
    ...new Set(
      (Array.isArray(languages) ? languages : [])
        .map((language) => String(language).toLowerCase())
        .filter((language) => TRENDING_LANGUAGES.includes(language)),
    ),
  ];
  if (wanted.length === 0) {
    return { items: [], languages: [], fetchedAt: Date.now() };
  }

  const settled = await Promise.allSettled(
    wanted.map(async (language) => {
      const url = trendingLanguageUrl(since, language);
      const { response, html } = await fetchHtmlPage(url, { fetchImpl, signal, timeoutMs });
      if (!response.ok) throw new TrendingError(httpErrorMessage(response.status));
      return { language, items: parseTrendingHtml(html, since) };
    }),
  );

  const fetched = [];
  const rejected = [];
  const seen = new Set(
    (Array.isArray(exclude) ? exclude : []).map((name) => String(name).toLowerCase()),
  );
  const merged = [];
  for (const outcome of settled) {
    if (outcome.status === 'rejected') {
      rejected.push(outcome.reason);
      continue;
    }
    const { language, items } = outcome.value;
    fetched.push(language);
    for (const item of items) {
      const key = String(item.fullName || '').toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  if (fetched.length === 0 && rejected.length > 0) {
    throw rejected[0];
  }

  // Rank the extension by stars gained in the chosen period, then by total stars.
  const score = (value) => (Number.isFinite(value) ? value : -1);
  merged.sort((a, b) => {
    if (score(b.periodStars) !== score(a.periodStars)) {
      return score(b.periodStars) - score(a.periodStars);
    }
    if (score(b.stars) !== score(a.stars)) {
      return score(b.stars) - score(a.stars);
    }
    return String(a.fullName).localeCompare(String(b.fullName), 'en', { sensitivity: 'base' });
  });
  const capped = Math.max(0, Math.floor(Number(limit) || 0));
  const items = merged.slice(0, capped).map((item, index) => ({ ...item, rank: index + 1 }));
  return { items, languages: fetched, fetchedAt: Date.now() };
}

/**
 * Parse a GitHub topic page (https://github.com/topics/<tag>) into the same
 * repository shape as trending items. Topic cards show stars and language but
 * no forks or period gain, so those stay null.
 *
 * @param {string} html
 * @param {string} [slug]
 */
export function parseTopicHtml(html, slug = '') {
  const articleRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  const repos = [];
  let match;
  while ((match = articleRe.exec(String(html))) !== null) {
    const article = match[1];
    const heading = article.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i);
    if (!heading) continue;
    const repoLink = heading[1].match(
      /<a\b[^>]*href="(?:https?:\/\/github\.com)?\/([^"/?#]+)\/([^"/?#]+)"/i,
    );
    if (!repoLink) continue;
    const owner = decodeEntities(safeDecode(repoLink[1]));
    const name = decodeEntities(safeDecode(repoLink[2]));
    if (!owner || !name) continue;

    const descMatch = article.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
    const description = descMatch ? cleanText(descMatch[1]) : '';

    const starTag = article.match(/<span\b[^>]*\bid="repo-stars-counter-star"[^>]*>/i);
    const starTagText = starTag ? starTag[0] : '';
    const titleMatch = starTagText.match(/\btitle="([^"]*)"/i);
    const ariaMatch = starTagText.match(/\baria-label="([^"]*)"/i);
    const stars = titleMatch
      ? parseCount(decodeEntities(titleMatch[1]))
      : ariaMatch
        ? parseCount(decodeEntities(ariaMatch[1]))
        : null;

    const langMatch = article.match(/itemprop="programmingLanguage"[^>]*>([^<]+)</i);
    const topics = [];
    for (const tagMatch of article.matchAll(/href="\/topics\/([^"#?]+)"/g)) {
      const tag = decodeEntities(safeDecode(tagMatch[1]));
      if (tag && !topics.includes(tag)) topics.push(tag);
    }

    repos.push({
      rank: repos.length + 1,
      owner,
      name,
      fullName: `${owner}/${name}`,
      url: `https://github.com/${owner}/${name}`,
      description,
      language: langMatch ? cleanText(langMatch[1]) : null,
      languageColor: langMatch ? firstHexColor(article) : null,
      stars,
      forks: null,
      periodStars: null,
      periodWord: 'stars',
      topic: slug || null,
      topics,
    });
  }
  return repos;
}

export const TOPIC_SORTS = ['rising', 'active', 'stars'];
export const DEFAULT_TOPIC_SORT = 'rising';
export const TOPIC_SORT_META = {
  rising: { label: 'Rising', word: 'rising' },
  active: { label: 'Active', word: 'active' },
  stars: { label: 'All-Time', word: 'stars' },
};

function isoDaysAgo(days, now = Date.now()) {
  const date = new Date(now - days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

/**
 * Fetch rising repositories for a topic via GitHub Search API (created within
 * the last 90 days, sorted by stars). Falls back cleanly if rate-limited.
 */
async function fetchTopicRisingApi({
  slug,
  page = 1,
  fetchImpl = fetch,
  signal,
  timeoutMs = 20000,
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '',
  now = Date.now(),
} = {}) {
  const sinceDate = isoDaysAgo(90, now);
  const query = `topic:${slug} created:>=${sinceDate}`;
  const url =
    `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}` +
    `&sort=stars&order=desc&per_page=${TOPIC_PAGE_SIZE}&page=${page}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
  const onAbort = () => controller.abort(signal.reason ?? new Error('aborted'));
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'github-trending-tui/opentui',
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetchImpl(url, { signal: controller.signal, headers });
    if (!response.ok) return null;
    const data = await response.json();
    const rawItems = Array.isArray(data?.items) ? data.items : [];
    const items = rawItems
      .filter((r) => r?.owner?.login && r?.name)
      .map((r, index) => ({
        rank: (page - 1) * TOPIC_PAGE_SIZE + index + 1,
        owner: r.owner.login,
        name: r.name,
        fullName: r.full_name || `${r.owner.login}/${r.name}`,
        url: r.html_url || `https://github.com/${r.owner.login}/${r.name}`,
        description: String(r.description ?? '').trim(),
        language: r.language || null,
        languageColor: null,
        stars: Number.isFinite(Number(r.stargazers_count)) ? Number(r.stargazers_count) : null,
        forks: Number.isFinite(Number(r.forks_count)) ? Number(r.forks_count) : null,
        periodStars: null,
        periodWord: 'rising',
        topic: slug,
        topics: Array.isArray(r.topics) ? r.topics : [],
      }));

    return {
      items,
      fetchedAt: Date.now(),
      url,
      slug,
      sort: 'rising',
      page,
      exhausted: items.length < TOPIC_PAGE_SIZE,
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Fetch and parse a GitHub topic page ("search by tag").
 *
 * Supports three sort modes:
 *   - 'rising': recently created repos in the topic ranked by stars (Search API,
 *     with automatic fallback to recently updated HTML if rate-limited or empty)
 *   - 'active': https://github.com/topics/<slug>?o=desc&s=updated
 *   - 'stars':  https://github.com/topics/<slug>?o=desc&s=stars (all-time)
 *
 * @param {object} options
 * @param {string} options.tag
 * @param {number} [options.page]
 * @param {'rising'|'active'|'stars'} [options.sort]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.timeoutMs]
 * @param {string} [options.token]
 */
export async function fetchTopic({
  tag,
  page = 1,
  sort = DEFAULT_TOPIC_SORT,
  fetchImpl = fetch,
  signal,
  timeoutMs = 20000,
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '',
} = {}) {
  const slug = normalizeTopicSlug(tag);
  if (!slug) throw new RangeError(`Unknown tag "${tag}"`);

  const mode = TOPIC_SORTS.includes(sort) ? sort : DEFAULT_TOPIC_SORT;
  const pageNumber = Math.max(1, Math.floor(Number(page) || 1));

  if (mode === 'rising') {
    const apiResult = await fetchTopicRisingApi({
      slug,
      page: pageNumber,
      fetchImpl,
      signal,
      timeoutMs,
      token,
    });
    if (apiResult && (apiResult.items.length > 0 || pageNumber > 1)) {
      return apiResult;
    }
    // Fall back to recently updated HTML page when rate-limited or empty.
  }

  const baseUrl = `${TOPIC_URL}/${encodeURIComponent(slug)}`;
  const params = new URLSearchParams();
  if (mode === 'active' || mode === 'rising') {
    params.set('o', 'desc');
    params.set('s', 'updated');
  } else if (mode === 'stars') {
    params.set('o', 'desc');
    params.set('s', 'stars');
  }
  if (pageNumber > 1) params.set('page', String(pageNumber));
  const qs = params.toString();
  const url = qs ? `${baseUrl}?${qs}` : baseUrl;

  const { response, html } = await fetchHtmlPage(url, { fetchImpl, signal, timeoutMs });
  if (!response.ok) {
    if (response.status === 404) {
      if (pageNumber > 1) {
        // GitHub answers 404 when paging past the last topic page.
        return {
          items: [],
          fetchedAt: Date.now(),
          url,
          slug,
          sort: mode,
          page: pageNumber,
          exhausted: true,
        };
      }
      throw new TrendingError(`GitHub topic "#${slug}" was not found (HTTP 404).`);
    }
    throw new TrendingError(httpErrorMessage(response.status));
  }

  const items = parseTopicHtml(html, slug);
  if (items.length === 0) {
    if (pageNumber > 1) {
      return {
        items: [],
        fetchedAt: Date.now(),
        url,
        slug,
        sort: mode,
        page: pageNumber,
        exhausted: true,
      };
    }
    throw new TrendingError(
      `GitHub returned no repositories for #${slug}. The topic may be empty or its page layout changed.`,
    );
  }
  return {
    items,
    fetchedAt: Date.now(),
    url,
    slug,
    sort: mode,
    page: pageNumber,
    exhausted: items.length < TOPIC_PAGE_SIZE,
  };
}

/**
 * Extract repository topics/tags from a GitHub repository HTML page's About
 * section (<a class="topic-tag ..." href="/topics/<slug>">).
 */
export function parseRepoTopicsHtml(html) {
  const topics = [];
  const seen = new Set();
  const source = String(html ?? '');

  // Match topic-tag anchors in the repository About sidebar first.
  const tagLinkRe =
    /<a\b[^>]*class="[^"]*\btopic-tag\b[^"]*"[^>]*href="(?:https?:\/\/github\.com)?\/topics\/([^"#?]+)"[^>]*>/gi;
  for (const match of source.matchAll(tagLinkRe)) {
    const slug = normalizeTopicSlug(decodeEntities(safeDecode(match[1])));
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      topics.push(slug);
    }
  }
  if (topics.length > 0) return topics;

  // Fallback: href before class attribute order.
  const altRe =
    /<a\b[^>]*href="(?:https?:\/\/github\.com)?\/topics\/([^"#?]+)"[^>]*class="[^"]*\btopic-tag\b[^"]*"[^>]*>/gi;
  for (const match of source.matchAll(altRe)) {
    const slug = normalizeTopicSlug(decodeEntities(safeDecode(match[1])));
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      topics.push(slug);
    }
  }
  return topics;
}

/**
 * Fetch the topics/tags listed in a GitHub repository's About section.
 * Uses the GitHub REST API (/repos/:owner/:repo/topics) with fallback to
 * scraping the repository HTML page if rate-limited.
 */
export async function fetchRepoTopics({
  owner,
  repo,
  fetchImpl = fetch,
  signal,
  timeoutMs = 15000,
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '',
} = {}) {
  if (!owner || !repo) return [];

  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/topics`;
  try {
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'github-trending-tui/opentui',
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetchImpl(apiUrl, { headers, signal });
    if (res.ok) {
      const data = await res.json();
      const names = Array.isArray(data?.names) ? data.names : [];
      const cleaned = [];
      const seen = new Set();
      for (const raw of names) {
        const slug = normalizeTopicSlug(raw);
        if (slug && !seen.has(slug)) {
          seen.add(slug);
          cleaned.push(slug);
        }
      }
      return cleaned;
    }
    if (res.status === 404) return [];
  } catch (err) {
    if (signal?.aborted) throw err;
    // Fall through to HTML scrape
  }

  try {
    const pageUrl = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const { response, html } = await fetchHtmlPage(pageUrl, { fetchImpl, signal, timeoutMs });
    if (!response.ok) return [];
    return parseRepoTopicsHtml(html);
  } catch (err) {
    if (signal?.aborted) throw err;
    return [];
  }
}
