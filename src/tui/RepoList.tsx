import React, { useEffect, useRef } from 'react';
import path from 'node:path';
import type { ScrollBoxRenderable } from '@opentui/core';
import { formatCount } from '../ui.js';
import { isJobRunning } from '../downloads.js';
import { THEME, SPINNER_FRAMES } from './theme.ts';

export interface RepoListProps {
  view: string;
  focused: boolean;
  // Trending / Topic
  trendingItems: any[];
  trendingSelected: number;
  trendingLoading: boolean;
  trendingLoadingMore: boolean;
  trendingError: string | null;
  trendingExhausted: boolean;
  topic: { active?: boolean; slug?: string } | null;
  // Catalogue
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
  trendingItems,
  trendingSelected,
  trendingLoading,
  trendingLoadingMore,
  trendingError,
  trendingExhausted,
  topic,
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

  // Keep the selected card visible when navigating via keyboard.
  useEffect(() => {
    const sb = scrollRef.current;
    if (!sb || activeIndex < 0) return;
    const childId = `list-item-${view}-${activeIndex}`;
    try {
      (sb as any).scrollChildIntoView?.(childId);
    } catch {
      /* ignore if child not yet laid out */
    }
  }, [activeIndex, view]);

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

  const titleLabel =
    view === 'catalogue'
      ? `Catalogue (${catalogueItems.length})`
      : view === 'downloads'
        ? `Downloads (${jobs.length})`
        : topic?.active
          ? `Topic #${topic.slug} (${trendingItems.length})`
          : `Trending (${trendingItems.length})`;

