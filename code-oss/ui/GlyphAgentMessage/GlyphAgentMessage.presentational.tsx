import { IconButton, ButtonSize } from '#code-oss/ui/Button/Button.tsx';
import { Copy, GitFork } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { GlyphQuestionResponses } from '#code-oss/ui/GlyphQuestionCard/GlyphQuestionResponses.presentational.tsx';
import { GlyphAnnotationPill } from '#code-oss/ui/GlyphAnnotations/GlyphAnnotations.presentational.tsx';
import { GlyphTurnProgress } from '#code-oss/ui/GlyphTurnProgress/GlyphTurnProgress.presentational.tsx';
import { css, tokens } from '#code-oss/ui/design-system/index.ts';
import type { GlyphMessageState } from './useGlyphMessageState.ts';

const styles = {
  entry: css({
    marginBottom: tokens.space.lg,
    userSelect: 'text',
    '&:hover time, &:focus-within time': { opacity: 1 },
  }),
  answer: css({ padding: '0 10px' }),
  footer: css({
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    marginTop: tokens.space.sm,
    color: tokens.text.muted,
    minHeight: 24,
    '& time': { opacity: 0, fontSize: tokens.font.size.detail },
  }),
  context: css({ margin: '8px 10px 0', color: tokens.text.muted, fontSize: tokens.font.size.detail }),
  contextList: css({ display: 'grid', gap: 5, margin: '7px 0 0', padding: 0, listStyle: 'none' }),
  instructionBody: css({ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 240, overflow: 'auto' }),
  contextSource: css({
    border: 0,
    padding: 0,
    color: tokens.text.muted,
    background: 'transparent',
    cursor: 'pointer',
    ':hover': { color: tokens.text.primary },
  }),
};

export interface GlyphAgentMessageProps {
  readonly entry: GlyphMessageState['entries'][number];
  readonly collaboration?: ComponentChildren;
  readonly changes?: ComponentChildren;
  readonly content: ComponentChildren;
  readonly usage: ComponentChildren;
  readonly approval?: ComponentChildren;
  readonly shells?: ComponentChildren;
  readonly modeSwapCards?: ComponentChildren;
}

/** Everything belonging to one assistant message, including its tools and actions. */
export function GlyphAgentMessage({
  entry,
  content,
  usage,
  approval,
  shells,
  modeSwapCards,
  changes,
  collaboration,
}: GlyphAgentMessageProps) {
  const context = entry.context;
  return (
    <div class={`glyph-entry assistant ${styles.entry}`}>
      {entry.questionResponses?.map(response => (
        <GlyphQuestionResponses key={response.id} response={response} />
      ))}
      {entry.progress && <GlyphTurnProgress progress={entry.progress} openLink={entry.openLink} />}
      {modeSwapCards}
      {collaboration}
      {changes}
      <div class={styles.answer}>
        <div data-glyph-source={entry.id} data-kind="chat" data-label={entry.label} data-revision={entry.text.length}>
          {content}
        </div>
      </div>
      {entry.options?.annotations && <GlyphAnnotationPill annotations={entry.options.annotations} />}
      {entry.attachmentError !== undefined && entry.attachmentError !== '' && (
        <p role="alert">{entry.attachmentError}</p>
      )}
      {approval}
      {shells}
      {context && (context.sources.length > 0 || (context.skills?.length ?? 0) > 0) && (
        <details class={styles.context}>
          <summary>Context used ({context.sources.length + (context.skills?.length ?? 0)})</summary>
          <ul class={styles.contextList}>
            {context.sources.map(source => {
              const activation = context.activations.find(value => value.sourceId === source.id);
              const label = `${source.name ?? source.path} · ${activation?.reason.replaceAll('_', ' ') ?? 'active'}`;
              return (
                <li key={source.id}>
                  {source.content !== undefined ? (
                    <details>
                      <summary>{label}</summary>
                      {source.revision && <code>{source.revision}</code>}
                      <pre class={styles.instructionBody}>{source.content}</pre>
                    </details>
                  ) : (
                    <span>{label}</span>
                  )}
                  <button
                    type="button"
                    class={styles.contextSource}
                    title={`Open ${source.path}`}
                    onClick={() => {
                      entry.openLink(`glyph-instruction:${encodeURIComponent(source.id)}`);
                    }}
                  >
                    Open current file · {source.path}
                  </button>
                </li>
              );
            })}
            {context.skills?.map(skill => (
              <li key={skill.descriptor.id}>
                <button
                  type="button"
                  class={styles.contextSource}
                  title={`Open ${skill.descriptor.path}`}
                  onClick={() => {
                    entry.openLink(`glyph-skill:${encodeURIComponent(skill.descriptor.id)}`);
                  }}
                >
                  {skill.descriptor.name} · {skill.reason} · {skill.descriptor.origin.label}
                </button>
                <div>{skill.explanation}</div>
                <details>
                  <summary>Instructions used · {skill.revision.slice(0, 8)}</summary>
                  <pre>{skill.body}</pre>
                  {skill.resources.map(resource => (
                    <details key={resource.path}>
                      <summary>{resource.path}</summary>
                      <pre>{resource.content}</pre>
                    </details>
                  ))}
                </details>
              </li>
            ))}
          </ul>
        </details>
      )}
      <footer class={styles.footer} aria-label="Message actions">
        <IconButton
          size={ButtonSize.SMALL}
          type="button"
          aria-label="Copy message"
          title="Copy message"
          onClick={entry.copy}
        >
          <Copy size={16} aria-hidden="true" />
        </IconButton>
        {entry.branch && (
          <IconButton
            size={ButtonSize.SMALL}

            type="button"
            aria-label="Branch chat"
            title="Branch chat"
            disabled={entry.historyPending}
            onClick={entry.branch}
          >
            <GitFork size={16} aria-hidden="true" />
          </IconButton>
        )}
        {usage}
        {entry.datetime !== undefined && entry.datetime !== '' && (
          <time dateTime={entry.createdAt} title={entry.datetime}>
            {entry.datetime}
          </time>
        )}
      </footer>
    </div>
  );
}
