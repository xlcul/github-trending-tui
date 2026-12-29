import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  decodeEntities,
  cleanText,
  parseCount,
  parseTrendingHtml,
  fetchTrending,
  TrendingError,
  normalizeTopicSlug,
  nextTrendingLanguages,
  trendingLanguageUrl,
  fetchTrendingMore,
  parseTopicHtml,
  fetchTopic,
  parseRepoTopicsHtml,
  fetchRepoTopics,
  TOPIC_PAGE_SIZE,
  TRENDING_LANGUAGES,
  TRENDING_MORE_LANGUAGES,
} from '../src/trending.js';

const fixture = readFileSync(
  fileURLToPath(new URL('./fixtures/trending-daily-sample.html', import.meta.url)),
  'utf8',
);

const SYNTHETIC = `
<article class="Box-row">
  <h2 class="h3 lh-condensed">
    <a href="/acme/widget"><span class="text-normal">acme /</span> widget</a>
  </h2>
  <p class="col-9 color-fg-muted my-1 tmp-pr-4">
    Fast &amp; small &#39;widget&#39; &lt;3
  </p>
  <div class="f6 color-fg-muted mt-2">
    <span class="tmp-mr-3 d-inline-block ml-0 tmp-ml-0">
      <span class="repo-language-color" style="background-color: #3178c6"></span>
      <span itemprop="programmingLanguage">TypeScript</span>
    </span>
    <a href="/acme/widget/stargazers" class="Link">1,234</a>
    <a href="/acme/widget/forks" class="Link">56</a>
    <span class="d-inline-block float-sm-right">789 stars today</span>
  </div>
</article>
<article class="Box-row">
  <h2><a href="https://github.com/beta/tool">beta / tool</a></h2>
  <div class="f6 color-fg-muted mt-2">
    <a href="/beta/tool/stargazers">9</a>
    <a href="/beta/tool/forks">0</a>
    <span class="d-inline-block float-sm-right">2,000 stars this week</span>
  </div>
</article>
<article class="Box-row">
  <h2><a href="/gamma/notags"><b>gamma</b> / notags</a></h2>
  <p class="col-9 color-fg-muted my-1"><em>Hello</em> <a href="/x">world</a> &mdash; &#x1F680;</p>
</article>
<article class="Box-row"><p>not a repository</p></article>
`;

test('decodeEntities handles named, decimal and hex entities', () => {
  assert.equal(decodeEntities('A &amp; B &lt;3 &quot;x&quot; &#39;y&#39;'), `A & B <3 "x" 'y'`);
  assert.equal(decodeEntities('&#x1F680; &#128640; &mdash; &nbsp;'), '🚀 🚀 —  ');
  assert.equal(decodeEntities('&unknown; &amp'), '&unknown; &amp');
});

test('cleanText strips tags, decodes entities and collapses whitespace', () => {
  assert.equal(
    cleanText('  <em>Hello</em>\n  <a href="/x">world</a>&nbsp; &amp; friends  '),
    'Hello world & friends',
  );
});

test('parseCount extracts numbers from text', () => {
  assert.equal(parseCount('12,345'), 12345);
  assert.equal(parseCount('  1,490 stars today '), 1490);
  assert.equal(parseCount('0'), 0);
  assert.equal(parseCount(''), null);
  assert.equal(parseCount(undefined), null);
});

test('parseTrendingHtml parses a live-captured fixture', () => {
  const repos = parseTrendingHtml(fixture, 'daily');
  assert.equal(repos.length, 3);

  const [first, second, third] = repos;
  assert.equal(first.rank, 1);
  assert.equal(first.owner, '0x0funky');
  assert.equal(first.name, 'agent-sprite-forge');
  assert.equal(first.fullName, '0x0funky/agent-sprite-forge');
  assert.equal(first.url, 'https://github.com/0x0funky/agent-sprite-forge');
  assert.match(first.description, /Agent skills that turn a request into 2D game art/);
  assert.equal(first.language, 'Python');
  assert.equal(first.languageColor, '#3572A5');
  assert.equal(typeof first.stars, 'number');
  assert.ok(first.stars > 1000);
  assert.equal(typeof first.forks, 'number');
  assert.equal(typeof first.periodStars, 'number');
  assert.equal(first.periodWord, 'today');

  assert.equal(second.rank, 2);
  assert.match(second.fullName, /^[\w.-]+\/[\w.-]+$/);
  assert.equal(third.rank, 3);
});

