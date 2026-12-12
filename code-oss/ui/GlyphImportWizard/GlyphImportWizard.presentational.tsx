import type { RefObject } from 'preact';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  FolderSearch,
  Plug,
  Settings2,
  X,
  Zap,
  Keyboard,
  Blocks,
  FileCode2,
  UserRound,
} from 'lucide-preact';
import { Button, ButtonAppearance, ButtonVariant } from '#code-oss/ui/Button/Button.tsx';
import { atoms, css, tokens } from '#code-oss/ui/design-system/index.ts';
import type {
  GlyphImportApp,
  GlyphImportItem,
  GlyphImportResult,
  GlyphImportSource,
} from '#src/desktop/workbench/GlyphImportWizard.js';
import claudeIcon from './icons/claude.png';
import codexIcon from './icons/codex.png';
import copilotIcon from './icons/copilot.png';
import cursorIcon from './icons/cursor.png';
import vscodeIcon from './icons/vscode.png';

const styles = {
  dialog: css({
    boxSizing: 'border-box',
    position: 'fixed',
    inset: 0,
    margin: 'auto',
    zIndex: 2200,
    width: 'min(680px, calc(100vw - 32px))',
    maxHeight: 'calc(100dvh - 48px)',
    padding: 0,
    border: tokens.border.default,
    borderRadius: atoms.radius.lg,
    background: tokens.surface.pane,
    color: tokens.text.primary,
    boxShadow: '0 24px 80px #0007',
    '&::backdrop': { background: 'rgb(0 0 0 / 48%)' },
  }),
  panel: css({ display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr) auto', maxHeight: 'inherit' }),
  header: css({ padding: '22px 26px 17px', borderBottom: tokens.border.default, display: 'grid', gap: 8 }),
  top: css({ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }),
  steps: css({
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 1fr)',
    gap: 5,
    width: 156,
    maxWidth: '100%',
    margin: 0,
    padding: 0,
    listStyle: 'none',
    color: tokens.text.muted,
    fontSize: 11,
  }),
  step: css({
    display: 'grid',
    gap: 5,
    textAlign: 'center',
    '&::before': {
      content: '""',
      height: 4,
      borderRadius: atoms.radius.xs,
      background: tokens.border.color,
    },
    '&[data-complete]::before': { background: tokens.progress.foreground, opacity: 0.65 },
    '&[aria-current]': {
      color: tokens.text.primary,
      fontWeight: tokens.font.weight.semibold,
      '&::before': { background: tokens.progress.foreground },
    },
  }),
  title: css({
    margin: 0,
    fontSize: 24,
    lineHeight: 1.2,
    fontWeight: tokens.font.weight.semibold,
    '&:focus': { outline: 'none' },
  }),
  muted: css({ color: tokens.text.muted, margin: 0, lineHeight: 1.45 }),
  body: css({ overflowY: 'auto' }),
  heading: css({
    fontSize: 13,
    fontWeight: tokens.font.weight.semibold,
    margin: 0,
    padding: '12px 26px 5px',
  }),
  group: css({ margin: 0, padding: 0, listStyle: 'none' }),
  row: css({ '& + &': { borderTop: tokens.border.default } }),
  rowContent: css({
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    padding: '10px 26px',
    minWidth: 0,
    '& > svg': { flexShrink: 0 },
  }),
  sourceIcon: css({ flexShrink: 0, display: 'block', objectFit: 'contain', borderRadius: atoms.radius.xs }),
  interactive: css({
    cursor: 'pointer',
    '&:not(:has(input:disabled)):hover': { background: tokens.list.hoverBackground },
    '&:has(input:disabled)': { cursor: 'default' },
    '& input': {
      margin: 0,
      flexShrink: 0,
      accentColor: tokens.focus.color,
    },
    '& input:focus-visible': { outline: tokens.focus.ring, outlineOffset: 2 },
  }),
  rowText: css({ flex: 1, minWidth: 0, display: 'grid', gap: 2, overflowWrap: 'anywhere' }),
  count: css({ fontSize: 12, color: tokens.text.muted }),
  notice: css({
    display: 'flex',
    alignItems: 'flex-start',
    gap: 8,
    margin: 0,
    padding: '10px 26px',
    color: tokens.text.muted,
    lineHeight: 1.45,
    '& svg': { flexShrink: 0, marginTop: 1 },
  }),
  empty: css({
    boxSizing: 'border-box',
    minHeight: 170,
    padding: '16px 26px',
    display: 'grid',
    placeContent: 'center',
    justifyItems: 'center',
    textAlign: 'center',
    gap: 12,
  }),
  footer: css({
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '12px 16px',
    padding: '14px 26px',
    borderTop: tokens.border.default,
  }),
  footerActions: css({ display: 'flex', flexWrap: 'wrap', justifyContent: 'end', gap: 8, marginInlineStart: 'auto' }),
};

