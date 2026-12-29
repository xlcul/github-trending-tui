/**
 * Local repository library ("catalogue").
 *
 * Downloaded packages are cloned into <libraryDir>/<owner>/<name> (by default
 * ~/Projects/github) and described by a small JSON manifest stored alongside
 * them: <libraryDir>/.ghtrend-catalogue.json. The manifest keeps metadata that
 * a bare clone does not have: description, language, stars, tags and dates.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { defaultTags, normalizeTags } from './tags.js';

export const MANIFEST_FILE = '.ghtrend-catalogue.json';
export const MANIFEST_VERSION = 1;

/** Directory where packages are downloaded. Defaults to ~/Projects/github. */
export function resolveLibraryDir({ env = process.env, home = os.homedir() } = {}) {
  const override = env?.GHTREND_LIBRARY_DIR;
  if (typeof override === 'string' && override.trim()) {
    return path.resolve(override.trim());
  }
  return path.join(home, 'Projects', 'github');
}

function isSafeSegment(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value !== '.' &&
    value !== '..' &&
    /^[A-Za-z0-9_.-]+$/.test(value)
  );
}

function identityOf(entry) {
  let owner = entry?.owner;
  let name = entry?.name;
  if ((!owner || !name) && typeof entry?.fullName === 'string') {
    const parts = entry.fullName.split('/');
    if (parts.length === 2) [owner, name] = parts;
  }
  if (!isSafeSegment(owner) || !isSafeSegment(name)) return null;
  return { owner, name, fullName: `${owner}/${name}` };
}

/** Absolute folder for a package inside the library. */
export function repoDir(libraryDir, owner, name) {
  return path.join(libraryDir, owner, name);
}

/**
 * Parse a typed repository reference. Accepts "owner/repo", optionally
 * prefixed with github.com, or a full GitHub URL (with or without ".git" and
 * a trailing slash). Anything else is rejected.
 *
 * @param {string} input
 * @returns {{ok: true, repo: {owner: string, name: string, fullName: string, url: string}} | {ok: false, error: string}}
 */
export function parseRepoInput(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return { ok: false, error: 'Enter owner/repo or a GitHub URL.' };
  if (raw.length > 300) return { ok: false, error: 'That repository reference is too long.' };

  const urlLike = /^(?:https?:\/\/)?(?:www\.)?github\.com\//i.test(raw);
  let owner = '';
  let name = '';
  if (urlLike) {
    let url;
    try {
      url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      return { ok: false, error: 'That does not look like a GitHub repository URL.' };
    }
    const host = url.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      return { ok: false, error: 'Only github.com repositories can be added.' };
    }
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length !== 2) {
      return { ok: false, error: 'Use a repository URL like https://github.com/owner/repo.' };
    }
    [owner, name] = parts;
  } else {
    const trimmed = raw.replace(/\/+$/, '');
    const parts = trimmed.split('/');
    if (parts.length !== 2) {
      return { ok: false, error: 'Use owner/repo (for example microsoft/vscode).' };
    }
    [owner, name] = parts;
  }

  owner = owner.trim();
  name = name.trim();
  if (name.toLowerCase().endsWith('.git')) name = name.slice(0, -4);
  if (!isSafeSegment(owner) || !isSafeSegment(name)) {
    return {
      ok: false,
      error: 'Owner and repository names may only contain letters, digits, ".", "_" and "-".',
    };
  }
  return {
    ok: true,
    repo: {
      owner,
      name,
      fullName: `${owner}/${name}`,
      url: `https://github.com/${owner}/${name}`,
    },
  };
}

function isInside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function timestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function sanitizeEntry(raw) {
  const identity = identityOf(raw);
  if (!identity) return null;
  const { owner, name, fullName } = identity;
  const url =
    typeof raw.url === 'string' && /^https:\/\/github\.com\//.test(raw.url)
      ? raw.url
      : `https://github.com/${fullName}`;
  const stars = Number.isFinite(Number(raw.stars)) && raw.stars !== null && raw.stars !== ''
    ? Math.trunc(Number(raw.stars))
    : null;
  return {
    id: fullName,
    owner,
    name,
    fullName,
    url,
    description: typeof raw.description === 'string' ? raw.description : '',
    language: typeof raw.language === 'string' && raw.language ? raw.language : null,
    stars,
    tags: normalizeTags(raw.tags),
    path: `${owner}/${name}`,
    downloadedAt: timestamp(raw.downloadedAt),
    updatedAt: timestamp(raw.updatedAt),
    starred: Boolean(raw.starred),
    starredAt: timestamp(raw.starredAt),
  };
}

