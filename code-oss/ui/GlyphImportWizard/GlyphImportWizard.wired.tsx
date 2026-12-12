import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type {
  GlyphImportActions,
  GlyphImportResult,
  GlyphImportSource,
} from '#src/desktop/workbench/GlyphImportWizard.js';
import { GlyphImportWizard } from './GlyphImportWizard.presentational.tsx';

type Phase = 'scanning' | 'scan-error' | 'sources' | 'review' | 'complete';

export function WiredGlyphImportWizard({ actions }: { readonly actions: GlyphImportActions }) {
  const [phase, setPhase] = useState<Phase>('scanning');
  const [sources, setSources] = useState<readonly GlyphImportSource[]>([]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [items, setItems] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<readonly GlyphImportResult[]>([]);
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const applying = useRef(false);
  const initialized = useRef(new Set<string>());
  const active = useRef(true);

  useLayoutEffect(() => {
    const element = dialog.current!;
    const previous = element.ownerDocument.activeElement;
    element.showModal();
    active.current = true;
    return () => {
      active.current = false;
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  useLayoutEffect(() => {
    heading.current?.focus();
  }, [phase]);

  useEffect(() => {
    let current = true;
    void actions.scan().then(
      detected => {
        if (!current) return;
        setSources(detected);
        setPhase('sources');
      },
      () => {
        if (current) setPhase('scan-error');
      },
    );
    return () => {
      current = false;
    };
  }, [actions, attempt]);

  const selectedSources = sources.filter(source => chosen.has(source.id));
  const toggle = (id: string) => {
    const set = phase === 'sources' ? setChosen : setItems;
    set(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const reviewedItems = selectedSources.flatMap(source => source.items.filter(item => items.has(item.id)));
  const next = () => {
    if (phase === 'sources') {
      if (chosen.size === 0) return;
      const selection = new Set(items);
      for (const source of selectedSources) {
        if (initialized.current.has(source.id)) continue;
        initialized.current.add(source.id);
        for (const item of source.items)
          if (
            item.kind === 'settings' ||
            item.kind === 'keybindings' ||
            item.kind === 'snippet' ||
            item.kind === 'profile'
          )
            selection.add(item.id);
      }
      setItems(selection);
      setPhase('review');
    } else if (phase === 'review' && !applying.current && reviewedItems.length > 0) {
      applying.current = true;
      setBusy(true);
      const selected = reviewedItems;
      void actions
        .apply(
          selected.map(item => item.id),
          () => {
            const element = dialog.current;
            if (!element?.matches(':modal')) return;
            // Code OSS owns publisher and workspace trust prompts.
            element.close();
            element.show();
          },
        )
        .then(
          imported => {
            if (active.current) setResults(imported);
          },
          () => {
            if (active.current)
              setResults(
                selected.map(item => ({
                  id: item.id,
                  label: item.label,
                  status: 'failed',
                  detail: 'The import could not finish. Open the wizard to try again.',
                })),
              );
          },
        )
        .finally(() => {
          if (!active.current) return;
          applying.current = false;
          const element = dialog.current;
          if (element?.open && !element.matches(':modal')) {
            element.close();
            element.showModal();
          }
          setBusy(false);
          setPhase('complete');
        });
    }
  };
  const view =
    phase === 'sources'
      ? { phase, sources, selected: chosen }
      : phase === 'review'
        ? {
            phase,
            sources: selectedSources,
            selected: new Set(reviewedItems.map(item => item.id)),
            busy,
          }
        : phase === 'complete'
          ? { phase, results }
          : { phase };

  return (
    <GlyphImportWizard
      dialog={dialog}
      heading={heading}
      view={view}
      close={actions.close}
      toggle={toggle}
      next={next}
      retry={() => {
        setPhase('scanning');
        setAttempt(attempt + 1);
      }}
      back={() => {
        setPhase('sources');
      }}
    />
  );
}
