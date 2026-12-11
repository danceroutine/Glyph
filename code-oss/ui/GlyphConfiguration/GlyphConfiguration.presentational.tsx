import { useEffect, useRef, useState } from 'preact/hooks';
import { Blocks, Bot, Cable, FileText, ListChecks, Search, Sparkles, Terminal } from 'lucide-preact';
import type { GlyphConfigurationView } from '#src/desktop/workbench/GlyphConfigurationView.js';
import { css, tokens } from '#code-oss/ui/design-system/index.ts';
import { GlyphAgentInstructions } from '#code-oss/ui/GlyphAgentInstructions/GlyphAgentInstructions.presentational.tsx';
import { GlyphSkills } from '#code-oss/ui/GlyphSkills/GlyphSkills.presentational.tsx';
import { GlyphMcpConfiguration, type GlyphMcpServerPreview } from './GlyphMcpConfiguration.presentational.tsx';
import { GlyphConfigurationPreview } from './GlyphConfigurationPreview.presentational.tsx';
import { configurationStyles } from './configurationStyles.ts';

const sectionOrder = ['mcp', 'skills', 'rules', 'subagents', 'commands', 'hooks', 'plugins'] as const;

const sections = {
  mcp: { title: 'MCP Servers', icon: Cable },
  skills: { title: 'Skills', icon: Sparkles },
  rules: { title: 'Rules', icon: FileText },
  subagents: { title: 'Subagents', icon: Bot },
  commands: { title: 'Commands', icon: Terminal },
  hooks: { title: 'Hooks', icon: ListChecks },
  plugins: { title: 'Plugins', icon: Blocks },
} satisfies Record<(typeof sectionOrder)[number], { title: string; icon: typeof Cable }>;

export type GlyphConfigurationSection = (typeof sectionOrder)[number];
export type GlyphConfigurationScope = 'all' | 'user' | 'project';

const styles = {
  root: css({
    height: '100%',
    boxSizing: 'border-box',
    containerType: 'inline-size',
    color: tokens.text.primary,
    background: tokens.surface.canvas,
  }),
  frame: css({
    display: 'grid',
    height: '100%',
    gridTemplateColumns: '176px minmax(0, 1fr)',
    '@container (max-width: 560px)': {
      gridTemplateColumns: 'minmax(0, 1fr)',
      gridTemplateRows: 'auto minmax(0, 1fr)',
    },
  }),
  rail: css({
    background: tokens.surface.pane,
    borderInlineEnd: tokens.border.default,
    padding: '22px 10px',
    minHeight: 0,
    overflow: 'auto',
    '@container (max-width: 560px)': {
      padding: '12px',
      borderInlineEnd: 0,
      borderBottom: tokens.border.default,
    },
  }),
  title: css({ fontSize: 14, margin: '0 8px 16px', fontWeight: tokens.font.weight.semibold }),
  nav: css({
    display: 'grid',
    gap: 3,
    '@container (max-width: 560px)': { display: 'flex', flexWrap: 'wrap' },
  }),
  navButton: css({
    display: 'flex',
    alignItems: 'center',
    gap: 9,
    padding: '7px 8px',
    border: 0,
    borderRadius: tokens.list.radius,
    background: 'transparent',
    color: tokens.text.muted,
    font: 'inherit',
    textAlign: 'start',
    cursor: 'pointer',
    '&:hover': { background: tokens.list.hoverBackground, color: tokens.text.primary },
    '&[aria-current=true]': { background: tokens.list.selected.background, color: tokens.list.selected.foreground },
    '&:focus-visible': { outline: tokens.focus.ring, outlineOffset: tokens.focus.inset },
  }),
  viewport: css({ overflow: 'auto', minHeight: 0 }),
  content: css({
    maxWidth: 900,
    margin: '0 auto',
    padding: '28px clamp(16px, 4cqw, 44px) 40px',
    boxSizing: 'border-box',
  }),
  toolbar: css({ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 28 }),
  searchbox: css({
    position: 'relative',
    flex: '1 0 180px',
    '& svg': { position: 'absolute', top: 8, left: 10, pointerEvents: 'none', color: tokens.text.muted },
    '& input': { width: '100%', paddingInlineStart: 34 },
  }),
  error: css({ color: tokens.text.error }),
};

