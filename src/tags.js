/**
 * Tag helpers for the downloaded-repository catalogue.
 * Tags are free-form labels stored on each catalogue entry. Language names are
 * used as automatic tags when a repository is downloaded.
 */

export const MAX_TAGS = 16;
export const MAX_TAG_LENGTH = 24;

/** Turn one piece of text into a clean tag ("Machine Learning" -> "machine-learning"). */
export function normalizeTag(raw) {
  if (raw == null) return '';
  let text = String(raw).normalize('NFC').trim().toLowerCase();
  text = text.replace(/^#+/, '');
  text = text.replace(/\s+/g, '-');
  text = text.replace(/[^\p{L}\p{N}._+#-]+/gu, '-');
  text = text.replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  if ([...text].length > MAX_TAG_LENGTH) {
    text = [...text].slice(0, MAX_TAG_LENGTH).join('').replace(/[-.]+$/g, '');
  }
  return text;
}

/** De-duplicate and clean a list of tags while keeping their order. */
export function normalizeTags(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const tag = normalizeTag(raw);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** Parse the comma-separated text typed in the tag editor. */
export function parseTags(input) {
  if (Array.isArray(input)) return normalizeTags(input);
  return normalizeTags(String(input ?? '').split(/[,\n]/));
}

/** Default tags attached when a repository is downloaded (language + GitHub About topics). */
export function defaultTags(repo) {
  const topics = Array.isArray(repo?.topics) ? repo.topics : [];
  return normalizeTags([repo?.language, ...topics, 'trending']);
}
