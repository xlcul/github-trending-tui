import React from 'react';
import {
  PERIODS,
  PERIOD_META,
  TOPIC_SORTS,
  TOPIC_SORT_META,
  DEFAULT_TOPIC_SORT,
} from '../trending.js';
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
  topic: { active?: boolean; slug?: string; sort?: string } | null;
  catalogueQuery: string;
  catalogueSort: string;
  catalogueTab: 'downloaded' | 'starred';
  downloadedCount: number;
  starredCount: number;
  activeJobCount: number;
  width: number;
  onSelectView: (view: 'trending' | 'catalogue' | 'downloads') => void;
  onSelectPeriod: (period: 'daily' | 'weekly' | 'monthly') => void;
  onSelectTopicSort: (sort: 'rising' | 'active' | 'stars') => void;
  onSelectCatalogueTab: (tab: 'downloaded' | 'starred') => void;
  onClearTopic: () => void;
}

export function Header({
  view,
  period,
  topic,
  catalogueQuery,
  catalogueSort,
  catalogueTab,
  downloadedCount,
  starredCount,
  activeJobCount,
  width,
  onSelectView,
  onSelectPeriod,
  onSelectTopicSort,
  onSelectCatalogueTab,
  onClearTopic,
}: HeaderProps) {
  const compact = width < 102;
  const topicActive = view === 'trending' && Boolean(topic?.active);
  const topicSort = topic?.sort || DEFAULT_TOPIC_SORT;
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

      {/* Right: Period pills / Topic chip + sort pills / Catalogue Downloaded|Starred + sort */}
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
          <box flexDirection="row" alignItems="center" gap={1}>
            <box
              paddingX={1}
              backgroundColor={THEME.blueSoft}
              onMouseDown={onClearTopic}
            >
              <text fg={THEME.blue}>
                <strong>#{topic?.slug}</strong>
                <span fg={THEME.muted}> ×</span>
              </text>
            </box>

            <box flexDirection="row" gap={0} backgroundColor={THEME.bg}>
              {TOPIC_SORTS.map((id: string) => {
                const active = id === topicSort;
                const label = TOPIC_SORT_META[id as keyof typeof TOPIC_SORT_META]?.label ?? id;
                return (
                  <box
                    key={id}
                    paddingX={1}
                    backgroundColor={active ? THEME.greenSoft : undefined}
                    onMouseDown={() => onSelectTopicSort(id as 'rising' | 'active' | 'stars')}
                  >
                    <text fg={active ? THEME.green : THEME.subtle}>
                      {active ? <strong>{label}</strong> : label}
                    </text>
                  </box>
                );
              })}
            </box>
          </box>
        )}

        {view === 'catalogue' && (
          <box flexDirection="row" alignItems="center" gap={1}>
            <box flexDirection="row" gap={0} backgroundColor={THEME.bg}>
              <box
                paddingX={1}
                backgroundColor={catalogueTab === 'downloaded' ? THEME.purpleSoft : undefined}
                onMouseDown={() => onSelectCatalogueTab('downloaded')}
              >
                <text fg={catalogueTab === 'downloaded' ? THEME.purple : THEME.subtle}>
                  {catalogueTab === 'downloaded' ? (
                    <strong>Downloaded ({downloadedCount})</strong>
                  ) : (
                    `Downloaded (${downloadedCount})`
                  )}
                </text>
              </box>
              <box
                paddingX={1}
                backgroundColor={catalogueTab === 'starred' ? THEME.surfaceAlt : undefined}
                onMouseDown={() => onSelectCatalogueTab('starred')}
              >
                <text fg={catalogueTab === 'starred' ? THEME.yellow : THEME.subtle}>
                  {catalogueTab === 'starred' ? (
                    <strong>★ Starred ({starredCount})</strong>
                  ) : (
                    `★ Starred (${starredCount})`
                  )}
                </text>
              </box>
            </box>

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