function emptyManifest() {
  return { version: MANIFEST_VERSION, repos: [] };
}

function manifestPath(libraryDir) {
  return path.join(libraryDir, MANIFEST_FILE);
}

/** Read the manifest. A missing or unreadable file yields an empty catalogue. */
export function readManifest(libraryDir, { fsImpl = fs } = {}) {
  let text;
  try {
    text = fsImpl.readFileSync(manifestPath(libraryDir), 'utf8');
  } catch {
    return emptyManifest();
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return emptyManifest();
  }
  const repos = [];
  const seen = new Map();
  for (const raw of Array.isArray(parsed?.repos) ? parsed.repos : []) {
    const entry = sanitizeEntry(raw);
    if (!entry) continue;
    if (seen.has(entry.id)) {
      repos[seen.get(entry.id)] = entry;
    } else {
      seen.set(entry.id, repos.length);
      repos.push(entry);
    }
  }
  return { version: MANIFEST_VERSION, repos };
}

/** Persist the manifest atomically (write to a temp file, then rename). */
export function writeManifest(libraryDir, manifest, { fsImpl = fs } = {}) {
  const repos = [];
  for (const raw of manifest?.repos ?? []) {
    const entry = sanitizeEntry(raw);
    if (entry) repos.push(entry);
  }
  const text = `${JSON.stringify({ version: MANIFEST_VERSION, repos }, null, 2)}\n`;
  fsImpl.mkdirSync(libraryDir, { recursive: true });
  const file = manifestPath(libraryDir);
  const tmp = `${file}.${process.pid}.tmp`;
  fsImpl.writeFileSync(tmp, text, 'utf8');
  try {
    fsImpl.renameSync(tmp, file);
  } catch {
    fsImpl.writeFileSync(file, text, 'utf8');
    try {
      fsImpl.rmSync?.(tmp, { force: true });
    } catch {
      /* ignore */
    }
  }
  return { version: MANIFEST_VERSION, repos };
}

/** Catalogue entries annotated with whether their folder currently exists. */
export function listCatalogue(libraryDir, { fsImpl = fs } = {}) {
  const manifest = readManifest(libraryDir, { fsImpl });
  return manifest.repos.map((entry) => ({
    ...entry,
    available: Boolean(fsImpl.existsSync?.(repoDir(libraryDir, entry.owner, entry.name))),
  }));
}

/** Build a catalogue entry for a trending repository. */
export function makeCatalogueEntry(repo, { tags, now = Date.now() } = {}) {
  const entry = sanitizeEntry({
    ...repo,
    tags: tags ?? defaultTags(repo),
    downloadedAt: now,
    updatedAt: null,
  });
  if (!entry) throw new Error(`Invalid repository: ${repo?.fullName ?? '(unknown)'}`);
  return entry;
}

/** Build a starred-only catalogue entry (bookmarked without cloning). */
export function makeStarredEntry(repo, { tags, now = Date.now() } = {}) {
  const entry = sanitizeEntry({
    ...repo,
    tags: tags ?? defaultTags(repo),
    downloadedAt: null,
    updatedAt: null,
    starred: true,
    starredAt: now,
  });
  if (!entry) throw new Error(`Invalid repository: ${repo?.fullName ?? '(unknown)'}`);
  return entry;
}

/** Add or replace an entry, keeping the original download date, star state and custom tags. */
export function addCatalogueEntry(libraryDir, entry, { fsImpl = fs } = {}) {
  const manifest = readManifest(libraryDir, { fsImpl });
  const clean = sanitizeEntry(entry);
  if (!clean) throw new Error(`Invalid repository: ${entry?.fullName ?? '(unknown)'}`);
  const index = manifest.repos.findIndex((item) => item.id === clean.id);
  let repos;
  if (index >= 0) {
    const existing = manifest.repos[index];
    const merged = {
      ...clean,
      tags: normalizeTags([...existing.tags, ...clean.tags]),
      downloadedAt: existing.downloadedAt ?? clean.downloadedAt,
      starred: Boolean(existing.starred || clean.starred),
      starredAt: existing.starredAt ?? clean.starredAt,
    };
    repos = manifest.repos.with(index, merged);
  } else {
    repos = [...manifest.repos, clean];
  }
  writeManifest(libraryDir, { version: MANIFEST_VERSION, repos }, { fsImpl });
  return listCatalogue(libraryDir, { fsImpl });
}

