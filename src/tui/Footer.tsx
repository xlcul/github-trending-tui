import React from 'react';
import { THEME, SPINNER_FRAMES, type FocusPane, type ImageProtocolSetting } from './theme.ts';
import { formatClock } from '../ui.js';

export interface FooterProps {
  view: string;
  focusPane: FocusPane;
  browser: string;
  status: { text?: string; tone?: string } | null;
  loadingLabel: string;
  errorLabel: string;
  activeJobLabel: string;
  rightSummary: string;
  fetchedAt: number | null;
  spinnerFrame: number;
  imageProtocol: ImageProtocolSetting;
  showPreview: boolean;
  onToggleHelp: () => void;
}

export function Footer({
  view,
  focusPane,
  browser,
  status,
  loadingLabel,
  errorLabel,
  activeJobLabel,
  rightSummary,
  fetchedAt,
  spinnerFrame,
  imageProtocol,
  showPreview,
  onToggleHelp,
}: FooterProps) {
  const spinner = SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length];
  const openLabel = browser === 'zen' ? 'Little Zen' : 'open';

  let leftContent: React.ReactNode;
  if (status?.text) {
    const toneColor =
      status.tone === 'error'
        ? THEME.red
        : status.tone === 'success'
          ? THEME.green
          : THEME.blue;
    leftContent = (
      <text fg={toneColor}>
        <strong>{status.text}</strong>
      </text>
    );
  } else if (loadingLabel) {
    leftContent = (
      <text fg={THEME.blue}>
        {spinner} {loadingLabel}
      </text>
    );
  } else if (errorLabel) {
    leftContent = <text fg={THEME.red}>▲ {errorLabel}</text>;
  } else if (activeJobLabel && view !== 'downloads') {
    leftContent = (
      <text fg={THEME.blue}>
        {spinner} {activeJobLabel} · D downloads
      </text>
    );
  } else if (focusPane === 'readme' && showPreview) {
    leftContent = (
      <text fg={THEME.muted}>
        <strong fg={THEME.text}>↑↓/Wheel</strong> scroll ·{' '}
        <strong fg={THEME.text}>Space/Tab</strong> list ·{' '}
        <strong fg={THEME.text}>p</strong> layout ·{' '}
        <strong fg={THEME.text}>i</strong> images ({imageProtocol}) ·{' '}
        <strong fg={THEME.text}>c</strong> copy ·{' '}
        <strong fg={THEME.text}>?</strong> help
      </text>
    );
  } else if (view === 'catalogue') {
    leftContent = (
      <text fg={THEME.muted}>
        <strong fg={THEME.text}>↑↓</strong> move ·{' '}
        <strong fg={THEME.text}>Enter</strong> folder ·{' '}
        <strong fg={THEME.text}>u</strong> update ·{' '}
        <strong fg={THEME.text}>/</strong> filter ·{' '}
        <strong fg={THEME.text}>t</strong> tags ·{' '}
        <strong fg={THEME.text}>p</strong> preview ·{' '}
        <strong fg={THEME.text}>?</strong> help
      </text>
    );
  } else if (view === 'downloads') {
    leftContent = (
      <text fg={THEME.muted}>
        <strong fg={THEME.text}>↑↓</strong> move ·{' '}
        <strong fg={THEME.text}>x</strong> cancel ·{' '}
        <strong fg={THEME.text}>Enter</strong> folder ·{' '}
        <strong fg={THEME.text}>Tab</strong> tabs ·{' '}
        <strong fg={THEME.text}>?</strong> help ·{' '}
        <strong fg={THEME.text}>q</strong> quit
      </text>
    );
  } else {
    leftContent = (
      <text fg={THEME.muted}>
        <strong fg={THEME.text}>↑↓/Wheel</strong> move ·{' '}
        <strong fg={THEME.text}>Enter</strong> {openLabel} ·{' '}
        <strong fg={THEME.text}>d</strong> download ·{' '}
        <strong fg={THEME.text}>p</strong> preview ·{' '}
        <strong fg={THEME.text}>s</strong> topic ·{' '}
        <strong fg={THEME.text}>c</strong> copy ·{' '}
        <strong fg={THEME.text}>?</strong> help
      </text>
    );
  }

  const clock = fetchedAt != null ? ` · ${formatClock(fetchedAt)}` : '';

  return (
    <box
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      paddingX={1}
      backgroundColor={THEME.surface}
      border={['top']}
      borderColor={THEME.border}
    >
      <box flexGrow={1} flexShrink={1} overflow="hidden">
        {leftContent}
      </box>

      <box flexDirection="row" gap={1} flexShrink={0} onMouseDown={onToggleHelp}>
        <text fg={THEME.muted}>
          {rightSummary}
          {clock}
        </text>
      </box>
    </box>
  );
}