test('parseTrendingHtml handles entities, missing fields and absolute links', () => {
  const repos = parseTrendingHtml(SYNTHETIC, 'daily');
  assert.equal(repos.length, 3, 'articles without a repo heading are skipped');

  const [first, second, third] = repos;
  assert.equal(first.fullName, 'acme/widget');
  assert.equal(first.description, `Fast & small 'widget' <3`);
  assert.equal(first.language, 'TypeScript');
  assert.equal(first.languageColor, '#3178c6');
  assert.equal(first.stars, 1234);
  assert.equal(first.forks, 56);
  assert.equal(first.periodStars, 789);
  assert.equal(first.periodWord, 'today');

  // Missing description, language and color are tolerated, and the "weekly"
  // wording from the page is kept even though the requested period was daily.
  assert.equal(second.fullName, 'beta/tool');
  assert.equal(second.description, '');
  assert.equal(second.language, null);
  assert.equal(second.languageColor, null);
  assert.equal(second.stars, 9);
  assert.equal(second.forks, 0);
  assert.equal(second.periodStars, 2000);
  assert.equal(second.periodWord, 'this week');

  // Missing stats stay null so the renderer can hide them.
  assert.equal(third.fullName, 'gamma/notags');
  assert.equal(third.description, 'Hello world — 🚀');
  assert.equal(third.language, null);
  assert.equal(third.stars, null);
  assert.equal(third.forks, null);
  assert.equal(third.periodStars, null);
  assert.equal(third.periodWord, 'today');
});

test('parseTrendingHtml returns an empty array for unrelated HTML', () => {
  assert.deepEqual(parseTrendingHtml('<html><body>nope</body></html>', 'weekly'), []);
  assert.deepEqual(parseTrendingHtml('', 'monthly'), []);
});

test('fetchTrending requests the right URL and parses the response', async () => {
  let seenUrl = null;
  let seenInit = null;
  const fakeFetch = async (url, init) => {
    seenUrl = url;
    seenInit = init;
    return new Response(SYNTHETIC, { status: 200 });
  };

  const result = await fetchTrending({ since: 'weekly', fetchImpl: fakeFetch });
  assert.equal(seenUrl, 'https://github.com/trending?since=weekly');
  assert.equal(seenInit.redirect, 'follow');
  assert.match(seenInit.headers['User-Agent'], /ghtrend/);
  assert.ok(seenInit.signal instanceof AbortSignal);
  assert.equal(result.items.length, 3);
  assert.equal(result.url, 'https://github.com/trending?since=weekly');
  assert.equal(typeof result.fetchedAt, 'number');
});

test('fetchTrending surfaces HTTP errors with helpful messages', async () => {
  const respond = (status) => async () => new Response('nope', { status });

  await assert.rejects(fetchTrending({ fetchImpl: respond(429) }), (err) => {
    assert.ok(err instanceof TrendingError);
    assert.match(err.message, /rate limiting.*429/i);
    return true;
  });
  await assert.rejects(fetchTrending({ fetchImpl: respond(503) }), /HTTP 503/);
});

test('fetchTrending wraps network failures', async () => {
  const fakeFetch = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(fetchTrending({ fetchImpl: fakeFetch }), (err) => {
    assert.ok(err instanceof TrendingError);
    assert.match(err.message, /Could not reach GitHub \(fetch failed\)/);
    return true;
  });
});

test('fetchTrending times out when the server does not answer', async () => {
  const fakeFetch = (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')));
    });

  await assert.rejects(
    fetchTrending({ fetchImpl: fakeFetch, timeoutMs: 25 }),
    /timed out after/i,
  );
});

test('fetchTrending rejects pages without repositories and unknown periods', async () => {
  const fakeFetch = async () => new Response('<html>nothing here</html>', { status: 200 });
  await assert.rejects(
    fetchTrending({ fetchImpl: fakeFetch }),
    /no trending repositories/i,
  );
  await assert.rejects(fetchTrending({ since: 'yearly', fetchImpl: fakeFetch }), RangeError);
});

/* -------------------------------------------------------------------------- */
/* Topic search helpers and paging                                             */
/* -------------------------------------------------------------------------- */

