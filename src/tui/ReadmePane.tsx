import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ScrollBoxRenderable, SyntaxStyle } from '@opentui/core';
import { parseReadmeBlocks, DEFAULT_MAX_IMAGES } from '../readme.js';
import {
  THEME,
  SPINNER_FRAMES,
  formatCompactCount,
  type ImageProtocolSetting,
} from './theme.ts';

export interface ReadmeState {
  repoKey: string;
  loading: boolean;
  error: string | null;
  content: string;
  source: 'local' | 'github-api' | 'raw' | 'missing' | '';
  branch: string;
  localDir: string;
}

export interface ReadmePaneProps {
  repo: {
    owner: string;
    name: string;
    fullName: string;
    url?: string;
    description?: string;
    language?: string;
    languageColor?: string;
    stars?: number;
    forks?: number;
    periodStars?: number;
    periodWord?: string;
  } | null;
  readme: ReadmeState;
  syntaxStyle: SyntaxStyle;
  focused: boolean;
  imageProtocol: ImageProtocolSetting;
  spinnerFrame: number;
  isFullScreen: boolean;
  isCloned?: boolean;
  isStarred?: boolean;
  topics?: string[];
  scrollBoxRef?: React.MutableRefObject<ScrollBoxRenderable | null>;
  onFocus: () => void;
  onToggleImages: () => void;
  onCyclePreviewMode: () => void;
  onOpenUrl: (url: string, label?: string) => void;
  onCopyUrl: () => void;
  onDownload: () => void;
  onToggleStar?: () => void;
  onSelectTopic?: (slug: string) => void;
}

interface ScreenshotCardProps {
  src: string;
  alt: string;
  linkUrl?: string;
  protocol: 'auto' | 'kitty' | 'sixel' | 'blocks';
  onOpenUrl: (url: string, label?: string) => void;
}

function ScreenshotCard({ src, alt, linkUrl, protocol, onOpenUrl }: ScreenshotCardProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src, protocol]);

  if (failed) {
    return (
      <box
        flexDirection="row"
        justifyContent="space-between"
        paddingX={2}
        paddingY={1}
        backgroundColor={THEME.surface}
        border={['left']}
        borderColor={THEME.subtle}
        onMouseDown={() => onOpenUrl(linkUrl || src, alt)}
      >
        <text fg={THEME.muted}>🖼 {alt || 'Screenshot'}</text>
        <text fg={THEME.blue}>open in browser ↗</text>
      </box>
    );
  }

  return (
    <box
      flexDirection="column"
      paddingX={1}
      paddingY={1}
      gap={1}
      backgroundColor={THEME.surface}
      border
      borderStyle="rounded"
      borderColor={THEME.border}
      onMouseDown={() => onOpenUrl(linkUrl || src, alt)}
    >
      <box flexDirection="row" justifyContent="space-between" paddingX={1}>
        <text fg={THEME.textSoft}>
          <span fg={THEME.blue}>🖼 </span>
          <strong>{alt || 'Screenshot'}</strong>
        </text>
        <text fg={THEME.subtle}>{protocol} · click to open ↗</text>
      </box>

      <image
        source={src}
        fit="fit"
        protocol={protocol}
        style={{ width: '100%', height: 14 }}
        onError={() => setFailed(true)}
      />
    </box>
  );
}

