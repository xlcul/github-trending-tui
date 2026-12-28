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