function topicArticle(owner, name, { stars = null, lang = null, color = '#3178c6', desc = '', topics = [] } = {}) {
  const star =
    stars == null
      ? ''
      : `<span id="repo-stars-counter-star" title="${stars}" aria-label="${stars} users starred this repository">${stars}</span>`;
  const langHtml = lang
    ? `<span class="repo-language-color" style="background-color: ${color}"></span><span itemprop="programmingLanguage">${lang}</span>`
    : '';
  const topicHtml = topics.map((tag) => `<a href="/topics/${tag}">${tag}</a>`).join('');
  return `<article class="border rounded color-shadow-small"><h3><a href="/${owner}/${name}">${owner} / ${name}</a></h3><p>${desc}</p>${star}${langHtml}${topicHtml}</article>`;
}

function topicPage(count, offset = 0, extras = {}) {
  return `<!doctype html><html><body>${Array.from({ length: count }, (_, index) =>
    topicArticle('topic-owner', `repo-${offset + index + 1}`, {
      stars: 1000 + offset + index,
      lang: 'TypeScript',
      desc: `Topic description ${offset + index + 1}`,
      topics: ['ai', 'cli'],
      ...extras,
    }),
  ).join('\n')}</body></html>`;
}

test('normalizeTopicSlug turns typed tags into GitHub topic slugs', () => {
  assert.equal(normalizeTopicSlug('AI'), 'ai');
  assert.equal(normalizeTopicSlug('#Machine Learning'), 'machine-learning');
  assert.equal(normalizeTopicSlug('  react  '), 'react');
  assert.equal(normalizeTopicSlug('node.js'), 'node.js');
  assert.equal(normalizeTopicSlug('asp.net-core'), 'asp.net-core');
  assert.equal(normalizeTopicSlug('C++'), 'c');
  assert.equal(normalizeTopicSlug('...ai...'), 'ai');
  assert.equal(normalizeTopicSlug('a   b---c'), 'a-b-c');
  assert.equal(normalizeTopicSlug(''), '');
  assert.equal(normalizeTopicSlug('   '), '');
  assert.equal(normalizeTopicSlug('🤖'), '');
  assert.equal(normalizeTopicSlug(undefined), '');
  // 50-character cap, without a dangling dash left by the cut.
  const long = `${'a'.repeat(49)}-b`;
  assert.equal(normalizeTopicSlug(long), 'a'.repeat(49));
});

test('parseTopicHtml extracts repositories, stars, language and topics', () => {
  const html = `
    <div class="topic-box">
      ${topicArticle('acme', 'widget', {
        stars: '1,234',
        lang: 'TypeScript',
        color: '#3178c6',
        desc: 'Fast &amp; small <em>widget</em>',
        topics: ['ai', 'cli', 'ai'],
      })}
      ${topicArticle('beta', 'plain')}
      <article class="no-heading"><p>skip me</p></article>
    </div>
  `;
  const repos = parseTopicHtml(html, 'ai');
  assert.equal(repos.length, 2);

  const [first, second] = repos;
  assert.deepEqual(
    {
      rank: first.rank,
      owner: first.owner,
      name: first.name,
      fullName: first.fullName,
      url: first.url,
      description: first.description,
      language: first.language,
      languageColor: first.languageColor,
      stars: first.stars,
      forks: first.forks,
      periodStars: first.periodStars,
      periodWord: first.periodWord,
      topic: first.topic,
      topics: first.topics,
    },
    {
      rank: 1,
      owner: 'acme',
      name: 'widget',
      fullName: 'acme/widget',
      url: 'https://github.com/acme/widget',
      description: 'Fast & small widget',
      language: 'TypeScript',
      languageColor: '#3178c6',
      stars: 1234,
      forks: null,
      periodStars: null,
      periodWord: 'stars',
      topic: 'ai',
      topics: ['ai', 'cli'],
    },
  );
  assert.equal(second.rank, 2);
  assert.equal(second.fullName, 'beta/plain');
  assert.equal(second.description, '');
  assert.equal(second.language, null);
  assert.equal(second.languageColor, null);
  assert.equal(second.stars, null);
  assert.deepEqual(second.topics, []);
  assert.equal(second.topic, 'ai');
  assert.deepEqual(parseTopicHtml('<html>nothing</html>', 'ai'), []);
});

