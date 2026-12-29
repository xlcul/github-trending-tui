import React, { useEffect, useRef } from 'react';
import path from 'node:path';
import type { ScrollBoxRenderable } from '@opentui/core';
import { isJobRunning } from '../downloads.js';
import { isStarredOnly } from '../state.js';
import { THEME, SPINNER_FRAMES, formatCompactCount } from './theme.ts';

export interface RepoListProps {
  view: string;
  focused: boolean;
  hasSplitRight: boolean;
  clonedIds?: Set<string>;
  starredIds?: Set<string>;
  // Trending / Topic
  trendingItems: any[];
  trendingSelected: number;
  trendingLoading: boolean;
  trendingLoadingMore: boolean;
  trendingError: string | null;
  trendingExhausted: boolean;
  topic: { active?: boolean; slug?: string; sort?: string } | null;
  // Catalogue
  catalogueTab?: 'downloaded' | 'starred';
  catalogueTotal: number;
  catalogueItems: any[];
  catalogueSelected: number;
  catalogueQuery: string;
  libraryDir: string;
  // Downloads
  jobs: any[];
  downloadsSelected: number;
  spinnerFrame: number;
  // Callbacks
  onFocus: () => void;
  onSelectIndex: (index: number) => void;
  onActivateIndex: (index: number) => void;
  onLoadMore: () => void;
  onCancelJob: (jobId: string) => void;
}

