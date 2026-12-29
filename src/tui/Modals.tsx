import React from 'react';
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
        padding={1}
        gap={1}
        border
        borderStyle="rounded"
        borderColor={accent}
        backgroundColor={THEME.surface}
        title={isDownload ? ' Confirm Download ' : ' Confirm Remove '}
      >
        <text fg={accent}>
          <strong>
            {isDownload ? `Download ${repo.fullName}?` : `Remove ${repo.fullName}?`}
          </strong>
        </text>

        <text fg={THEME.muted}>
          {isDownload
            ? 'Clones the repository (shallow) into:'
            : 'Deletes this folder and its catalogue entry:'}
        </text>
        <text fg={THEME.text}>{dest}</text>

        <box flexDirection="row" gap={2} marginTop={1}>
          <box
            paddingX={2}
            backgroundColor={choice === 'yes' ? accent : THEME.surfaceAlt}
            onMouseDown={onConfirm}
          >
            <text fg={choice === 'yes' ? THEME.onAccent : THEME.muted}>
              <strong>[y] {isDownload ? 'Yes, download' : 'Yes, delete'}</strong>
            </text>
          </box>

          <box
            paddingX={2}
            backgroundColor={choice === 'no' ? THEME.green : THEME.surfaceAlt}
            onMouseDown={onCancel}
          >
            <text fg={choice === 'no' ? THEME.onAccent : THEME.muted}>
              <strong>[n] No</strong>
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
  let title = '';
  let hint = '';
  let placeholder = '';
  let info = '';
  let infoColor: string = THEME.muted;

  if (prompt.type === 'tags') {
    title = `Tags for ${prompt.entry?.fullName ?? ''}`;
    hint = 'Comma-separated tags, e.g. ai, agents, cli. Enter saves, Esc cancels.';
    placeholder = 'ai, cli, rust';
  } else if (prompt.type === 'filter') {
    title = 'Filter catalogue';
    hint = 'Match name, owner, language, #tag or description. Enter keeps, Esc reverts.';
    placeholder = 'e.g. #ai rust';
    const visibleCount = visibleCatalogue({ ...state, catalogueQuery: value }).length;
    const total = Array.isArray(state.catalogue) ? state.catalogue.length : 0;
    info = `${visibleCount} of ${total} ${total === 1 ? 'package' : 'packages'} match`;
    infoColor = THEME.blue;
  } else if (prompt.type === 'add') {
    title = 'Add a repository';
    hint = 'Enter owner/repo or a GitHub URL (e.g. microsoft/vscode).';
    placeholder = 'owner/repo';
    if (prompt.error) {
      info = prompt.error;
      infoColor = THEME.red;
    }
  } else if (prompt.type === 'topic') {
    title = 'Search GitHub by topic tag';
    hint = 'Type a topic tag, e.g. ai, cli or react. Enter searches github.com/topics.';
    placeholder = 'ai';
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
        width={66}
        maxWidth="92%"
        padding={1}
        gap={1}
        border
        borderStyle="rounded"
        borderColor={THEME.blue}
        backgroundColor={THEME.surface}
        title={` ${title} `}
      >
        <text fg={THEME.muted}>{hint}</text>

        <box border borderStyle="rounded" borderColor={THEME.borderFocus} paddingX={1}>
          <input
            focused
            value={value}
            placeholder={placeholder}
            width="100%"
            onInput={onChange}
            onSubmit={onSubmit}
          />
        </box>

        {info ? <text fg={infoColor}>{info}</text> : null}

        <box flexDirection="row" gap={2}>
          <box paddingX={2} backgroundColor={THEME.green} onMouseDown={() => onSubmit(value)}>
            <text fg={THEME.onAccent}>
              <strong>Enter · Submit</strong>
            </text>
          </box>
          <box paddingX={2} backgroundColor={THEME.surfaceAlt} onMouseDown={onCancel}>
            <text fg={THEME.muted}>Esc · Cancel</text>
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
      ['p', 'Cycle preview layout: Split -> Full-screen README -> List only'],
      ['Space', 'Toggle focus between Repository List and README Preview'],
      ['i', 'Cycle image protocol: auto -> blocks -> off (Kitty/Sixel/Blocks)'],
      ['c', 'Copy selected repository URL to clipboard (OSC-52)'],
    ],
  },
  {
    header: 'Trending & Topics',
    rows: [
      ['↑/k, ↓/j', 'Move between repositories'],
      ['←/h, →/l, PgUp/Dn', 'Page navigation (moving past the end loads more)'],
      ['1 / 2 / 3 / t', 'Switch Daily / Weekly / Monthly period'],
      ['Enter', 'Open selected repository in Little Zen (or default browser)'],
      ['d', 'Download selected repository into ~/Projects/github'],
      ['s', 'Search GitHub repositories by topic tag'],
      ['r', 'Force refresh current list'],
    ],
  },
  {
    header: 'Catalogue & Downloads',
    rows: [
      ['Tab / Shift+Tab', 'Cycle Trending, Catalogue and Downloads tabs'],
      ['Shift+D', 'Jump directly to Downloads queue'],
      ['Enter / o', 'Open cloned folder in Explorer / Finder / file manager'],
      ['u / t / x', 'Update (git pull), edit tags, or remove package'],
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
        height="84%"
        border
        borderStyle="rounded"
        borderColor={THEME.green}
        backgroundColor={THEME.surface}
        title=" Keys & Mouse — OpenTUI Prototype (? or Esc to close) "
      >
        <scrollbox flexGrow={1} padding={1} scrollY focused>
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
                    <text fg={THEME.text}>{desc}</text>
                  </box>
                ))}
              </box>
            ))}
          </box>
        </scrollbox>

        <box
          flexDirection="row"
          justifyContent="flex-end"
          paddingX={1}
          border={['top']}
          borderColor={THEME.border}
        >
          <box paddingX={2} backgroundColor={THEME.green} onMouseDown={onClose}>
            <text fg={THEME.onAccent}>
              <strong>Close (? / Esc)</strong>
            </text>
          </box>
        </box>
      </box>
    </box>
  );
}
