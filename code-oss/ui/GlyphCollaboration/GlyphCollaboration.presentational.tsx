import { useId, useState } from 'preact/hooks';
import { ArrowLeft, Check, ChevronRight, CircleAlert, CircleStop, GitFork, LoaderCircle, Send } from 'lucide-preact';
import { Button, ButtonAppearance, ButtonSize } from '#code-oss/ui/Button/Button.tsx';
import { composerDrawerStyles as drawer } from '#code-oss/ui/GlyphComposer/GlyphComposerDrawer.styles.ts';
import { atoms, css, tokens } from '#code-oss/ui/design-system/index.ts';
import type { GlyphAgentMessageDelivery, GlyphDelegation } from '#src/desktop/protocol/events/GlyphDelegation.js';

const styles = {
  card: css({
    border: tokens.border.default,
    borderRadius: atoms.radius.md,
    padding: '8px 12px',
    display: 'grid',
    gap: 4,
    margin: '6px 10px',
    background: tokens.surface.pane,
    '&:hover, &:focus-within': { background: tokens.list.hoverBackground },
  }),
  row: css({ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }),
  title: css({
    '&&': { justifyContent: 'flex-start', textAlign: 'left', minWidth: 0, flex: 1, padding: 0, gap: 6 },
  }),
  strong: css({ fontSize: 13, fontWeight: tokens.font.weight.semibold }),
  muted: css({ color: tokens.text.muted, fontSize: 12 }),
  truncate: css({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }),
  status: css({ fontSize: 12, color: tokens.text.muted, paddingInlineStart: 24 }),
  statusIcon: css({
    flexShrink: 0,
    color: tokens.text.muted,
    '&[data-tone=complete]': { color: tokens.context.file.foreground },
    '&[data-tone=error]': { color: tokens.text.error },
    '&[data-tone=warning]': { color: tokens.text.warning },
    '&[data-tone=active]': { animation: 'glyph-subagent-spin 1.4s linear infinite' },
    '@keyframes glyph-subagent-spin': { to: { transform: 'rotate(360deg)' } },
    '@media (prefers-reduced-motion: reduce)': { animation: 'none !important' },
  }),
  hoverStop: css({
    '& .glyph-subagent-stop': { opacity: 0 },
    '&:hover .glyph-subagent-stop, &:focus-within .glyph-subagent-stop': { opacity: 1 },
    '@media (hover: none)': { '& .glyph-subagent-stop': { opacity: 1 } },
  }),
  headline: css({
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    padding: '8px 12px',
    borderBottom: tokens.border.default,
  }),
  group: css({ display: 'grid', gap: 4, padding: '0 8px 8px', maxHeight: 180, overflowY: 'auto' }),
  drawerRow: css({
    padding: '0 8px',
    borderRadius: atoms.radius.md,
    '&:hover, &:focus-within': { background: tokens.list.hoverBackground },
  }),
  chevron: css({ flexShrink: 0, '&[data-expanded]': { transform: 'rotate(90deg)' } }),
  event: css({
    margin: '8px 10px',
    padding: '6px 8px',
    borderInlineStart: tokens.border.default,
    fontSize: 12,
    color: tokens.text.muted,
    '&[open]': { background: tokens.surface.pane },
    '& summary': { cursor: 'pointer' },
  }),
  preview: css({ color: tokens.text.muted, marginInlineStart: 5 }),
  body: css({ color: tokens.text.primary, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: '6px 0' }),
  link: css({
    '&&': {
      cursor: 'pointer',
      font: 'inherit',
      color: tokens.context.file.foreground,
      display: 'inline-flex',
      verticalAlign: 'baseline',
      gap: 4,
      padding: 0,
      minHeight: 0,
      whiteSpace: 'normal',
    },
    ':hover': { textDecoration: 'underline' },
  }),
};

export const delegationStatus = {
  starting: 'Starting…',
  running: 'Working…',
  stopping: 'Stopping…',
  completed: 'Completed',
  failed: 'Failed',
  stopped: 'Stopped',
  interrupted: 'Interrupted',
} satisfies Record<GlyphDelegation['status'], string>;

interface TaskProps {
  readonly task: GlyphDelegation;
  readonly status?: string;
  readonly open?: (() => void) | undefined;
  readonly stop?: (() => void) | undefined;
}

function StatusIcon({ task }: { readonly task: GlyphDelegation }) {
  const active = task.status === 'running' || task.status === 'starting' || task.status === 'stopping';
  const Icon = active
    ? LoaderCircle
    : task.status === 'completed'
      ? Check
      : task.status === 'failed'
        ? CircleAlert
        : CircleStop;
  const tone = active
    ? 'active'
    : task.status === 'completed'
      ? 'complete'
      : task.status === 'failed'
        ? 'error'
        : 'warning';
  return <Icon size={16} class={styles.statusIcon} data-tone={tone} aria-hidden="true" />;
}

function Stop({ task, stop }: TaskProps) {
  return stop && (task.status === 'starting' || task.status === 'running' || task.status === 'stopping') ? (
    <Button
      appearance={ButtonAppearance.BORDERLESS_GHOST}
      size={ButtonSize.SMALL}
      class="glyph-subagent-stop"
      aria-label={`Stop ${task.title}`}
      disabled={task.status === 'stopping'}
      onClick={stop}
    >
      Stop
    </Button>
  ) : null;
}