export function ReadmePane({
  repo,
  readme,
  syntaxStyle,
  focused,
  imageProtocol,
  spinnerFrame,
  isFullScreen,
  isCloned = false,
  isStarred = false,
  topics = [],
  scrollBoxRef,
  onFocus,
  onToggleImages,
  onCyclePreviewMode,
  onOpenUrl,
  onCopyUrl,
  onDownload,
  onToggleStar,
  onSelectTopic,
}: ReadmePaneProps) {
  const internalScrollRef = useRef<ScrollBoxRenderable | null>(null);
  const scrollRef = scrollBoxRef ?? internalScrollRef;
  const [showAllImages, setShowAllImages] = useState(false);
  const spinner = SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length];

  useEffect(() => {
    setShowAllImages(false);
    try {
      scrollRef.current?.scrollTo(0);
    } catch {
      /* ignore */
    }
  }, [repo?.fullName, scrollRef]);

  const parsed = useMemo(() => {
    if (!repo || !readme.content) {
      return { blocks: [], totalRasterImages: 0, hiddenImages: 0 };
    }
    return parseReadmeBlocks(readme.content, {
      owner: repo.owner,
      repo: repo.name,
      branch: readme.branch || 'HEAD',
      localDir: readme.localDir || '',
      maxImages: showAllImages ? 0 : DEFAULT_MAX_IMAGES,
    });
  }, [repo?.owner, repo?.name, readme.content, readme.branch, readme.localDir, showAllImages]);

  const sourceLabel =
    readme.source === 'local'
      ? 'local'
      : readme.source === 'github-api' || readme.source === 'raw'
        ? 'github'
        : '';

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      backgroundColor={THEME.bg}
      onMouseDown={onFocus}
    >
      {/* Clean reading-pane subheader */}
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
        <box flexDirection="row" alignItems="center" gap={1} flexGrow={1} flexShrink={1} overflow="hidden">
          <text fg={focused ? THEME.textSoft : THEME.subtle} wrapMode="none">
            <span fg={focused ? THEME.blue : THEME.subtle}>● </span>
            <strong>README</strong>
            {repo ? (
              <span fg={THEME.muted}>
                {' '}
                · {repo.fullName}
                {sourceLabel ? ` (${sourceLabel})` : ''}
              </span>
            ) : null}
          </text>
        </box>

        <box flexDirection="row" gap={1} flexShrink={0}>
          <box
            paddingX={1}
            backgroundColor={imageProtocol === 'off' ? THEME.surface : THEME.blueSoft}
            onMouseDown={onToggleImages}
          >
            <text fg={imageProtocol === 'off' ? THEME.muted : THEME.blue}>
              img:{imageProtocol}
            </text>
          </box>
          <box paddingX={1} backgroundColor={THEME.surface} onMouseDown={onCyclePreviewMode}>
            <text fg={THEME.muted}>{isFullScreen ? 'split' : 'expand'}</text>
          </box>
          {repo?.url && (
            <box paddingX={1} backgroundColor={THEME.surface} onMouseDown={onCopyUrl}>
              <text fg={THEME.muted}>copy</text>
            </box>
          )}
        </box>
      </box>

      {/* Scrollable reading canvas */}
      <scrollbox
        ref={scrollRef}
        flexGrow={1}
        width="100%"
        paddingX={2}
        paddingY={1}
        scrollY
        focused={focused}
        viewportCulling
      >
        {!repo ? (
          <box padding={2}>
            <text fg={THEME.muted}>Select a repository to preview its README.</text>
          </box>
        ) : (
          <box flexDirection="column" width="100%" gap={1}>
            {/* Editorial Repo Hero Card */}
            <box
              flexDirection="column"
              paddingX={2}
              paddingY={1}
              gap={0}
              backgroundColor={THEME.surface}
              border={['left']}
              borderColor={THEME.blue}
            >
              <box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
                <text fg={THEME.text}>
                  <span fg={THEME.muted}>{repo.owner}/</span>
                  <strong>{repo.name}</strong>
                </text>
                <box flexDirection="row" gap={2} flexShrink={0}>
                  {repo.stars != null && (
                    <text fg={THEME.yellow}>★ {formatCompactCount(repo.stars)}</text>
                  )}
                  {repo.periodStars != null && (
                    <text fg={THEME.green}>
                      +{formatCompactCount(repo.periodStars)} {repo.periodWord || 'today'}
                    </text>
                  )}
                  {repo.language && (
                    <text fg={THEME.muted}>
                      <span fg={repo.languageColor || THEME.green}>●</span> {repo.language}
                    </text>
                  )}
                </box>
              </box>

              {repo.description ? (
                <text fg={THEME.textSoft}>{repo.description.trim()}</text>
              ) : null}

              {topics.length > 0 && (
                <box flexDirection="row" flexWrap="wrap" gap={1} marginTop={1}>
                  {topics.slice(0, 10).map((slug) => (
                    <box
                      key={slug}
                      paddingX={1}
                      backgroundColor={THEME.purpleSoft}
                      onMouseDown={() => onSelectTopic?.(slug)}
                    >
                      <text fg={THEME.purple}>#{slug}</text>
                    </box>
                  ))}
                </box>
              )}

              <box flexDirection="row" justifyContent="space-between" marginTop={1} gap={1}>
                <box flexDirection="row" gap={1}>
                  {repo.url && (
                    <box
                      paddingX={1}
                      backgroundColor={THEME.blueSoft}
                      onMouseDown={() => onOpenUrl(repo.url!, repo.fullName)}
                    >
                      <text fg={THEME.blue}>
                        <strong>⏎ Open</strong>
                      </text>
                    </box>
                  )}
                  {onToggleStar && (
                    <box
                      paddingX={1}
                      backgroundColor={THEME.surfaceAlt}
                      onMouseDown={onToggleStar}
                    >
                      <text fg={isStarred ? THEME.yellow : THEME.muted}>
                        {isStarred ? <strong>★ Starred</strong> : 's Star'}
                      </text>
                    </box>
                  )}
                  {isCloned ? (
                    <box paddingX={1} backgroundColor={THEME.greenSoft}>
                      <text fg={THEME.green}>
                        <strong>✓ Cloned</strong>
                      </text>
                    </box>
                  ) : (
                    <box paddingX={1} backgroundColor={THEME.greenSoft} onMouseDown={onDownload}>
                      <text fg={THEME.green}>
                        <strong>d Clone</strong>
                      </text>
                    </box>
                  )}
                </box>

                {parsed.totalRasterImages > 0 && (
                  <text fg={THEME.subtle}>
                    {parsed.totalRasterImages}{' '}
                    {parsed.totalRasterImages === 1 ? 'image' : 'images'}
                  </text>
                )}
              </box>
            </box>

            {/* README body states */}
            {readme.loading ? (
              <box flexDirection="column" paddingY={1} gap={1}>
                <text fg={THEME.blue}>
                  {spinner} Loading README for {repo.fullName}…
                </text>
              </box>
            ) : readme.error ? (
              <box flexDirection="column" paddingY={1} gap={1}>
                <text fg={THEME.red}>
                  <strong>▲ Could not load README</strong>
                </text>
                <text fg={THEME.muted}>{readme.error}</text>
              </box>
            ) : readme.source === 'missing' || !readme.content.trim() ? (
              <box paddingY={1}>
                <text fg={THEME.muted}>No README found for this repository.</text>
              </box>
            ) : (
              <box flexDirection="column" width="100%" gap={1} paddingTop={1}>
                {parsed.blocks.map((block: any, idx: number) => {
                  if (block.type === 'markdown') {
                    return (
                      <markdown
                        key={`md-${idx}`}
                        content={block.content}
                        syntaxStyle={syntaxStyle}
                        conceal
                        tableOptions={{
                          style: 'grid',
                          borderStyle: 'rounded',
                          borderColor: THEME.border,
                          widthMode: 'full',
                          wrapMode: 'word',
                          cellPaddingX: 1,
                        }}
                      />
                    );
                  }

                  if (block.type === 'badges') {
                    return (
                      <box key={`badges-${idx}`} flexDirection="row" flexWrap="wrap" gap={1}>
                        {block.items.map((badge: { label: string; url?: string }, bIdx: number) => (
                          <box
                            key={`badge-${bIdx}`}
                            paddingX={1}
                            backgroundColor={THEME.pillBg}
                            onMouseDown={() => badge.url && onOpenUrl(badge.url, badge.label)}
                          >
                            <text fg={THEME.blue}>[{badge.label}]</text>
                          </box>
                        ))}
                      </box>
                    );
                  }

                  if (block.type === 'image') {
                    if (imageProtocol === 'off') {
                      return (
                        <box
                          key={`img-off-${idx}`}
                          flexDirection="row"
                          justifyContent="space-between"
                          paddingX={2}
                          paddingY={0}
                          backgroundColor={THEME.surface}
                          border={['left']}
                          borderColor={THEME.border}
                          onMouseDown={() => onOpenUrl(block.linkUrl || block.src, block.alt)}
                        >
                          <text fg={THEME.muted}>🖼 {block.alt}</text>
                          <text fg={THEME.subtle}>hidden · press i</text>
                        </box>
                      );
                    }

                    return (
                      <ScreenshotCard
                        key={`img-${idx}-${block.src}`}
                        src={block.src}
                        alt={block.alt}
                        linkUrl={block.linkUrl}
                        protocol={imageProtocol}
                        onOpenUrl={onOpenUrl}
                      />
                    );
                  }

                  return null;
                })}

                {parsed.hiddenImages > 0 && (
                  <box
                    paddingX={2}
                    paddingY={1}
                    backgroundColor={THEME.surface}
                    onMouseDown={() => setShowAllImages(true)}
                  >
                    <text fg={THEME.blue}>
                      + Show {parsed.hiddenImages} more{' '}
                      {parsed.hiddenImages === 1 ? 'screenshot' : 'screenshots'}
                    </text>
                  </box>
                )}
              </box>
            )}
          </box>
        )}
      </scrollbox>
    </box>
  );
}
