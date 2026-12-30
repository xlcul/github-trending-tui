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

  // OpenCode-style mode badge on the far left
  const modeBadge =
    focusPane === 'readme' && showPreview
      ? { label: 'README', fg: THEME.blue, bg: THEME.blueSoft }
      : view === 'catalogue'
        ? { label: 'CATALOGUE', fg: THEME.purple, bg: THEME.purpleSoft }
        : view === 'downloads'
          ? { label: 'QUEUE', fg: THEME.yellow, bg: THEME.surfaceAlt }
          : { label: 'TRENDING', fg: THEME.green, bg: THEME.greenSoft };

  let centerContent: React.ReactNode;
  if (status?.text) {
    const toneColor =
      status.tone === 'error'
        ? THEME.red
        : status.tone === 'success'
          ? THEME.green
          : THEME.blue;
    centerContent = (
      <text fg={toneColor}>
        <strong>{status.text}</strong>
      </text>
    );
  } else if (loadingLabel) {
    centerContent = (
      <text fg={THEME.blue}>
        {spinner} {loadingLabel}
      </text>
    );
  } else if (errorLabel) {
    centerContent = <text fg={THEME.red}>▲ {errorLabel}</text>;
  } else if (activeJobLabel && view !== 'downloads') {
    centerContent = (
      <text fg={THEME.blue}>
        {spinner} {activeJobLabel} <span fg={THEME.subtle}>·</span>{' '}
        <strong fg={THEME.textSoft}>Tab</strong> <span fg={THEME.muted}>queue</span>
      </text>
    );
  } else if (focusPane === 'readme' && showPreview) {
    centerContent = (
      <text fg={THEME.muted}>
        <strong fg={THEME.textSoft}>↑↓/wheel</strong> scroll  {' '}
        <strong fg={THEME.textSoft}>space</strong> list  {' '}
        <strong fg={THEME.textSoft}>p</strong> layout  {' '}
        <strong fg={THEME.textSoft}>i</strong> img:{imageProtocol}  {' '}
        <strong fg={THEME.textSoft}>c</strong> copy  {' '}
        <strong fg={THEME.textSoft}>?</strong> help
      </text>
    );
  } else if (view === 'catalogue') {
    centerContent = (
      <text fg={THEME.muted}>
        <strong fg={THEME.textSoft}>1/2</strong> list  {' '}
        <strong fg={THEME.textSoft}>⏎</strong> open  {' '}
        <strong fg={THEME.textSoft}>d</strong> clone  {' '}
        <strong fg={THEME.textSoft}>/</strong> filter  {' '}
        <strong fg={THEME.textSoft}>t</strong> tags  {' '}
        <strong fg={THEME.textSoft}>x</strong> remove  {' '}
        <strong fg={THEME.textSoft}>?</strong> help
      </text>
    );
  } else if (view === 'downloads') {
    centerContent = (
      <text fg={THEME.muted}>
        <strong fg={THEME.textSoft}>↑↓</strong> move  {' '}
        <strong fg={THEME.textSoft}>x</strong> cancel  {' '}
        <strong fg={THEME.textSoft}>⏎</strong> folder  {' '}
        <strong fg={THEME.textSoft}>tab</strong> views  {' '}
        <strong fg={THEME.textSoft}>?</strong> help  {' '}
        <strong fg={THEME.textSoft}>q</strong> quit
      </text>
    );
  } else {
    centerContent = (
      <text fg={THEME.muted}>
        <strong fg={THEME.textSoft}>↑↓/wheel</strong> move  {' '}
        <strong fg={THEME.textSoft}>⏎</strong> {openLabel}  {' '}
        <strong fg={THEME.textSoft}>s</strong> star  {' '}
        <strong fg={THEME.textSoft}>d</strong> clone  {' '}
        <strong fg={THEME.textSoft}>Ctrl+D</strong> url  {' '}
        <strong fg={THEME.textSoft}>/</strong> topic  {' '}
        <strong fg={THEME.textSoft}>p</strong> layout  {' '}
        <strong fg={THEME.textSoft}>?</strong> help
      </text>
    );
  }

  const clock = fetchedAt != null ? ` · ${formatClock(fetchedAt)}` : '';

  return (
    <box
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      flexShrink={0}
      height={2}
      paddingX={2}
      gap={2}
      backgroundColor={THEME.panel}
      border={['top']}
      borderColor={THEME.border}
    >
      <box flexDirection="row" alignItems="center" gap={2} flexGrow={1} flexShrink={1} overflow="hidden">
        <box paddingX={1} backgroundColor={modeBadge.bg} flexShrink={0}>
          <text fg={modeBadge.fg}>
            <strong>{modeBadge.label}</strong>
          </text>
        </box>
        {centerContent}
      </box>

      <box flexDirection="row" gap={1} flexShrink={0} onMouseDown={onToggleHelp}>
        <text fg={THEME.subtle}>
          {rightSummary}
          {clock}
        </text>
      </box>
    </box>
  );
}