export function RepoList({
  view,
  focused,
  hasSplitRight,
  clonedIds,
  starredIds,
  trendingItems,
  trendingSelected,
  trendingLoading,
  trendingLoadingMore,
  trendingError,
  trendingExhausted,
  topic,
  catalogueTab = 'downloaded',
  catalogueTotal,
  catalogueItems,
  catalogueSelected,
  catalogueQuery,
  libraryDir,
  jobs,
  downloadsSelected,
  spinnerFrame,
  onFocus,
  onSelectIndex,
  onActivateIndex,
  onLoadMore,
  onCancelJob,
}: RepoListProps) {
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  const lastClickRef = useRef<{ index: number; at: number }>({ index: -1, at: 0 });
  const spinner = SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length];

  const activeIndex =
    view === 'trending'
      ? trendingSelected
      : view === 'catalogue'
        ? catalogueSelected
        : downloadsSelected;

  const listLength =
    view === 'trending'
      ? trendingItems.length
      : view === 'catalogue'
        ? catalogueItems.length
        : jobs.length;

  // Defer scrollChildIntoView by one tick so newly appended items are laid out first.
  useEffect(() => {
    const sb = scrollRef.current;
    if (!sb || activeIndex < 0) return;
    const childId = `list-item-${view}-${activeIndex}`;
    const scrollNow = () => {
      try {
        (sb as any).scrollChildIntoView?.(childId);
      } catch {
        /* ignore */
      }
    };
    scrollNow();
    const timer = setTimeout(scrollNow, 24);
    return () => clearTimeout(timer);
  }, [activeIndex, listLength, view]);

  const handleRowClick = (index: number) => {
    onFocus();
    const now = Date.now();
    if (lastClickRef.current.index === index && now - lastClickRef.current.at < 420) {
      lastClickRef.current = { index: -1, at: 0 };
      onActivateIndex(index);
      return;
    }
    lastClickRef.current = { index, at: now };
    onSelectIndex(index);
  };

  const sectionLabel =
    view === 'catalogue'
      ? catalogueTab === 'starred'
        ? `★ STARRED · ${catalogueItems.length}`
        : `DOWNLOADED · ${catalogueItems.length}`
      : view === 'downloads'
        ? `DOWNLOAD QUEUE · ${jobs.length}`
        : topic?.active
          ? `TOPIC #${String(topic.slug ?? '').toUpperCase()} · ${trendingItems.length}`
          : `REPOSITORIES · ${trendingItems.length}`;

  const renderBody = () => {
    if (view === 'trending') {
      if (trendingItems.length === 0) {
        if (trendingError && !trendingLoading) {
          return (
            <box flexDirection="column" padding={2} gap={1}>
              <text fg={THEME.red}>
                <strong>▲ Could not load repositories</strong>
              </text>
              <text fg={THEME.textSoft}>{trendingError}</text>
              <text fg={THEME.muted}>Press r to retry, or switch period with 1–3 / t.</text>
            </box>
          );
        }
        if (trendingLoading) {
          return (
            <box flexDirection="column" padding={2} gap={1}>
              <text fg={THEME.blue}>
                <strong>
                  {spinner} Fetching {topic?.active ? `#${topic.slug}` : 'GitHub Trending'}…
                </strong>
              </text>
              <text fg={THEME.muted}>Just a moment.</text>
            </box>
          );
        }
        return (
          <box flexDirection="column" padding={2} gap={1}>
            <text fg={THEME.text}>
              <strong>Nothing trending right now.</strong>
            </text>
            <text fg={THEME.muted}>Try another time period (t) or refresh (r).</text>
          </box>
        );
      }

      return (
        <box flexDirection="column" width="100%" gap={1} paddingY={1} paddingX={1}>
          {trendingItems.map((repo, index) => {
            const selected = index === trendingSelected;
            const owner = repo.owner || String(repo.fullName ?? '').split('/')[0] || '';
            const name = repo.name || String(repo.fullName ?? '').split('/')[1] || repo.fullName;
            const key = String(repo.fullName ?? '').toLowerCase();
            const isCloned = clonedIds?.has(key) ?? false;
            const isStarred = starredIds?.has(key) ?? false;

            return (
              <box
                key={repo.fullName || index}
                id={`list-item-trending-${index}`}
                flexDirection="column"
                paddingX={1}
                paddingY={0}
                backgroundColor={selected ? THEME.selectedBg : undefined}
                border={selected ? ['left'] : undefined}
                borderColor={selected ? (focused ? THEME.green : THEME.blue) : undefined}
                onMouseDown={() => handleRowClick(index)}
              >
                {/* Row 1: Rank + owner/repo + compact stats */}
                <box flexDirection="row" justifyContent="space-between" width="100%" gap={1}>
                  <text fg={THEME.text}>
                    <span fg={selected ? THEME.green : THEME.subtle}>
                      {String(index + 1).padStart(2, ' ')}{' '}
                    </span>
                    <span fg={selected ? THEME.muted : THEME.subtle}>{owner}/</span>
                    <strong fg={selected ? THEME.text : THEME.textSoft}>{name}</strong>
                  </text>
                  <box flexDirection="row" gap={1} flexShrink={0}>
                    {isStarred && <text fg={THEME.yellow}>★</text>}
                    {isCloned && <text fg={THEME.green}>✓</text>}
                    {repo.stars != null && (
                      <text fg={THEME.yellow}>★ {formatCompactCount(repo.stars)}</text>
                    )}
                    {repo.periodStars != null && (
                      <text fg={THEME.green}>+{formatCompactCount(repo.periodStars)}</text>
                    )}
                  </box>
                </box>

                {/* Row 2: Description */}
                <box paddingLeft={3}>
                  <text fg={repo.description ? (selected ? THEME.textSoft : THEME.muted) : THEME.subtle}>
                    {repo.description?.trim() || 'No description provided'}
                  </text>
                </box>

                {/* Row 3: Compact metadata */}
                <box flexDirection="row" justifyContent="space-between" paddingLeft={3} gap={1}>
                  <box flexDirection="row" gap={2}>
                    {repo.language ? (
                      <text fg={THEME.muted}>
                        <span fg={repo.languageColor || THEME.green}>●</span> {repo.language}
                      </text>
                    ) : (
                      <text fg={THEME.subtle}>● —</text>
                    )}
                    {repo.forks != null && (
                      <text fg={THEME.subtle}>⑂ {formatCompactCount(repo.forks)}</text>
                    )}
                    {isStarred && <text fg={THEME.yellow}>starred</text>}
                    {isCloned && <text fg={THEME.green}>cloned</text>}
                  </box>
                  {selected && (
                    <text fg={THEME.blue}>
                      <a href={repo.url}>open ↗</a>
                    </text>
                  )}
                </box>
              </box>
            );
          })}

          {!trendingExhausted && (
            <box
              paddingX={2}
              paddingY={1}
              alignItems="center"
              backgroundColor={THEME.surface}
              onMouseDown={onLoadMore}
            >
              <text fg={THEME.blue}>
                {trendingLoadingMore
                  ? `${spinner} Loading more repositories…`
                  : '+ Load more repositories'}
              </text>
            </box>
          )}
        </box>
      );
    }

    if (view === 'catalogue') {
      if (catalogueTotal === 0) {
        return (
          <box flexDirection="column" padding={2} gap={1}>
            <text fg={THEME.text}>
              <strong>
                {catalogueTab === 'starred'
                  ? 'No starred repositories yet'
                  : 'No downloaded repositories yet'}
              </strong>
            </text>
            <text fg={THEME.muted}>
              {catalogueTab === 'starred'
                ? 'Press s on any Trending repository to bookmark it without cloning (great for awesome lists).'
                : 'Press d on a Trending repo to clone it, or a to add owner/repo.'}
            </text>
            {catalogueTab !== 'starred' && <text fg={THEME.blue}>{libraryDir}</text>}
          </box>
        );
      }

      if (catalogueItems.length === 0) {
        return (
          <box flexDirection="column" padding={2} gap={1}>
            <text fg={THEME.text}>
              <strong>
                {catalogueQuery
                  ? `No packages match "${catalogueQuery}"`
                  : catalogueTab === 'starred'
                    ? 'No starred repositories yet'
                    : 'No downloaded repositories yet'}
              </strong>
            </text>
            <text fg={THEME.muted}>
              {catalogueQuery
                ? 'Press Esc to clear the filter, or / to edit it.'
                : catalogueTab === 'starred'
                  ? 'Press s on any repo in Trending to star it, or press 1 for Downloaded.'
                  : 'Press d on a repo to clone it, or press 2 for ★ Starred.'}
            </text>
          </box>
        );
      }

      return (
        <box flexDirection="column" width="100%" gap={1} paddingY={1} paddingX={1}>
          {catalogueItems.map((entry, index) => {
            const selected = index === catalogueSelected;
            const starredOnly = isStarredOnly(entry);
            const folder = path.join(libraryDir, entry.owner, entry.name);
            const hasTags = Array.isArray(entry.tags) && entry.tags.length > 0;

            return (
              <box
                key={entry.id || index}
                id={`list-item-catalogue-${index}`}
                flexDirection="column"
                paddingX={1}
                backgroundColor={selected ? THEME.selectedBg : undefined}
                border={selected ? ['left'] : undefined}
                borderColor={selected ? (starredOnly ? THEME.yellow : THEME.purple) : undefined}
                onMouseDown={() => handleRowClick(index)}
              >
                <box flexDirection="row" justifyContent="space-between" width="100%" gap={1}>
                  <text fg={THEME.text}>
                    <span fg={selected ? (starredOnly ? THEME.yellow : THEME.purple) : THEME.subtle}>
                      {String(index + 1).padStart(2, ' ')}{' '}
                    </span>
                    <span fg={THEME.subtle}>{entry.owner}/</span>
                    <strong fg={selected ? THEME.text : THEME.textSoft}>{entry.name}</strong>
                  </text>
                  <box flexDirection="row" gap={1} flexShrink={0}>
                    {entry.starred && !starredOnly && <text fg={THEME.yellow}>★</text>}
                    {entry.stars != null && (
                      <text fg={THEME.yellow}>★ {formatCompactCount(entry.stars)}</text>
                    )}
                    {entry.language && <text fg={THEME.muted}>● {entry.language}</text>}
                    {starredOnly ? (
                      <box paddingX={1} backgroundColor={THEME.surfaceAlt}>
                        <text fg={THEME.yellow}>★ starred</text>
                      </box>
                    ) : entry.available === false ? (
                      <box paddingX={1} backgroundColor={THEME.redSoft}>
                        <text fg={THEME.red}>missing</text>
                      </box>
                    ) : null}
                  </box>
                </box>

                <box paddingLeft={3}>
                  <text fg={hasTags ? THEME.purple : THEME.subtle}>
                    {hasTags
                      ? entry.tags.map((t: string) => `#${t}`).join('  ')
                      : 'No tags · press t to tag'}
                  </text>
                </box>

                <box paddingLeft={3}>
                  {starredOnly ? (
                    <text fg={THEME.blue}>
                      <a href={entry.url}>{entry.url}</a>
                    </text>
                  ) : (
                    <text fg={entry.available === false ? THEME.red : THEME.subtle}>{folder}</text>
                  )}
                </box>
              </box>
            );
          })}
        </box>
      );
    }

    // Downloads view
    if (jobs.length === 0) {
      return (
        <box flexDirection="column" padding={2} gap={1}>
          <text fg={THEME.text}>
            <strong>Download queue is empty</strong>
          </text>
          <text fg={THEME.muted}>Press d on a repository to clone it into your catalogue.</text>
          <text fg={THEME.subtle}>{libraryDir}</text>
        </box>
      );
    }

    return (
      <box flexDirection="column" width="100%" gap={1} paddingY={1} paddingX={1}>
        {jobs.map((job, index) => {
          const selected = index === downloadsSelected;
          const running = isJobRunning(job.status) && job.phase !== 'Cancelling';
          const percent = Math.max(0, Math.min(100, Math.round(Number(job.percent ?? 0))));
          const barLen = 18;
          const filled = Math.round((barLen * percent) / 100);
          const bar = '━'.repeat(filled) + '─'.repeat(barLen - filled);

          const statusColor =
            job.status === 'done'
              ? THEME.green
              : job.status === 'failed'
                ? THEME.red
                : running
                  ? THEME.blue
                  : THEME.muted;
          const icon =
            job.status === 'done'
              ? '✔'
              : job.status === 'failed'
                ? '✖'
                : running
                  ? spinner
                  : job.status === 'queued'
                    ? '○'
                    : '–';

          return (
            <box
              key={job.id || index}
              id={`list-item-downloads-${index}`}
              flexDirection="column"
              paddingX={1}
              backgroundColor={selected ? THEME.selectedBg : undefined}
              border={selected ? ['left'] : undefined}
              borderColor={selected ? THEME.yellow : undefined}
              onMouseDown={() => handleRowClick(index)}
            >
              <box flexDirection="row" justifyContent="space-between" width="100%" gap={1}>
                <text fg={THEME.text}>
                  <span fg={statusColor}>{icon} </span>
                  <strong>{job.fullName}</strong>
                </text>

                {(running || job.status === 'queued') && (
                  <box
                    paddingX={1}
                    backgroundColor={THEME.redSoft}
                    onMouseDown={() => onCancelJob(job.id)}
                  >
                    <text fg={THEME.red}>cancel</text>
                  </box>
                )}
              </box>

              <box paddingLeft={2}>
                {running ? (
                  <text fg={THEME.blue}>
                    {job.phase || 'Cloning'}  {bar}  {percent}%
                  </text>
                ) : (
                  <text fg={statusColor}>
                    {job.status === 'done'
                      ? 'Completed · press Enter to open folder'
                      : job.status === 'failed'
                        ? job.error || 'git failed'
                        : job.status === 'queued'
                          ? 'Queued…'
                          : 'Cancelled'}
                  </text>
                )}
              </box>

              <box paddingLeft={2}>
                <text fg={THEME.subtle}>{job.dest || ''}</text>
              </box>
            </box>
          );
        })}
      </box>
    );
  };

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      backgroundColor={THEME.panel}
      border={hasSplitRight ? ['right'] : undefined}
      borderColor={THEME.border}
      onMouseDown={onFocus}
    >
      {/* Subtle pane subheader */}
      <box
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
        flexShrink={0}
        height={2}
        paddingX={2}
        backgroundColor={THEME.panel}
        border={['bottom']}
        borderColor={THEME.borderMuted}
      >
        <text fg={focused ? THEME.textSoft : THEME.subtle}>
          <span fg={focused ? THEME.green : THEME.subtle}>● </span>
          <strong>{sectionLabel}</strong>
        </text>
        {view === 'trending' && trendingLoadingMore ? (
          <text fg={THEME.blue}>{spinner} loading more…</text>
        ) : (
          <text fg={THEME.subtle}>{focused ? 'focused' : 'click / space'}</text>
        )}
      </box>

      <scrollbox
        ref={scrollRef}
        flexGrow={1}
        width="100%"
        scrollY
        viewportCulling
        onMouseScroll={(event: any) => {
          if (event?.scroll?.direction !== 'down') return;
          if (
            view !== 'trending' ||
            trendingItems.length === 0 ||
            trendingLoading ||
            trendingLoadingMore ||
            trendingExhausted
          ) {
            return;
          }
          const sb = scrollRef.current as any;
          if (!sb) return;
          const viewportHeight = Number(sb.viewport?.height ?? sb.height ?? 0);
          const scrollHeight = Number(sb.scrollHeight ?? 0);
          const scrollTop = Number(sb.scrollTop ?? 0);
          const maxScroll = Math.max(0, scrollHeight - viewportHeight);
          if (maxScroll === 0 || scrollTop >= maxScroll - 2) {
            onLoadMore();
          }
        }}
      >
        {renderBody()}
      </scrollbox>
    </box>
  );
}