export interface GlyphConfigurationProps {
  readonly view: GlyphConfigurationView;
  readonly initialSection?: GlyphConfigurationSection;
  readonly mcpServers?: readonly GlyphMcpServerPreview[];
}

/** Workbench configuration navigation. Catalog edits are delegated to the supplied workbench actions. */
export function GlyphConfiguration({ view, initialSection = 'mcp', mcpServers }: GlyphConfigurationProps) {
  const [section, setSection] = useState(initialSection);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<GlyphConfigurationScope>('all');
  const [refreshError, setRefreshError] = useState('');
  const refresh = useRef(view.refreshCatalog);
  refresh.current = view.refreshCatalog;

  useEffect(() => {
    if (section !== 'skills' && section !== 'rules') return;
    let active = true;
    void refresh.current?.(section).catch((error: unknown) => {
      if (active) setRefreshError(error instanceof Error ? error.message : 'The catalog could not be refreshed.');
    });
    return () => {
      active = false;
    };
  }, [section]);

  return (
    <div class={styles.root}>
      <div class={styles.frame}>
        <aside class={styles.rail}>
          <h1 class={styles.title}>Glyph Configuration</h1>
          <nav class={styles.nav} aria-label="Configuration sections">
            {sectionOrder.map(id => {
              const { title, icon: Icon } = sections[id];
              return (
                <button
                  type="button"
                  key={id}
                  class={styles.navButton}
                  aria-current={section === id ? 'true' : undefined}
                  onClick={() => {
                    if (id !== section) {
                      setRefreshError('');
                      setSection(id);
                    }
                  }}
                >
                  <Icon size={16} aria-hidden="true" />
                  {title}
                </button>
              );
            })}
          </nav>
        </aside>
        <div class={styles.viewport} key={section}>
          <div class={styles.content}>
            <div class={styles.toolbar}>
              <div class={styles.searchbox}>
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search configuration"
                  placeholder={
                    section === 'mcp' ? 'Search MCP servers' : `Search ${sections[section].title.toLowerCase()}`
                  }
                  class={configurationStyles.control}
                  value={query}
                  onInput={event => {
                    setQuery(event.currentTarget.value);
                  }}
                />
              </div>
              <select
                aria-label="Filter by scope"
                class={configurationStyles.control}
                value={scope}
                onChange={event => {
                  const next = event.currentTarget.value;
                  if (next === 'user' || next === 'project' || next === 'all') setScope(next);
                }}
              >
                <option value="all">All scopes</option>
                <option value="user">User</option>
                <option value="project">Workspace</option>
              </select>
            </div>
            {refreshError && (
              <p role="alert" class={styles.error}>
                {refreshError}
              </p>
            )}
            {section === 'skills' ? (
              <GlyphSkills
                skills={view.skills.filter(skill => scope === 'all' || skill.origin.scope === scope)}
                query={query}
                edit={view.openSkill}
                embedded
                {...(view.skillManagement && { management: view.skillManagement })}
              />
            ) : section === 'rules' ? (
              <GlyphAgentInstructions
                sources={view.sources.filter(source => scope === 'all' || instructionScope(source) === scope)}
                query={query}
                openSource={view.openSource}
                embedded
                readOnly={!view.ruleManagement}
                {...(scope !== 'project' && view.ruleManagement)}
              />
            ) : section === 'mcp' ? (
              <GlyphMcpConfiguration servers={mcpServers ?? []} query={query} scope={scope} />
            ) : (
              <GlyphConfigurationPreview section={section} scope={scope} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function instructionScope(source: GlyphConfigurationView['sources'][number]): 'user' | 'project' {
  return source.kind === 'glyph_user_rule' ? 'user' : 'project';
}