test('fetchTopic requests the normalized topic URL and supports rising, active, and stars sorts', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return new Response(topicPage(TOPIC_PAGE_SIZE), { status: 200 });
  };
  const result = await fetchTopic({ tag: '#AI Agents', sort: 'stars', fetchImpl });
  assert.equal(calls[0], 'https://github.com/topics/ai-agents?o=desc&s=stars');
  assert.equal(result.slug, 'ai-agents');
  assert.equal(result.sort, 'stars');
  assert.equal(result.page, 1);
  assert.equal(result.exhausted, false, 'a full page of 20 may have more pages');
  assert.equal(result.items.length, TOPIC_PAGE_SIZE);
  assert.equal(result.items[0].fullName, 'topic-owner/repo-1');
  assert.equal(result.items[0].topic, 'ai-agents');
  assert.equal(typeof result.fetchedAt, 'number');
  assert.equal(result.url, calls[0]);

  // Active mode uses ?o=desc&s=updated.
  const activeCalls = [];
  const active = await fetchTopic({
    tag: 'ai',
    sort: 'active',
    fetchImpl: async (url) => {
      activeCalls.push(url);
      return new Response(topicPage(4), { status: 200 });
    },
  });
  assert.equal(activeCalls[0], 'https://github.com/topics/ai?o=desc&s=updated');
  assert.equal(active.sort, 'active');
  assert.equal(active.exhausted, true);

  // Rising mode queries GitHub Search API (recent created sorted by stars) and falls back to s=updated on 403.
  const risingApi = await fetchTopic({
    tag: 'ai',
    sort: 'rising',
    fetchImpl: async (url) => {
      assert.ok(String(url).startsWith('https://api.github.com/search/repositories?'));
      assert.ok(String(url).includes('topic%3Aai'));
      return new Response(
        JSON.stringify({
          items: [
            {
              owner: { login: 'newco' },
              name: 'hot-ai',
              full_name: 'newco/hot-ai',
              html_url: 'https://github.com/newco/hot-ai',
              description: 'Brand new AI tool',
              language: 'Rust',
              stargazers_count: 1800,
              forks_count: 90,
              topics: ['ai'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });
  assert.equal(risingApi.sort, 'rising');
  assert.equal(risingApi.items[0].fullName, 'newco/hot-ai');
  assert.equal(risingApi.items[0].stars, 1800);

  const fallbackCalls = [];
  const risingFallback = await fetchTopic({
    tag: 'ai',
    sort: 'rising',
    fetchImpl: async (url) => {
      fallbackCalls.push(url);
      if (String(url).includes('api.github.com')) {
        return new Response('rate limited', { status: 403 });
      }
      return new Response(topicPage(3), { status: 200 });
    },
  });
  assert.equal(fallbackCalls.length, 2);
  assert.equal(fallbackCalls[1], 'https://github.com/topics/ai?o=desc&s=updated');
  assert.equal(risingFallback.items.length, 3);
});

test('fetchTopic pages with ?page=N and treats past-the-end pages as exhausted', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('page=2')) return new Response(topicPage(3, 20), { status: 200 });
    if (url.includes('page=3')) return new Response('not found', { status: 404 });
    if (url.includes('page=4')) return new Response('<html>nothing</html>', { status: 200 });
    return new Response(topicPage(20), { status: 200 });
  };
  const page2 = await fetchTopic({ tag: 'ai', sort: 'stars', page: 2, fetchImpl });
  assert.equal(calls[0], 'https://github.com/topics/ai?o=desc&s=stars&page=2');
  assert.equal(page2.page, 2);
  assert.equal(page2.items.length, 3);
  assert.equal(page2.items[0].fullName, 'topic-owner/repo-21');
  assert.equal(page2.exhausted, true);

  const missing = await fetchTopic({ tag: 'ai', sort: 'stars', page: 3, fetchImpl });
  assert.equal(missing.page, 3);
  assert.deepEqual(missing.items, []);
  assert.equal(missing.exhausted, true, 'GitHub answers 404 beyond the last page');

  const blank = await fetchTopic({ tag: 'ai', sort: 'stars', page: 4, fetchImpl });
  assert.deepEqual(blank.items, []);
  assert.equal(blank.exhausted, true);

  // Page 1 still fails loudly when the topic does not exist or is empty.
  await assert.rejects(
    fetchTopic({ tag: 'missing', sort: 'stars', fetchImpl: async () => new Response('nope', { status: 404 }) }),
    /#missing.*not found \(HTTP 404\)/,
  );
  await assert.rejects(
    fetchTopic({ tag: 'ai', sort: 'stars', fetchImpl: async () => new Response('<html>empty</html>', { status: 200 }) }),
    /no repositories for #ai/i,
  );
  await assert.rejects(fetchTopic({ tag: '   ', sort: 'stars', fetchImpl }), RangeError);
  await assert.rejects(fetchTopic({ tag: 'ai', sort: 'stars', page: 2, fetchImpl: async () => new Response('x', { status: 503 }) }), /HTTP 503/);
});

/* -------------------------------------------------------------------------- */
/* Extended Trending retrieval                                                 */
/* -------------------------------------------------------------------------- */

function trendingArticle(owner, name, { stars = 100, forks = 10, gain = 5, word = 'today', lang = 'Python' } = {}) {
  return `<article class="Box-row">
    <h2 class="h3 lh-condensed"><a href="/${owner}/${name}">${owner} / ${name}</a></h2>
    <p class="col-9 color-fg-muted my-1">Description for ${owner}/${name}</p>
    <span class="d-inline-block float-sm-right">${gain} stars ${word}</span>
    <span class="repo-language-color" style="background-color: #3572A5"></span>
    <span itemprop="programmingLanguage">${lang}</span>
    <a href="/${owner}/${name}/stargazers">${stars}</a>
    <a href="/${owner}/${name}/forks">${forks}</a>
  </article>`;
}

function trendingPage(articles) {
  return `<html><body>${articles.join('\n')}</body></html>`;
}

test('nextTrendingLanguages and trendingLanguageUrl cover batching and encoding', () => {
  assert.equal(TRENDING_MORE_LANGUAGES, 3);
  assert.deepEqual(nextTrendingLanguages(), TRENDING_LANGUAGES.slice(0, 3));
  assert.deepEqual(nextTrendingLanguages(['Python', 'typescript']), [
    'javascript',
    'go',
    'rust',
  ]);
  assert.deepEqual(nextTrendingLanguages(['python'], 2), ['typescript', 'javascript']);
  assert.deepEqual(nextTrendingLanguages([], 0), []);
  assert.deepEqual(nextTrendingLanguages([], -3), []);
  assert.deepEqual(nextTrendingLanguages('not-an-array'), TRENDING_LANGUAGES.slice(0, 3));
  assert.deepEqual(nextTrendingLanguages(TRENDING_LANGUAGES), []);

  assert.equal(trendingLanguageUrl('daily', 'python'), 'https://github.com/trending/python?since=daily');
  assert.equal(trendingLanguageUrl('weekly', 'c++'), 'https://github.com/trending/c%2B%2B?since=weekly');
  assert.equal(trendingLanguageUrl('monthly', 'c#'), 'https://github.com/trending/c%23?since=monthly');
  assert.equal(
    trendingLanguageUrl('daily', 'jupyter-notebook'),
    'https://github.com/trending/jupyter-notebook?since=daily',
  );
});

test('fetchTrendingMore fetches language pages in parallel, dedupes, excludes and ranks', async () => {
  const week = { word: 'this week' };
  const pages = {
    python: [
      trendingArticle('acme', 'one', { gain: 200, stars: 100, ...week }),
      trendingArticle('acme', 'dup', { gain: 500, stars: 10, ...week }),
      trendingArticle('beta', 'two', { gain: 300, stars: 50, ...week }),
      trendingArticle('gone', 'existing', { gain: 999, stars: 999, ...week }),
    ],
    typescript: [
      trendingArticle('ACME', 'DUP', { gain: 500, stars: 10, ...week }),
      trendingArticle('gamma', 'three', { gain: 300, stars: 900, ...week }),
      trendingArticle('delta', 'four', { gain: 100, stars: 9999, ...week }),
    ],
  };
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const language = url.match(/\/trending\/([^?]+)\?/)[1];
    return new Response(trendingPage(pages[language]), { status: 200 });
  };

  const result = await fetchTrendingMore({
    since: 'weekly',
    languages: ['python', 'typescript', 'python', 'bogus'],
    exclude: ['GONE/EXISTING'],
    fetchImpl,
  });

  assert.deepEqual(calls.sort(), [
    'https://github.com/trending/python?since=weekly',
    'https://github.com/trending/typescript?since=weekly',
  ]);
  assert.deepEqual(result.languages, ['python', 'typescript']);
  assert.deepEqual(
    result.items.map((item) => item.fullName),
    ['acme/dup', 'gamma/three', 'beta/two', 'acme/one', 'delta/four'],
  );
  assert.deepEqual(result.items.map((item) => item.rank), [1, 2, 3, 4, 5]);
  assert.equal(result.items[0].fullName, 'acme/dup', 'first occurrence wins on case-insensitive duplicates');
  assert.equal(result.items[0].periodStars, 500);
  assert.equal(result.items[0].periodWord, 'this week');
  assert.equal(typeof result.fetchedAt, 'number');
});

test('fetchTrendingMore starts all language requests before any resolves', async () => {
  const started = [];
  const gates = [];
  const fetchImpl = (url) => {
    const language = url.match(/\/trending\/([^?]+)\?/)[1];
    started.push(language);
    return new Promise((resolve) => {
      gates.push(() =>
        resolve(
          new Response(trendingPage([trendingArticle('acme', language, { gain: 1 })]), {
            status: 200,
          }),
        ),
      );
    });
  };
  const pending = fetchTrendingMore({ since: 'daily', languages: ['go', 'rust'], fetchImpl });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started.sort(), ['go', 'rust'], 'both pages are requested together');
  for (const open of gates) open();
  const result = await pending;
  assert.equal(result.items.length, 2);
});

