import React, { useEffect, useRef } from 'react';
import path from 'node:path';
import { confirmationChoice, visibleCatalogue } from '../state.js';
import { normalizeTopicSlug } from '../trending.js';
import { THEME } from './theme.ts';

export interface ConfirmModalProps {
  prompt: any;
  libraryDir: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({ prompt, libraryDir, onConfirm, onCancel }: ConfirmModalProps) {
  const isDownload = prompt.type === 'download';
  const repo = isDownload ? prompt.repo : prompt.entry;
  const dest = path.join(libraryDir, repo.owner, repo.name);
  const choice = confirmationChoice(prompt);
  const accent = isDownload ? THEME.green : THEME.red;

  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      justifyContent="center"
      alignItems="center"
      zIndex={20}
    >
      <box
        flexDirection="column"
        width={62}
        maxWidth="90%"
        padding={2}
        gap={1}
        border
        borderStyle="rounded"
        borderColor={accent}
        backgroundColor={THEME.surface}
      >
        <text fg={accent}>
          <strong>
            {isDownload ? `Download ${repo.fullName}?` : `Remove ${repo.fullName}?`}
          </strong>
        </text>

        <text fg={THEME.muted}>
          {isDownload
            ? 'Clones a shallow copy into:'
            : 'Deletes this folder and removes it from your catalogue:'}
        </text>
        <box paddingX={1} backgroundColor={THEME.bg}>
          <text fg={THEME.textSoft}>{dest}</text>
        </box>

        <box flexDirection="row" justifyContent="flex-end" gap={2} marginTop={1}>
          <box
            paddingX={2}
            backgroundColor={choice === 'no' ? THEME.surfaceAlt : THEME.panel}
            onMouseDown={onCancel}
          >
            <text fg={choice === 'no' ? THEME.text : THEME.muted}>
              {choice === 'no' ? <strong>[n] Cancel</strong> : '[n] Cancel'}
            </text>
          </box>

          <box
            paddingX={2}
            backgroundColor={choice === 'yes' ? accent : THEME.panel}
            onMouseDown={onConfirm}
          >
            <text fg={choice === 'yes' ? THEME.onAccent : THEME.muted}>
              <strong>[y] {isDownload ? 'Download' : 'Delete'}</strong>
            </text>
          </box>
        </box>
      </box>
    </box>
  );
}

export interface TextPromptModalProps {
  prompt: any;
  state: any;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

export function TextPromptModal({
  prompt,
  state,
  onChange,
  onSubmit,
  onCancel,
}: TextPromptModalProps) {
  const value = String(prompt.value ?? '');
  const inputRef = useRef<any>(null);
  const isDownloadPrompt = prompt.type === 'add' && prompt.mode === 'download';
  let title = '';
  let hint = '';
  let placeholder = '';
  let info = '';
  let infoColor: string = THEME.blue;
  let submitLabel = 'Enter · Apply';

  useEffect(() => {
    const input = inputRef.current;
    if (!input || !prompt.selected) return;
    input.focus?.();
    input.selectAll?.();
  }, [prompt.selected, prompt.value]);

  if (prompt.type === 'tags') {
    title = `Tags · ${prompt.entry?.fullName ?? ''}`;
    hint = 'Comma-separated tags (e.g. ai, agents, cli).';
    placeholder = 'ai, cli, rust';
  } else if (prompt.type === 'filter') {
    title = 'Filter catalogue';
    hint = 'Match name, owner, language, #tag, or description.';
    placeholder = 'e.g. #ai rust';
    const visibleCount = visibleCatalogue({ ...state, catalogueQuery: value }).length;
    const total = Array.isArray(state.catalogue) ? state.catalogue.length : 0;
    info = `${visibleCount} of ${total} ${total === 1 ? 'package' : 'packages'} match`;
    infoColor = THEME.blue;
  } else if (prompt.type === 'add') {
    title = isDownloadPrompt ? 'Download repository' : 'Add repository';
    hint = isDownloadPrompt
      ? 'Enter a GitHub URL or owner/repo. Clipboard text is preselected.'
      : 'Enter owner/repo or a GitHub URL.';
    placeholder = 'microsoft/vscode';
    if (isDownloadPrompt) submitLabel = 'Enter · Download';
    if (prompt.error) {
      info = prompt.error;
      infoColor = THEME.red;
    } else if (isDownloadPrompt && prompt.clipboardLoading) {
      info = 'Reading clipboard…';
      infoColor = THEME.muted;
    } else if (isDownloadPrompt && prompt.selected && value) {
      info = 'Clipboard text selected — type to replace it or press Enter to download.';
    }
  } else if (prompt.type === 'topic') {
    title = 'Search GitHub topics';
    hint = 'Type a topic tag to browse github.com/topics.';
    placeholder = 'ai, cli, react';
    if (prompt.error) {
      info = prompt.error;
      infoColor = THEME.red;
    } else {
      const slug = normalizeTopicSlug(value);
      if (slug) {
        info = `Topic: #${slug}`;
        infoColor = THEME.blue;
      }
    }
  }

  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      justifyContent="center"
      alignItems="center"
      zIndex={20}
    >
      <box
        flexDirection="column"
        width={64}
        maxWidth="92%"
        padding={2}
        gap={1}
        border
        borderStyle="rounded"
        borderColor={THEME.blue}
        backgroundColor={THEME.surface}
      >
        <text fg={THEME.text}>
          <strong>{title}</strong>
        </text>
        <text fg={THEME.muted}>{hint}</text>

        <box
          paddingX={1}
          backgroundColor={THEME.inputBg}
          border
          borderStyle="rounded"
          borderColor={THEME.borderFocus}
        >
          <input
            ref={inputRef}
            focused
            value={value}
            placeholder={placeholder}
            width="100%"
            onInput={onChange}
            onSubmit={onSubmit}
          />
        </box>

        {info ? <text fg={infoColor}>{info}</text> : null}

        <box flexDirection="row" justifyContent="flex-end" gap={2}>
          <box paddingX={2} backgroundColor={THEME.panel} onMouseDown={onCancel}>
            <text fg={THEME.muted}>Esc · Cancel</text>
          </box>
          <box paddingX={2} backgroundColor={THEME.blue} onMouseDown={() => onSubmit(value)}>
            <text fg={THEME.onAccent}>
              <strong>{submitLabel}</strong>
            </text>
          </box>
        </box>
      </box>
    </box>
  );
}