export function GlyphDelegationCard({ task, status, open, stop }: TaskProps) {
  return (
    <div class={`${styles.card} ${styles.hoverStop}`} aria-label={`Sub-agent: ${task.title}`}>
      <div class={styles.row}>
        <Button appearance={ButtonAppearance.BORDERLESS_GHOST} class={styles.title} onClick={open} disabled={!open}>
          <StatusIcon task={task} />
          <span class={`${styles.strong} ${styles.truncate}`}>{task.title}</span>
          <span class={`${styles.muted} ${styles.truncate}`}>{task.model}</span>
        </Button>
        <Stop task={task} stop={stop} />
      </div>
      <span class={styles.status} role="status">
        {status ?? delegationStatus[task.status]}
      </span>
    </div>
  );
}

export function GlyphDelegationDrawer({ tasks }: { readonly tasks: readonly TaskProps[] }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  if (tasks.length === 0) return null;
  return (
    <section aria-label="Background sub-agents" class={drawer.card}>
      <Button
        appearance={ButtonAppearance.BORDERLESS_GHOST}
        class={`${drawer.header} ${drawer.toggle}`}
        data-drawer-header
        aria-controls={id}
        aria-expanded={expanded}
        onClick={() => {
          setExpanded(!expanded);
        }}
      >
        <ChevronRight size={14} class={styles.chevron} data-expanded={expanded || undefined} aria-hidden="true" />
        {tasks.length} background {tasks.length === 1 ? 'sub-agent' : 'sub-agents'}
      </Button>
      <div
        class={drawer.reveal}
        id={id}
        data-expanded={expanded || undefined}
        inert={!expanded}
        aria-hidden={!expanded}
      >
        <div class={drawer.clip}>
          <div class={styles.group} role="list">
            {tasks.map(({ task, open, stop }) => (
              <div key={task.id} class={`${styles.row} ${styles.drawerRow} ${styles.hoverStop}`} role="listitem">
                <Button
                  appearance={ButtonAppearance.BORDERLESS_GHOST}
                  class={styles.title}
                  disabled={!open}
                  onClick={open}
                >
                  <StatusIcon task={task} />
                  <span class={styles.truncate} title={task.instruction}>
                    {task.instruction}
                  </span>
                </Button>
                <Stop task={task} stop={stop} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function GlyphDelegationLink({
  title,
  open,
}: {
  readonly title: string;
  readonly open?: (() => void) | undefined;
}) {
  return open ? (
    <Button appearance={ButtonAppearance.BORDERLESS_GHOST} class={styles.link} onClick={open}>
      <GitFork size={13} aria-hidden="true" />
      {title}
    </Button>
  ) : (
    <span>{title}</span>
  );
}

export function GlyphDelegationHeader({
  task,
  parentTitle,
  openParent,
}: {
  readonly task: GlyphDelegation;
  readonly parentTitle: string;
  readonly openParent: () => void;
}) {
  return (
    <div class={styles.headline} aria-label="Read-only sub-agent transcript">
      <Button appearance={ButtonAppearance.BORDERLESS_GHOST} class={styles.link} onClick={openParent}>
        <ArrowLeft size={14} aria-hidden="true" />
        {parentTitle}
      </Button>
      <span class={styles.muted}>
        {task.model} · Read-only · {delegationStatus[task.status]}
      </span>
    </div>
  );
}

export function GlyphAgentDelivery({
  message,
  sending,
  title,
  parent,
  open,
}: {
  readonly message: GlyphAgentMessageDelivery;
  readonly sending: boolean;
  readonly title: string;
  readonly parent?: boolean;
  readonly open?: (() => void) | undefined;
}) {
  const status = message.status === 'queued' ? 'Queued for' : message.status === 'sent' ? 'Sent to' : 'Undelivered to';
  return (
    <details class={styles.event} id={`glyph-delivery-${message.id}`}>
      <summary>
        {sending ? status : parent ? 'From parent ·' : 'From'} <strong>{title}</strong>
        <span class={styles.preview}>
          · {message.text.replaceAll(/\s+/gu, ' ').slice(0, 92)}
          {message.text.length > 92 ? '…' : ''}
        </span>
      </summary>
      <p class={styles.body}>{message.text}</p>
      <div class={styles.row}>
        <time dateTime={message.createdAt}>
          {new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        </time>
        {open && (
          <Button appearance={ButtonAppearance.BORDERLESS_GHOST} class={styles.link} onClick={open}>
            <Send size={12} aria-hidden="true" />
            Open message
          </Button>
        )}
      </div>
    </details>
  );
}

export function GlyphDelegationResult({ task, open }: TaskProps) {
  return (
    <details class={styles.event}>
      <summary>
        {delegationStatus[task.status]} · <strong>{task.title}</strong>
      </summary>
      {task.result && <p class={styles.body}>{task.result}</p>}
      <GlyphDelegationLink title={task.title} open={open} />
    </details>
  );
}