test('fetchTrendingMore tolerates partial failures and caps the batch size', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('/typescript?')) return new Response('nope', { status: 503 });
    return new Response(
      trendingPage([
        trendingArticle('acme', 'a', { gain: 10 }),
        trendingArticle('acme', 'b', { gain: 30 }),
        trendingArticle('acme', 'c', { gain: 20 }),
      ]),
      { status: 200 },
    );
  };
  const result = await fetchTrendingMore({
    since: 'daily',
    languages: ['python', 'typescript'],
    fetchImpl,
    limit: 2,
  });
  assert.deepEqual(result.languages, ['python'], 'only the language that answered counts as fetched');
  assert.deepEqual(result.items.map((item) => item.fullName), ['acme/b', 'acme/c']);
  assert.deepEqual(result.items.map((item) => item.rank), [1, 2]);

  // When every requested page fails, the first error is surfaced.
  await assert.rejects(
    fetchTrendingMore({
      since: 'daily',
      languages: ['python', 'typescript'],
      fetchImpl: async (url) => new Response('nope', { status: url.includes('python') ? 429 : 503 }),
    }),
    (err) => err instanceof TrendingError && /rate limiting.*429/i.test(err.message),
  );

  // No valid language names means no network request at all.
  let called = false;
  const empty = await fetchTrendingMore({
    since: 'daily',
    languages: ['bogus', 'nope'],
    fetchImpl: async () => {
      called = true;
      return new Response('', { status: 200 });
    },
  });
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.languages, []);
  assert.equal(called, false);

  await assert.rejects(
    fetchTrendingMore({ since: 'yearly', languages: ['python'], fetchImpl }),
    RangeError,
  );
});

