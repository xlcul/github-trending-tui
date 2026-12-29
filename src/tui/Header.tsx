import React from 'react';
import { PERIODS, PERIOD_META } from '../trending.js';
import { catalogueSortLabel } from '../state.js';
import { THEME } from './theme.ts';

const VIEW_TABS = [
  { id: 'trending', label: 'Trending' },
  { id: 'catalogue', label: 'Catalogue' },
  { id: 'downloads', label: 'Downloads' },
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
  const compact = width < 92;
  const topicActive = view === 'trending' && Boolean(topic?.active);
  const query = String(catalogueQuery ?? '').trim();

  return (
    <box
      flexDirection={compact ? 'column' : 'row'}
      justifyContent="space-between"
      alignItems={compact ? 'stretch' : 'center'}
      paddingX={1}
      backgroundColor={THEME.surface}
      border={['bottom']}
      borderColor={THEME.border}
    >
      {/* Left: Brand + View Tabs */}
      <box flexDirection="row" alignItems="center" gap={2}>
        <text fg={THEME.text}>
          <span fg={THEME.green}>◆ </span>
          <strong>GitHub Trending</strong>
        </text>

        <box flexDirection="row" gap={1}>
          {VIEW_TABS.map((tab) => {
            const active = view === tab.id;
            const suffix = tab.id === 'downloads' && activeJobCount > 0 ? ` (${activeJobCount})` : '';
            return (
              <box
                key={tab.id}
                paddingX={1}
                backgroundColor={active ? THEME.green : undefined}
                onMouseDown={() => onSelectView(tab.id)}
              >
                <text fg={active ? THEME.onAccent : THEME.muted}>
                  {active ? <strong>{tab.label + suffix}</strong> : tab.label + suffix}
                </text>
              </box>
            );
          })}
        </box>
      </box>

      {/* Right: Period pills / Topic chip / Catalogue filter chip */}
      <box flexDirection="row" alignItems="center" gap={1} justifyContent="flex-end">
        {view === 'trending' && !topicActive && (
          <box flexDirection="row" gap={1}>
            {PERIODS.map((id: string) => {
              const active = id === period;
              const label = PERIOD_META[id as keyof typeof PERIOD_META]?.label ?? id;
              return (
                <box
                  key={id}
                  paddingX={1}
                  backgroundColor={active ? THEME.blue : undefined}
                  onMouseDown={() => onSelectPeriod(id as 'daily' | 'weekly' | 'monthly')}
                >
                  <text fg={active ? THEME.onAccent : THEME.muted}>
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
            backgroundColor={THEME.surfaceAlt}
            onMouseDown={onClearTopic}
          >
            <text fg={THEME.blue}>
              <strong>topic #{topic?.slug}</strong>
              <span fg={THEME.muted}> [× Esc]</span>
            </text>
          </box>
        )}

        {view === 'catalogue' && (
          <box flexDirection="row" gap={1}>
            {query ? (
              <text fg={THEME.blue}>
                <strong>filter &quot;{query}&quot;</strong>
              </text>
            ) : null}
            <text fg={THEME.yellow}>sort {catalogueSortLabel(catalogueSort)}</text>
          </box>
        )}
      </box>
    </box>
  );
}