const appIcons = {
  vscode: vscodeIcon,
  'vscode-insiders': vscodeIcon,
  copilot: copilotIcon,
  claude: claudeIcon,
  codex: codexIcon,
  cursor: cursorIcon,
} satisfies Record<GlyphImportApp, string>;

const kinds = {
  settings: ['Editor settings', Settings2],
  keybindings: ['Keybindings', Keyboard],
  mcp: ['MCP server', Plug],
  skill: ['Skill', Zap],
  extension: ['Extension', Blocks],
  snippet: ['Snippet file', FileCode2],
  profile: ['Profile', UserRound],
} as const;

const steps = ['Sources', 'Review', 'Complete'] as const;

type GlyphImportWizardView =
  | { readonly phase: 'scanning' | 'scan-error' }
  | {
      readonly phase: 'sources';
      readonly sources: readonly GlyphImportSource[];
      readonly selected: ReadonlySet<string>;
    }
  | {
      readonly phase: 'review';
      readonly sources: readonly GlyphImportSource[];
      readonly selected: ReadonlySet<string>;
      readonly busy: boolean;
    }
  | { readonly phase: 'complete'; readonly results: readonly GlyphImportResult[] };

interface Props {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly heading: RefObject<HTMLHeadingElement | null>;
  readonly view: GlyphImportWizardView;
  readonly close: () => void;
  readonly retry: () => void;
  readonly toggle: (id: string) => void;
  readonly next: () => void;
  readonly back: () => void;
}