test('parseRepoTopicsHtml and fetchRepoTopics extract GitHub About topics with HTML fallback', async () => {
  const html = `
    <div class="BorderGrid-cell">
      <a class="topic-tag topic-tag-link" href="/topics/ai-agents">ai-agents</a>
      <a class="topic-tag topic-tag-link" href="/topics/terminal">terminal</a>
      <a href="/topics/cli" class="topic-tag">cli</a>
    </div>
  `;
  assert.deepEqual(parseRepoTopicsHtml(html), ['ai-agents', 'terminal']);

  const apiTopics = await fetchRepoTopics({
    owner: 'acme',
    repo: 'horizon',
    fetchImpl: async (url) => {
      assert.equal(url, 'https://api.github.com/repos/acme/horizon/topics');
      return new Response(JSON.stringify({ names: ['ai', 'tui', 'opentui'] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  assert.deepEqual(apiTopics, ['ai', 'tui', 'opentui']);

  const fallbackTopics = await fetchRepoTopics({
    owner: 'acme',
    repo: 'horizon',
    fetchImpl: async (url) => {
      if (String(url).includes('api.github.com')) return new Response('rate limit', { status: 403 });
      return new Response(html, { status: 200 });
    },
  });
  assert.deepEqual(fallbackTopics, ['ai-agents', 'terminal']);
});
