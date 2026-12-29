import React from 'react';
import { PERIODS, PERIOD_META } from '../trending.js';
import { catalogueSortLabel } from '../state.js';
import { THEME } from './theme.ts';

const VIEW_TABS = [
  { id: 'trending', label: 'Trending', icon: '✦' },
  { id: 'catalogue', label: 'Catalogue', icon: '◈' },
  { id: 'downloads', label: 'Downloads', icon: '↓' },
] as const;

export interface HeaderProps {
  view: string;
  period: string;
  topic: { active?: boolean; slug?: string } | null;
  catalogueQuery: string;
  catalogueSort: string;
  activeJobCount: number;
  width: number;
  onSelectView: (view: 'trending' | 'catalogue' | 'downloads') => void;
  onSelectPeriod: (period: 'daily' | 'weekly' | 'monthly') => void;
  onClearTopic: () => void;
}

export function Header({
  view,
  period,
  topic,
  catalogueQuery,
  catalogueSort,
  activeJobCount,
  width,
  onSelectView,
  onSelectPeriod,
  onClearTopic,
}: HeaderProps) {
  const compact = width < 96;
  const topicActive = view === 'trending' && Boolean(topic?.active);
  const query = String(catalogueQuery ?? '').trim();

  return (
    <box
      flexDirection={compact ? 'column' : 'row'}
      justifyContent="space-between"
      alignItems={compact ? 'stretch' : 'center'}
      flexShrink={0}
      paddingX={2}
      paddingY={0}
      height={compact ? 3 : 2}
      backgroundColor={THEME.panel}
      border={['bottom']}
      borderColor={THEME.border}
    >
      {/* Left: Brand mark + segmented view tabs */}
      <box flexDirection="row" alignItems="center" gap={2}>
        <text fg={THEME.text}>
          <span fg={THEME.green}>◆ </span>
          <strong>ghtrend</strong>
        </text>

        <text fg={THEME.border}>│</text>

        <box flexDirection="row" gap={1}>
          {VIEW_TABS.map((tab) => {
            const active = view === tab.id;
            const badge =
              tab.id === 'downloads' && activeJobCount > 0 ? ` ${activeJobCount}` : '';
            return (
              <box
                key={tab.id}
                paddingX={1}
                backgroundColor={active ? THEME.blueSoft : undefined}
                onMouseDown={() => onSelectView(tab.id)}
              >
                <text fg={active ? THEME.blue : THEME.muted}>
                  <span fg={active ? THEME.blue : THEME.subtle}>{tab.icon} </span>
                  {active ? <strong>{tab.label + badge}</strong> : tab.label + badge}
                </text>
              </box>
            );
          })}
        </box>
      </box>

      {/* Right: Period segmented control / Topic pill / Catalogue filter & sort */}
      <box flexDirection="row" alignItems="center" gap={1} justifyContent="flex-end">
        {view === 'trending' && !topicActive && (
          <box flexDirection="row" gap={0} backgroundColor={THEME.bg}>
            {PERIODS.map((id: string) => {
              const active = id === period;
              const label = PERIOD_META[id as keyof typeof PERIOD_META]?.label ?? id;
              return (
                <box
                  key={id}
                  paddingX={1}
                  backgroundColor={active ? THEME.greenSoft : undefined}
                  onMouseDown={() => onSelectPeriod(id as 'daily' | 'weekly' | 'monthly')}
                >
                  <text fg={active ? THEME.green : THEME.subtle}>
                    {active ? <strong>{label}</strong> : label}
                  </text>
                </box>
              );
            })}
          </box>
        )}

        {topicActive && (
          <box
            flexDirection="row"
            gap={1}
            paddingX={1}
            backgroundColor={THEME.blueSoft}
            onMouseDown={onClearTopic}
          >
            <text fg={THEME.blue}>
              <strong>#{topic?.slug}</strong>
              <span fg={THEME.muted}> ×</span>
            </text>
          </box>
        )}

        {view === 'catalogue' && (
          <box flexDirection="row" gap={1}>
            {query ? (
              <box paddingX={1} backgroundColor={THEME.blueSoft}>
                <text fg={THEME.blue}>
                  <strong>/{query}</strong>
                </text>
              </box>
            ) : null}
            <box paddingX={1} backgroundColor={THEME.surface}>
              <text fg={THEME.muted}>
                sort <span fg={THEME.yellow}>{catalogueSortLabel(catalogueSort)}</span>
              </text>
            </box>
          </box>
        )}
      </box>
    </box>
  );
}
