import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Plus } from 'lucide-preact';
import { Button, ButtonAppearance, ButtonVariant } from '#code-oss/ui/Button/Button.tsx';
import type { GlyphConfigurationScope } from './GlyphConfiguration.presentational.tsx';
import { configurationStyles as styles } from './configurationStyles.ts';

const fields = {
  subagents: {
    title: 'Subagents',
    description: 'Define a specialist the agent can delegate work to.',
    singular: 'subagent',
    label: 'Instructions',
  },
  commands: {
    title: 'Commands',
    description: 'Prepare reusable prompts you can invoke from chat.',
    singular: 'command',
    label: 'Prompt',
  },
  hooks: {
    title: 'Hooks',
    description: 'Configure actions for events in the agent lifecycle.',
    singular: 'hook',
    label: 'Command',
  },
  plugins: {
    title: 'Plugins',
    description: 'Configure a plugin from a local package.',
    singular: 'plugin',
    label: 'Local package path',
  },
} as const;

export function GlyphConfigurationPreview({
  section,
  scope,
}: {
  readonly section: keyof typeof fields;
  readonly scope: GlyphConfigurationScope;
}) {
  const [draftScope, setDraftScope] = useState<string>();
  const draft = draftScope !== undefined;
  const trigger = useRef<HTMLButtonElement>(null);
  const draftHeading = useRef<HTMLHeadingElement>(null);
  const restoreTrigger = useRef(false);
  const panel = fields[section];

  useLayoutEffect(() => {
    if (draft) draftHeading.current?.focus();
    else if (restoreTrigger.current) {
      trigger.current?.focus();
      restoreTrigger.current = false;
    }
  }, [draft]);
  return (
    <section aria-label={panel.title}>
      <header class={styles.header}>
        <div>
          <h2>{panel.title}</h2>
          <p>{panel.description}</p>
        </div>
        {!draft && (
          <Button
            variant={ButtonVariant.SECONDARY}
            appearance={ButtonAppearance.OUTLINE}
            buttonRef={trigger}
            onClick={() => {
              setDraftScope(scope === 'project' ? 'project' : 'user');
            }}
          >
            <Plus size={14} aria-hidden="true" /> New {panel.singular}
          </Button>
        )}
      </header>
      <div class={styles.card}>
        <h3 ref={draftHeading} tabIndex={-1}>
          {draft ? `New ${panel.singular}` : 'Configuration preview'}
        </h3>
        <p>Saving and activation will be available when {panel.title.toLowerCase()} are supported in Glyph.</p>
        {draft && (
          <form
            class={styles.form}
            onSubmit={event => {
              event.preventDefault();
            }}
            autoComplete="off"
          >
            <label>
              Name
              <input class={styles.control} />
            </label>
            <label>
              Source
              <select
                class={styles.control}
                value={draftScope}
                onChange={event => {
                  setDraftScope(event.currentTarget.value);
                }}
              >
                <option value="user">User</option>
                <option value="project">Workspace</option>
              </select>
            </label>
            {section === 'hooks' && (
              <label>
                Event
                <select class={styles.control}>
                  <option value="turn-start">Turn starts</option>
                  <option value="before-tool">Before a tool runs</option>
                  <option value="after-tool">After a tool runs</option>
                  <option value="turn-end">Turn ends</option>
                </select>
              </label>
            )}
            <label>
              {panel.label}
              {section === 'plugins' || section === 'hooks' ? (
                <input class={styles.control} />
              ) : (
                <textarea class={styles.control} rows={6} />
              )}
            </label>
            <div class={styles.actions}>
              <Button disabled>Save {panel.singular}</Button>
              <Button
                variant={ButtonVariant.SECONDARY}
                onClick={() => {
                  restoreTrigger.current = true;
                  setDraftScope(undefined);
                }}
              >
                Discard draft
              </Button>
            </div>
          </form>
        )}
      </div>
      {section === 'hooks' && (
        <section class={styles.card} aria-label="Execution log">
          <h3>Execution log</h3>
          <p>Hook activity will appear here after hooks are supported.</p>
          <Button disabled variant={ButtonVariant.SECONDARY}>
            Clear log
          </Button>
        </section>
      )}
    </section>
  );
}