/**
 * Toggle star/bookmark status for a repository without cloning it.
 * - Not in catalogue -> adds a starred-only entry.
 * - In catalogue (downloaded, not starred) -> marks starred: true.
 * - In catalogue (starred + downloaded) -> sets starred: false, keeping local clone.
 * - In catalogue (starred-only) -> removes entry from manifest.
 */
export function toggleStarredRepo(libraryDir, repo, { now = Date.now(), fsImpl = fs } = {}) {
  const identity = identityOf(repo);
  if (!identity) throw new Error(`Invalid repository: ${repo?.fullName ?? '(unknown)'}`);
  const manifest = readManifest(libraryDir, { fsImpl });
  const index = manifest.repos.findIndex((item) => item.id === identity.fullName);

  if (index >= 0) {
    const existing = manifest.repos[index];
    if (existing.starred) {
      if (existing.downloadedAt != null) {
        const updated = { ...existing, starred: false, starredAt: null };
        const repos = manifest.repos.with(index, updated);
        writeManifest(libraryDir, { version: MANIFEST_VERSION, repos }, { fsImpl });
        return { starred: false, keptClone: true, entries: listCatalogue(libraryDir, { fsImpl }) };
      }
      const repos = manifest.repos.filter((item) => item.id !== identity.fullName);
      writeManifest(libraryDir, { version: MANIFEST_VERSION, repos }, { fsImpl });
      return { starred: false, keptClone: false, entries: listCatalogue(libraryDir, { fsImpl }) };
    }

    const updated = sanitizeEntry({
      ...existing,
      starred: true,
      starredAt: now,
      tags: normalizeTags([...existing.tags, ...(Array.isArray(repo?.topics) ? repo.topics : [])]),
    });
    const repos = manifest.repos.with(index, updated);
    writeManifest(libraryDir, { version: MANIFEST_VERSION, repos }, { fsImpl });
    return { starred: true, keptClone: true, entries: listCatalogue(libraryDir, { fsImpl }) };
  }

  const entry = makeStarredEntry(repo, { now });
  const repos = [...manifest.repos, entry];
  writeManifest(libraryDir, { version: MANIFEST_VERSION, repos }, { fsImpl });
  return { starred: true, keptClone: false, entry, entries: listCatalogue(libraryDir, { fsImpl }) };
}

/** Patch an existing entry (for example its tags or updatedAt timestamp). */
export function updateCatalogueEntry(libraryDir, id, patch, { fsImpl = fs } = {}) {
  const manifest = readManifest(libraryDir, { fsImpl });
  const index = manifest.repos.findIndex((item) => item.id === id);
  if (index < 0) return listCatalogue(libraryDir, { fsImpl });
  const merged = sanitizeEntry({ ...manifest.repos[index], ...patch, id });
  if (!merged) return listCatalogue(libraryDir, { fsImpl });
  const repos = manifest.repos.with(index, merged);
  writeManifest(libraryDir, { version: MANIFEST_VERSION, repos }, { fsImpl });
  return listCatalogue(libraryDir, { fsImpl });
}

/** Record a successful `git pull` for a catalogue entry. */
export function touchCatalogueEntry(libraryDir, id, { updatedAt = Date.now() } = {}, options = {}) {
  return updateCatalogueEntry(libraryDir, id, { updatedAt }, options);
}

/** Remove an entry from the manifest without touching files. */
export function removeCatalogueEntry(libraryDir, id, { fsImpl = fs } = {}) {
  const manifest = readManifest(libraryDir, { fsImpl });
  const repos = manifest.repos.filter((item) => item.id !== id);
  writeManifest(libraryDir, { version: MANIFEST_VERSION, repos }, { fsImpl });
  return listCatalogue(libraryDir, { fsImpl });
}

/**
 * Delete a package folder from disk and drop it from the catalogue. Only
 * folders inside the library (as laid out by repoDir) can be removed.
 */
export function removePackage(libraryDir, entry, { fsImpl = fs } = {}) {
  const identity = identityOf(entry);
  if (!identity) throw new Error('Cannot remove: invalid package identity.');
  const target = repoDir(libraryDir, identity.owner, identity.name);
  if (!isInside(libraryDir, target)) {
    throw new Error(`Refusing to delete a folder outside the library: ${target}`);
  }
  fsImpl.rmSync(target, { recursive: true, force: true });
  // Clean up the owner folder when it is now empty (ignore failures).
  try {
    const ownerDir = path.dirname(target);
    if (fsImpl.readdirSync(ownerDir).length === 0) fsImpl.rmdirSync(ownerDir);
  } catch {
    /* ignore */
  }
  return removeCatalogueEntry(libraryDir, identity.fullName, { fsImpl });
}