export function GlyphImportWizard({ dialog, heading, view, close, retry, toggle, next, back }: Props) {
  const step = view.phase === 'review' ? 1 : view.phase === 'complete' ? 2 : 0;
  const busy = view.phase === 'review' && view.busy;
  const selectedCount = 'selected' in view ? view.selected.size : 0;
  const title = ['Import your setup to Glyph', 'Review what to import', 'Import complete'][step];
  const description = [
    'Choose which apps to import settings and tools from.',
    'Choose what to copy. Named profiles stay separate, and existing entries take priority.',
    'Your selections have been processed. Review the results below.',
  ][step];

  return (
    <dialog
      ref={dialog}
      class={styles.dialog}
      aria-labelledby="glyph-import-title"
      aria-describedby="glyph-import-description"
      onCancel={event => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <div class={styles.panel}>
        <header class={styles.header}>
          <div class={styles.top}>
            <h1 id="glyph-import-title" class={styles.title} tabIndex={-1} ref={heading}>
              {title}
            </h1>
            <Button
              appearance={ButtonAppearance.BORDERLESS_GHOST}
              aria-label="Close import wizard"
              disabled={busy}
              onClick={close}
            >
              <X size={17} aria-hidden="true" />
            </Button>
          </div>
          <p id="glyph-import-description" class={styles.muted}>
            {description}
          </p>
        </header>
        <div class={styles.body} aria-busy={busy || view.phase === 'scanning'}>
          {view.phase === 'scanning' && (
            <div class={styles.empty} role="status">
              <FolderSearch size={24} aria-hidden="true" />
              Checking installed apps and user configuration…
            </div>
          )}
          {view.phase === 'scan-error' && (
            <div class={styles.empty} role="alert">
              <CircleAlert size={24} aria-hidden="true" />
              Glyph couldn’t check for import sources.
            </div>
          )}
          {view.phase === 'sources' &&
            (view.sources.length === 0 ? (
              <div class={styles.empty}>
                <FolderSearch size={24} aria-hidden="true" />
                No supported apps or user configuration found.
              </div>
            ) : (
              <ul class={styles.group} aria-label="Detected apps">
                {view.sources.map(source => (
                  <li key={source.id} class={styles.row}>
                    <label class={`${styles.rowContent} ${styles.interactive}`}>
                      <img class={styles.sourceIcon} src={appIcons[source.app]} width={22} height={22} alt="" />
                      <span class={styles.rowText}>
                        <span>{source.label}</span>
                        <span class={styles.count}>
                          {source.items.length > 0 ? `${source.items.length} available` : 'No importable items found'}
                        </span>
                        {source.items.length === 0 &&
                          source.notes.map(note => (
                            <span class={styles.count} key={note}>
                              {note}
                            </span>
                          ))}
                      </span>
                      <input
                        type="checkbox"
                        aria-label={source.label}
                        disabled={source.items.length === 0}
                        checked={view.selected.has(source.id)}
                        onChange={() => {
                          toggle(source.id);
                        }}
                      />
                    </label>
                  </li>
                ))}
              </ul>
            ))}
          {view.phase === 'review' &&
            view.sources.map(source => (
              <section key={source.id} aria-label={source.label}>
                <h2 class={styles.heading}>{source.label}</h2>
                <ul class={styles.group}>
                  {source.items.map(item => (
                    <ImportRow
                      key={item.id}
                      item={item}
                      checked={view.selected.has(item.id)}
                      disabled={view.busy}
                      toggle={toggle}
                    />
                  ))}
                </ul>
                {source.notes.map(note => (
                  <p class={styles.notice} key={note}>
                    <CircleAlert size={15} aria-hidden="true" />
                    {note}
                  </p>
                ))}
              </section>
            ))}
          {view.phase === 'review' &&
            view.sources.some(source => source.items.some(item => item.kind === 'mcp' || item.kind === 'skill')) && (
              <p class={styles.notice}>
                <CircleAlert size={15} aria-hidden="true" />
                Choose the servers and skills you trust. Servers are saved as configuration. Signing in and granting
                tool access happen separately.
              </p>
            )}
          {view.phase === 'complete' && (
            <ul class={styles.group} aria-label="Import results">
              {view.results.map(result => (
                <li class={`${styles.row} ${styles.rowContent}`} key={result.id}>
                  {result.status === 'imported' ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <CircleAlert size={16} aria-hidden="true" />
                  )}
                  <span class={styles.rowText}>
                    <strong>{result.label}</strong>
                    {result.detail && <span class={styles.count}>{result.detail}</span>}
                  </span>
                  <span class={styles.count}>
                    {result.status === 'imported'
                      ? 'Imported'
                      : result.status === 'skipped'
                        ? 'Skipped'
                        : 'Needs attention'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <footer class={styles.footer}>
          <ol class={styles.steps} aria-label="Import progress" role="list">
            {steps.map((label, index) => (
              <li
                key={label}
                class={styles.step}
                data-complete={index < step ? '' : undefined}
                aria-current={index === step ? 'step' : undefined}
              >
                {label}
              </li>
            ))}
          </ol>
          <div class={styles.footerActions}>
            {view.phase === 'review' && (
              <Button appearance={ButtonAppearance.BORDERLESS_GHOST} disabled={busy} onClick={back}>
                <ArrowLeft size={15} aria-hidden="true" /> Back
              </Button>
            )}
            {view.phase !== 'complete' && (
              <Button appearance={ButtonAppearance.BORDERLESS_GHOST} disabled={busy} onClick={close}>
                Skip for now
              </Button>
            )}
            {view.phase === 'scan-error' && (
              <Button variant={ButtonVariant.PRIMARY} onClick={retry}>
                Try again
              </Button>
            )}
            {view.phase === 'sources' && (
              <Button variant={ButtonVariant.PRIMARY} disabled={selectedCount === 0} onClick={next}>
                Review selection <ArrowRight size={15} aria-hidden="true" />
              </Button>
            )}
            {view.phase === 'review' && (
              <Button variant={ButtonVariant.PRIMARY} disabled={selectedCount === 0 || busy} onClick={next}>
                {busy ? 'Importing…' : `Import ${selectedCount} ${selectedCount === 1 ? 'item' : 'items'}`}
              </Button>
            )}
            {view.phase === 'complete' && (
              <Button variant={ButtonVariant.PRIMARY} onClick={close}>
                Done
              </Button>
            )}
          </div>
        </footer>
      </div>
    </dialog>
  );
}

function ImportRow({
  item,
  checked,
  disabled,
  toggle,
}: {
  readonly item: GlyphImportItem;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly toggle: (id: string) => void;
}) {
  const [kind, Icon] = kinds[item.kind];
  return (
    <li class={styles.row}>
      <label class={`${styles.rowContent} ${styles.interactive}`}>
        <Icon size={16} aria-hidden="true" />
        <span class={styles.rowText}>
          <span>{item.label}</span>
          <span class={styles.count}>
            {kind}
            {item.detail && ` · ${item.detail}`}
          </span>
        </span>
        <input
          type="checkbox"
          aria-label={`Import ${item.label}`}
          disabled={disabled}
          checked={checked}
          onChange={() => {
            toggle(item.id);
          }}
        />
      </label>
    </li>
  );
}