export interface HelpModalProps {
  onClose: () => void;
}

const HELP_SECTIONS = [
  {
    header: 'OpenTUI Preview & Mouse',
    rows: [
      ['Mouse Wheel', 'Scroll whichever pane the cursor is over (list or README)'],
      ['Click / Dbl-Click', 'Select item or tab / Double-click opens in Little Zen or folder'],
      ['p', 'Cycle layout: Split -> Full-screen README -> List only'],
      ['Space', 'Toggle focus between Repository List and README Preview'],
      ['j/k, g/G (README)', 'Scroll README up/down or jump to top/bottom when focused'],
      ['i', 'Cycle image protocol: auto -> blocks -> off (Kitty/Sixel/Blocks)'],
      ['c / C', 'Copy repository URL (c) or git clone command (Shift+C)'],
    ],
  },
  {
    header: 'Trending & Topic Search',
    rows: [
      ['↑/k, ↓/j', 'Move between repositories (↓ or wheel at bottom loads more)'],
      ['←/h, →/l, PgUp/Dn', 'Page navigation (moving past the end loads more)'],
      ['1 / 2 / 3 / t', 'Daily / Weekly / Monthly (or Rising / Active / All-Time in Topic)'],
      ['Enter', 'Open selected repository in Little Zen (or default browser)'],
      ['s', 'Star / unstar repository (bookmarks to Catalogue without cloning)'],
      ['d', 'Download selected repository into ~/Projects/github'],
      ['Ctrl+D / Shift+D', 'Download a repository by GitHub URL or owner/repo (pastes clipboard)'],
      ['/ or Shift+S', 'Search GitHub by topic tag (Esc returns to Trending)'],
      ['r', 'Force refresh current list'],
    ],
  },
  {
    header: 'Catalogue & Downloads',
    rows: [
      ['Tab / Shift+Tab', 'Cycle Trending, Catalogue and Downloads tabs'],
      ['1 / 2 (Catalogue)', 'Switch between Downloaded and ★ Starred lists'],
      ['Enter / o', 'Open cloned folder (or Little Zen for starred-only repos)'],
      ['u / Shift+U', 'Update selected repo / update all downloaded repos'],
      ['d / t / x', 'Clone starred/missing, edit tags, or remove/unstar'],
      ['/ / s / a', 'Filter catalogue, cycle sort order, or add owner/repo'],
      ['? / Esc / q', 'Toggle help / close overlay / quit'],
    ],
  },
];

export function HelpModal({ onClose }: HelpModalProps) {
  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      justifyContent="center"
      alignItems="center"
      zIndex={30}
    >
      <box
        flexDirection="column"
        width={76}
        maxWidth="94%"
        height="82%"
        border
        borderStyle="rounded"
        borderColor={THEME.blue}
        backgroundColor={THEME.surface}
      >
        <box
          flexDirection="row"
          justifyContent="space-between"
          alignItems="center"
          flexShrink={0}
          height={2}
          paddingX={2}
          backgroundColor={THEME.panel}
          border={['bottom']}
          borderColor={THEME.border}
        >
          <text fg={THEME.text}>
            <strong>Keyboard & Mouse Shortcuts</strong>
          </text>
          <text fg={THEME.muted}>? or Esc to close</text>
        </box>

        <scrollbox flexGrow={1} padding={2} scrollY focused>
          <box flexDirection="column" gap={1}>
            {HELP_SECTIONS.map((section) => (
              <box key={section.header} flexDirection="column" marginBottom={1}>
                <text fg={THEME.yellow}>
                  <strong>{section.header}</strong>
                </text>
                {section.rows.map(([keys, desc]) => (
                  <box key={keys} flexDirection="row" gap={2}>
                    <box width={20} flexShrink={0}>
                      <text fg={THEME.blue}>
                        <strong>{keys}</strong>
                      </text>
                    </box>
                    <text fg={THEME.textSoft}>{desc}</text>
                  </box>
                ))}
              </box>
            ))}
          </box>
        </scrollbox>

        <box
          flexDirection="row"
          justifyContent="flex-end"
          flexShrink={0}
          height={2}
          paddingX={2}
          alignItems="center"
          backgroundColor={THEME.panel}
          border={['top']}
          borderColor={THEME.border}
        >
          <box paddingX={2} backgroundColor={THEME.blueSoft} onMouseDown={onClose}>
            <text fg={THEME.blue}>
              <strong>Close</strong>
            </text>
          </box>
        </box>
      </box>
    </box>
  );
}
