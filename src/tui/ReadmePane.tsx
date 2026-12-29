import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ScrollBoxRenderable, SyntaxStyle } from '@opentui/core';
import { parseReadmeBlocks, DEFAULT_MAX_IMAGES } from '../readme.js';
import {
  THEME,
  SPINNER_FRAMES,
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
  repo: { owner: string; name: string; fullName: string; url?: string; description?: string } | null;
  readme: ReadmeState;
  syntaxStyle: SyntaxStyle;
  focused: boolean;
  imageProtocol: ImageProtocolSetting;
  spinnerFrame: number;
  isFullScreen: boolean;
  onFocus: () => void;
  onToggleImages: () => void;
  onCyclePreviewMode: () => void;
  onOpenUrl: (url: string, label?: string) => void;
  onCopyUrl: () => void;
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
        flexDirection="column"
        border
        borderStyle="rounded"
        borderColor={THEME.border}
        paddingX={1}
        marginY={1}
        backgroundColor={THEME.surface}
        onMouseDown={() => onOpenUrl(linkUrl || src, alt)}
      >
        <text fg={THEME.muted}>
          [Image unavailable: {alt || 'Screenshot'}] — click to open in browser
        </text>
      </box>
    );
  }

  return (
    <box
      flexDirection="column"
      border
      borderStyle="rounded"
      borderColor={THEME.border}
      title={` 🖼 ${alt || 'Screenshot'} `}
      paddingX={1}
      marginY={1}
      backgroundColor={THEME.surface}
      onMouseDown={() => onOpenUrl(linkUrl || src, alt)}
    >
      <image
        source={src}
        fit="fit"
        protocol={protocol}
        style={{ width: '100%', height: 14 }}
        onError={() => setFailed(true)}
      />
      <text fg={THEME.subtle}>Click image to open original · protocol: {protocol}</text>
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
  onFocus,
  onToggleImages,
  onCyclePreviewMode,
  onOpenUrl,
  onCopyUrl,
}: ReadmePaneProps) {
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  const [showAllImages, setShowAllImages] = useState(false);
  const spinner = SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length];

  // Reset scroll position and image cap when switching repositories.
  useEffect(() => {
    setShowAllImages(false);
    try {
      scrollRef.current?.scrollTo(0);
    } catch {
      /* ignore */
    }
  }, [repo?.fullName]);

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

  const sourceBadge =
    readme.source === 'local'
      ? 'local'
      : readme.source === 'github-api' || readme.source === 'raw'
        ? 'github'
        : '';

  const title = repo
    ? ` README · ${repo.fullName}${sourceBadge ? ` (${sourceBadge})` : ''} `
    : ' README Preview ';

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      border
      borderStyle="rounded"
      borderColor={focused ? THEME.borderFocus : THEME.border}
      title={title}
      backgroundColor={THEME.bg}
      onMouseDown={onFocus}
    >
      {/* Pane action toolbar */}
      <box
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
        flexShrink={0}
        height={2}
        paddingX={1}
        backgroundColor={THEME.surface}
        border={['bottom']}
        borderColor={THEME.border}
      >
        <box flexDirection="row" gap={1}>
          <box paddingX={1} backgroundColor={THEME.surfaceAlt} onMouseDown={onToggleImages}>
            <text fg={imageProtocol === 'off' ? THEME.muted : THEME.blue}>
              [i] img: {imageProtocol}
            </text>
          </box>
          <box paddingX={1} backgroundColor={THEME.surfaceAlt} onMouseDown={onCyclePreviewMode}>
            <text fg={THEME.muted}>[p] {isFullScreen ? 'split' : 'expand'}</text>
          </box>
          {repo?.url && (
            <box paddingX={1} backgroundColor={THEME.surfaceAlt} onMouseDown={onCopyUrl}>
              <text fg={THEME.muted}>[c] copy url</text>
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

      {/* Scrollable README body */}
      <scrollbox
        ref={scrollRef}
        flexGrow={1}
        width="100%"
        paddingX={1}
        paddingY={1}
        scrollY
        focused={focused}
        viewportCulling
      >
        {!repo ? (
          <box padding={1}>
            <text fg={THEME.muted}>Select a repository to preview its README.</text>
          </box>
        ) : readme.loading ? (
          <box flexDirection="column" padding={1} gap={1}>
            <text fg={THEME.blue}>
              <strong>
                {spinner} Loading README for {repo.fullName}…
              </strong>
            </text>
            {repo.description ? <text fg={THEME.muted}>{repo.description}</text> : null}
          </box>
        ) : readme.error ? (
          <box flexDirection="column" padding={1} gap={1}>
            <text fg={THEME.red}>
              <strong>▲ Could not load README</strong>
            </text>
            <text fg={THEME.muted}>{readme.error}</text>
            {repo.description ? <text fg={THEME.text}>{repo.description}</text> : null}
          </box>
        ) : readme.source === 'missing' || !readme.content.trim() ? (
          <box flexDirection="column" padding={1} gap={1}>
            <text fg={THEME.text}>
              <strong>{repo.fullName}</strong>
            </text>
            <text fg={THEME.muted}>
              {repo.description || 'No README found for this repository.'}
            </text>
          </box>
        ) : (
          <box flexDirection="column" width="100%" gap={1}>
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
                        backgroundColor={THEME.surfaceAlt}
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
                      paddingX={1}
                      backgroundColor={THEME.surface}
                      border
                      borderStyle="rounded"
                      borderColor={THEME.border}
                      onMouseDown={() => onOpenUrl(block.linkUrl || block.src, block.alt)}
                    >
                      <text fg={THEME.muted}>
                        🖼 {block.alt} (images hidden — press i to enable)
                      </text>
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
                paddingX={1}
                paddingY={0}
                backgroundColor={THEME.surfaceAlt}
                border
                borderStyle="rounded"
                borderColor={THEME.border}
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
      </scrollbox>
    </box>
  );
}
