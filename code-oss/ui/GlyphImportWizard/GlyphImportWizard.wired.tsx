import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type {
  GlyphImportActions,
  GlyphImportResult,
  GlyphImportSelection,
  GlyphImportSource,
} from '#src/desktop/workbench/GlyphImportWizard.js';
import { GlyphImportWizard } from './GlyphImportWizard.presentational.tsx';

type Phase = 'scanning' | 'scan-error' | 'sources' | 'review' | 'complete';

export function WiredGlyphImportWizard({ actions }: { readonly actions: GlyphImportActions }) {
  const [phase, setPhase] = useState<Phase>('scanning');
  const [sources, setSources] = useState<readonly GlyphImportSource[]>([]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [profileChoices, setProfileChoices] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [items, setItems] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<{
    readonly groupId: string;
    readonly itemId: string | undefined;
    readonly open: boolean;
  }>();
  const [results, setResults] = useState<readonly GlyphImportResult[]>([]);
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const detailOpener = useRef<HTMLButtonElement>(null);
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
    if (detail?.open) detailHeading.current?.focus();
    else if (detailOpener.current) {
      detailOpener.current.focus();
      detailOpener.current = null;
    } else heading.current?.focus();
  }, [phase, detail?.open]);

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
  const groups = selectedSources.flatMap(source => [source, ...(source.profiles ?? [])]);
  const includedGroups = groups.filter(group => profileChoices.get(group.id) ?? chosen.has(group.id));
  const detailGroup = detail && includedGroups.find(group => group.id === detail.groupId);
  const detailItem = detail?.itemId ? detailGroup?.items.find(item => item.id === detail.itemId) : undefined;
  const detailApp =
    detailGroup &&
    selectedSources.find(
      source => source.id === detailGroup.id || source.profiles?.some(group => group.id === detailGroup.id),
    );
  const detailLabel =
    detailGroup && detailApp && detailApp.id !== detailGroup.id
      ? `${detailApp.label} · ${detailGroup.label}`
      : detailGroup?.label;
  const toggle = (id: string) => {
    const set = phase === 'sources' ? setChosen : setItems;
    set(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const reviewedItems = includedGroups.flatMap(group =>
    group.items.filter(item => (item.choices ? item.choices.some(choice => items.has(choice.id)) : items.has(item.id))),
  );
  const next = () => {
    if (phase === 'sources') {
      if (chosen.size === 0) return;
      const selection = new Set(items);
      for (const group of groups) {
        if (initialized.current.has(group.id)) continue;
        initialized.current.add(group.id);
        for (const item of group.items)
          if (
            item.kind === 'settings' ||
            item.kind === 'keybindings' ||
            item.kind === 'snippet' ||
            item.kind === 'profile' ||
            item.kind === 'extension'
          )
            for (const id of item.choices?.map(choice => choice.id) ?? [item.id]) selection.add(id);
      }
      setItems(selection);
      setPhase('review');
    } else if (phase === 'review' && !applying.current && reviewedItems.length > 0) {
      applying.current = true;
      setBusy(true);
      const selection: GlyphImportSelection[] = reviewedItems.map(item => ({
        id: item.id,
        ...(item.choices
          ? { choices: item.choices.filter(choice => items.has(choice.id)).map(choice => choice.id) }
          : {}),
      }));
      void actions
        .apply(selection, () => {
          const element = dialog.current;
          if (!element?.matches(':modal')) return;
          // Code OSS owns publisher and workspace trust prompts.
          element.close();
          element.show();
        })
        .then(
          imported => {
            if (active.current) setResults(imported);
          },
          () => {
            if (active.current)
              setResults(
                reviewedItems.map(item => ({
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
            includedGroups: new Set(includedGroups.map(group => group.id)),
            selected: items,
            selectedCount: reviewedItems.length,
            busy,
            detail:
              detail && detailGroup && detailLabel
                ? {
                    group: detailGroup,
                    label: detailLabel,
                    item: detailItem,
                    open: detail.open,
                  }
                : undefined,
          }
        : phase === 'complete'
          ? { phase, results }
          : { phase };

  return (
    <GlyphImportWizard
      dialog={dialog}
      heading={heading}
      detailHeading={detailHeading}
      view={view}
      close={actions.close}
      toggle={toggle}
      setChoices={(ids, selected) => {
        setItems(current => {
          const updated = new Set(current);
          for (const id of ids) {
            if (selected) updated.add(id);
            else updated.delete(id);
          }
          return updated;
        });
      }}
      toggleProfile={(id, checked) => {
        setProfileChoices(current => new Map(current).set(id, checked));
      }}
      next={next}
      retry={() => {
        setPhase('scanning');
        setAttempt(attempt + 1);
      }}
      back={() => {
        if (detail?.open) setDetail({ ...detail, open: false });
        else {
          setDetail(undefined);
          setPhase('sources');
        }
      }}
      openDetail={(groupId, opener, itemId) => {
        detailOpener.current = opener;
        setDetail({ groupId, itemId, open: true });
      }}
    />
  );
}