  const renderBody = () => {
    if (view === 'trending') {
      if (trendingItems.length === 0) {
        if (trendingError && !trendingLoading) {
          return (
            <box flexDirection="column" padding={2} gap={1}>
              <text fg={THEME.red}>
                <strong>▲ Could not load repositories</strong>
              </text>
              <text fg={THEME.text}>{trendingError}</text>
              <text fg={THEME.muted}>Press r to retry, or pick another period (1-3 / t).</text>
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
              <text fg={THEME.muted}>This usually takes a second.</text>
            </box>
          );
        }
        return (
          <box flexDirection="column" padding={2} gap={1}>
            <text fg={THEME.text}>
              <strong>Nothing trending right now.</strong>
            </text>
            <text fg={THEME.muted}>Pick another period (t) or refresh (r).</text>
          </box>
        );
      }

      return (
        <box flexDirection="column" width="100%">
          {trendingItems.map((repo, index) => {
            const selected = index === trendingSelected;
            return (
              <box
                key={repo.fullName || index}
                id={`list-item-trending-${index}`}
                flexDirection="column"
                paddingX={1}
                paddingY={0}
                backgroundColor={selected ? THEME.surfaceAlt : undefined}
                border={['bottom']}
                borderColor={THEME.border}
                onMouseDown={() => handleRowClick(index)}
              >
                <box flexDirection="row" justifyContent="space-between" width="100%" gap={1}>
                  <text fg={selected ? THEME.green : THEME.text}>
                    <span fg={selected ? THEME.green : THEME.subtle}>
                      {selected ? '▌ ' : '  '}
                      {String(index + 1).padStart(2, ' ')}{' '}
                    </span>
                    <strong>{repo.fullName}</strong>
                  </text>
                  <box flexDirection="row" gap={1} flexShrink={0}>
                    {repo.stars != null && (
                      <text fg={THEME.yellow}>★ {formatCount(repo.stars)}</text>
                    )}
                    {repo.periodStars != null && (
                      <text fg={THEME.green}>+{formatCount(repo.periodStars)}</text>
                    )}
                  </box>
                </box>

                <box flexDirection="row" justifyContent="space-between" paddingLeft={5} gap={1}>
                  <text fg={repo.description ? THEME.muted : THEME.subtle}>
                    {repo.description?.trim() || 'No description provided'}
                  </text>
                </box>

                <box flexDirection="row" justifyContent="space-between" paddingLeft={5} gap={1}>
                  <text fg={THEME.blue}>
                    <a href={repo.url}>{repo.url}</a>
                  </text>
                  {repo.language ? (
                    <text fg={THEME.muted} flexShrink={0}>
                      <span fg={repo.languageColor || THEME.green}>●</span> {repo.language}
                    </text>
                  ) : null}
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
                  : '+ Load more repositories (click or press →)'}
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
              <strong>No downloaded repositories yet</strong>
            </text>
            <text fg={THEME.muted}>
              Press d on a Trending repo to clone it, or press a to add owner/repo.
            </text>
            <text fg={THEME.blue}>{libraryDir}</text>
          </box>
        );
      }

      if (catalogueItems.length === 0) {
        return (
          <box flexDirection="column" padding={2} gap={1}>
            <text fg={THEME.text}>
              <strong>No packages match &quot;{catalogueQuery}&quot;</strong>
            </text>
            <text fg={THEME.muted}>Press Esc to clear the filter, or / to edit it.</text>
          </box>
        );
      }

      return (
        <box flexDirection="column" width="100%">
          {catalogueItems.map((entry, index) => {
            const selected = index === catalogueSelected;
            const folder = path.join(libraryDir, entry.owner, entry.name);
            const tags = Array.isArray(entry.tags) && entry.tags.length > 0
              ? entry.tags.map((t: string) => `#${t}`).join('  ')
              : 'No tags — press t to add';

            return (
              <box
                key={entry.id || index}
                id={`list-item-catalogue-${index}`}
                flexDirection="column"
                paddingX={1}
                backgroundColor={selected ? THEME.surfaceAlt : undefined}
                border={['bottom']}
                borderColor={THEME.border}
                onMouseDown={() => handleRowClick(index)}
              >
                <box flexDirection="row" justifyContent="space-between" width="100%" gap={1}>
                  <text fg={selected ? THEME.green : THEME.text}>
                    <span fg={selected ? THEME.green : THEME.subtle}>
                      {selected ? '▌ ' : '  '}
                      {String(index + 1).padStart(2, ' ')}{' '}
                    </span>
                    <strong>{entry.fullName}</strong>
                  </text>
                  <box flexDirection="row" gap={1} flexShrink={0}>
                    {entry.stars != null && (
                      <text fg={THEME.yellow}>★ {formatCount(entry.stars)}</text>
                    )}
                    {entry.language && <text fg={THEME.muted}>● {entry.language}</text>}
                    {entry.available === false && (
                      <text fg={THEME.red}>
                        <strong>missing</strong>
                      </text>
                    )}
                  </box>
                </box>

                <box paddingLeft={5}>
                  <text fg={Array.isArray(entry.tags) && entry.tags.length > 0 ? THEME.purple : THEME.subtle}>
                    {tags}
                  </text>
                </box>

                <box paddingLeft={5}>
                  <text fg={entry.available === false ? THEME.red : THEME.blue}>→ {folder}</text>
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
            <strong>Nothing in the download queue</strong>
          </text>
          <text fg={THEME.muted}>Press d on a trending repository to download it.</text>
          <text fg={THEME.subtle}>Packages are cloned into {libraryDir}</text>
        </box>
      );
    }

    return (
      <box flexDirection="column" width="100%">
        {jobs.map((job, index) => {
          const selected = index === downloadsSelected;
          const running = isJobRunning(job.status) && job.phase !== 'Cancelling';
          const percent = Math.max(0, Math.min(100, Math.round(Number(job.percent ?? 0))));
          const barLen = 16;
          const filled = Math.round((barLen * percent) / 100);
          const bar = '█'.repeat(filled) + '░'.repeat(barLen - filled);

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
              backgroundColor={selected ? THEME.surfaceAlt : undefined}
              border={['bottom']}
              borderColor={THEME.border}
              onMouseDown={() => handleRowClick(index)}
            >
              <box flexDirection="row" justifyContent="space-between" width="100%" gap={1}>
                <text fg={selected ? THEME.green : THEME.text}>
                  <span fg={selected ? THEME.green : THEME.subtle}>
                    {selected ? '▌ ' : '  '}
                  </span>
                  <span fg={statusColor}>{icon} </span>
                  <strong>{job.fullName}</strong>
                </text>

                {(running || job.status === 'queued') && (
                  <box
                    paddingX={1}
                    backgroundColor={THEME.surface}
                    onMouseDown={() => onCancelJob(job.id)}
                  >
                    <text fg={THEME.red}>[x Cancel]</text>
                  </box>
                )}
              </box>

              <box paddingLeft={4}>
                {running ? (
                  <text fg={THEME.blue}>
                    {job.phase || 'Downloading'}  {bar}  {percent}%
                  </text>
                ) : (
                  <text fg={statusColor}>
                    {job.status === 'done'
                      ? 'Finished — press Enter to open folder'
                      : job.status === 'failed'
                        ? job.error || 'git failed'
                        : job.status === 'queued'
                          ? 'Waiting in queue…'
                          : 'Cancelled'}
                  </text>
                )}
              </box>

              <box paddingLeft={4}>
                <text fg={THEME.subtle}>→ {job.dest || ''}</text>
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
      border
      borderStyle="rounded"
      borderColor={focused ? THEME.borderFocus : THEME.border}
      title={` ${titleLabel} `}
      backgroundColor={THEME.bg}
      onMouseDown={onFocus}
    >
      <scrollbox
        ref={scrollRef}
        flexGrow={1}
        width="100%"
        scrollY
        viewportCulling
      >
        {renderBody()}
      </scrollbox>
    </box>
  );
}
