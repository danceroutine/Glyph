import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ChevronDown, Search } from 'lucide-preact';
import type { SubagentModelPreference } from '#src/chat/SubagentModelPreference.js';
import type { GlyphModelSummary } from '#src/desktop/protocol/events/GlyphModelSummary.js';
import { Button, ButtonAppearance } from '#code-oss/ui/Button/Button.tsx';
import { Dropdown } from '#code-oss/ui/Dropdown/Dropdown.tsx';
import { dropdownNavigationIndex } from '#code-oss/ui/Dropdown/useDropdownState.ts';
import { css, tokens } from '#code-oss/ui/design-system/index.ts';

interface ModelChoice {
  readonly key: string;
  readonly label: string;
  readonly model?: SubagentModelPreference;
}

const controls: readonly ModelChoice[] = [
  { key: 'reset', label: 'Reset to default' },
  { key: 'disabled', label: 'Disable', model: { kind: 'disabled' } },
  { key: 'inherit', label: 'Inherit from parent', model: { kind: 'inherit' } },
];

const styles = {
  root: css({ position: 'relative', minWidth: 0, maxWidth: '100%' }),
  trigger: css({ maxWidth: '100%', minWidth: 0 }),
  label: css({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }),
  search: css({
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '4px 0',
    borderBottom: tokens.border.default,
  }),
  input: css({
    background: tokens.input.background,
    color: tokens.input.foreground,
    border: tokens.input.border,
    borderRadius: tokens.input.radius,
    padding: '5px 8px',
    font: 'inherit',
    flex: 1,
    minWidth: 0,
    '&:focus-visible': { outline: tokens.focus.ring },
  }),
  status: css({ margin: '6px 0 0', color: tokens.text.muted }),
};

export function GlyphSubagentModelPicker({
  preference,
  models,
  status,
  onSelect,
}: {
  readonly preference: SubagentModelPreference | undefined;
  readonly models: readonly GlyphModelSummary[];
  readonly status: string;
  readonly onSelect: (model: SubagentModelPreference | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlighted, highlight] = useState<number>();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  const selectedKey = preference?.kind === 'model' ? `model:${preference.slug}` : (preference?.kind ?? 'inherit');
  const label =
    preference?.kind === 'model'
      ? (models.find(model => model.slug === preference.slug)?.name ?? preference.slug)
      : preference?.kind === 'disabled'
        ? 'Disabled'
        : 'Inherit from parent';
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matchingModels = models.filter(model =>
    [model.name, model.slug].some(value => value.toLocaleLowerCase().includes(normalizedQuery)),
  );
  const items: readonly ModelChoice[] = [
    ...controls.filter(choice => choice.label.toLocaleLowerCase().includes(normalizedQuery)),
    ...matchingModels.map(({ slug, name }): ModelChoice => ({
      key: `model:${slug}`,
      label: name,
      model: { kind: 'model', slug },
    })),
  ];
  const selected = items.findIndex(item => item.key === selectedKey);
  const active = items.length > 0 ? Math.min(highlighted ?? Math.max(selected, 0), items.length - 1) : -1;

  const dismiss = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  };
  const show = () => {
    setQuery('');
    highlight(undefined);
    setOpen(true);
  };
  const choose = (item: ModelChoice) => {
    onSelect(item.model);
    dismiss(true);
  };

  useLayoutEffect(() => {
    if (!open) return;
    search.current?.focus();
    const document = root.current?.ownerDocument;
    const outside = (event: PointerEvent) => {
      if (root.current && !event.composedPath().includes(root.current)) setOpen(false);
    };
    document?.addEventListener('pointerdown', outside);
    return () => document?.removeEventListener('pointerdown', outside);
  }, [open]);

  return (
    <div
      ref={root}
      class={styles.root}
      onBlurCapture={event => {
        if (!(event.relatedTarget instanceof Node) || !root.current?.contains(event.relatedTarget)) dismiss();
      }}
    >
      <Button
        appearance={ButtonAppearance.OUTLINE}
        class={styles.trigger}
        buttonRef={trigger}
        aria-label={`Sub-agent model: ${label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (open) dismiss(true);
          else show();
        }}
        onKeyDown={event => {
          if (open || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
          event.preventDefault();
          show();
        }}
      >
        <span class={styles.label}>{label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </Button>
      {open && (
        <Dropdown
          id={id}
          label="Sub-agent model options"
          width={304}
          topLayer
          preferBelow
          align="end"
          items={items}
          itemKey={item => item.key}
          itemLabel={item => item.label}
          renderItem={item => <span class={styles.label}>{item.label}</span>}
          activeIndex={active}
          selectedIndex={selected}
          highlight={highlight}
          choose={choose}
          showCheck
          emptyMessage="No matching options."
          heading={
            <>
              <div class={styles.search}>
                <Search size={15} aria-hidden="true" />
                <input
                  ref={search}
                  class={styles.input}
                  type="text"
                  role="combobox"
                  aria-label="Search models"
                  placeholder="Search models"
                  aria-autocomplete="list"
                  aria-expanded="true"
                  aria-controls={id}
                  aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
                  value={query}
                  onInput={event => {
                    setQuery(event.currentTarget.value);
                    highlight(0);
                  }}
                  onKeyDown={event => {
                    if (event.isComposing) return;
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      dismiss(true);
                    } else if (event.key === 'Enter') {
                      event.preventDefault();
                      const item = items[active];
                      if (item) choose(item);
                    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                      event.preventDefault();
                      highlight(dropdownNavigationIndex(event.key, active, items.length));
                    }
                  }}
                />
              </div>
              {status && (
                <p class={styles.status} role="status">
                  {status}
                </p>
              )}
            </>
          }
        />
      )}
    </div>
  );
}
