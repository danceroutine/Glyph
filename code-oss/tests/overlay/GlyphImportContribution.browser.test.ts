import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { URI } from '#vs/base/common/uri.js';
import { InMemoryStorageService, StorageScope } from '#vs/platform/storage/common/storage.js';
import type { GlyphImportActions } from '#glyph/workbench/GlyphImportWizard.js';
import { GlyphImportSources, type GlyphImportEntry } from '#vs/workbench/contrib/glyph/browser/GlyphImportSources.js';
import { GlyphImportContribution } from '#vs/workbench/contrib/glyph/electron-browser/GlyphImportContribution.js';

const mounts = vi.hoisted(() => ({
  mountGlyphImportWizard: vi.fn<(container: HTMLElement, actions: GlyphImportActions) => { dispose(): void }>(),
  parseGlyphImportToml: vi.fn(),
}));
vi.mock('#code-oss/ui/mountGlyphWorkbench.tsx', () => mounts);

function fixture(
  installIsNew: boolean,
  entries: readonly GlyphImportEntry[],
  options: { skipWelcome?: boolean; previouslyShown?: boolean; scanError?: Error } = {},
) {
  const root = document.createElement('div');
  document.body.append(root);
  const current = { id: 'current' };
  const reader = {
    detect: vi.fn(async () =>
      entries.length > 0
        ? [
            {
              view: {
                id: 'source',
                app: 'vscode',
                label: 'Fixture app',
                items: entries.map(entry => entry.item),
                notes: [],
              },
              entries,
            },
          ]
        : [],
    ),
    select: (entry: GlyphImportEntry, choices?: readonly string[]) =>
      new GlyphImportSources(URI.file('/user'), 'linux', {}, {} as never).select(entry, choices),
    currentSkillManifest: vi.fn(async () => 'Imported skill'),
  };
  if (options.scanError) reader.detect.mockRejectedValueOnce(options.scanError);
  const destination = {
    currentProfile: vi.fn(() => current),
    dispose: vi.fn(),
    apply: vi.fn(async () => ({ status: 'imported' as const })),
    applyExtensions: vi.fn(
      async (extensions: { id: string }[]) =>
        new Map(extensions.map(({ id }) => [id, { status: 'imported' as const }])),
    ),
  };
  const storage = new InMemoryStorageService();
  vi.spyOn(storage, 'isNew').mockReturnValue(installIsNew);
  if (options.previouslyShown) storage.getBoolean = () => true;
  const dispose = vi.fn();
  mounts.mountGlyphImportWizard.mockReturnValue({ dispose });
  const glyph = {
    connect: vi.fn(async () => {}),
    previewSkill: vi.fn(async () => {}),
    applySkill: vi.fn(async () => {}),
    discardSkillPreview: vi.fn(async () => {}),
    state: {
      readOnly: false,
      skillTargets: [] as { id: string; scope: 'project' | 'user'; updateOnly?: boolean }[] | undefined,
      skillPreview: undefined as { id: string; targetId: string; source: string } | undefined,
    },
  };
  const contribution = new GlyphImportContribution(
    { mainContainer: root } as never,
    storage,
    { skipWelcome: options.skipWelcome ?? false } as never,
    { userHome: () => URI.file('/user') } as never,
    { createInstance: (target: unknown) => (target === GlyphImportSources ? reader : destination) } as never,
    glyph as never,
  );
  onTestFinished(() => {
    contribution.dispose();
    storage.dispose();
    root.remove();
    mounts.mountGlyphImportWizard.mockReset();
  });
  return {
    root,
    reader,
    destination,
    storage,
    dispose,
    contribution,
    glyph,
    actions: (): GlyphImportActions => mounts.mountGlyphImportWizard.mock.lastCall![1],
  };
}

describe(GlyphImportContribution, () => {
  it('passes all selected extensions to the destination together', async () => {
    const entries: GlyphImportEntry[] = ['one', 'two'].map(id => ({
      item: { id, kind: 'extension', label: id },
      data: { kind: 'extension', extensionId: `example.${id}` },
    }));
    const profile = { id: 'cursor/work', name: 'Work', sourceLabel: 'Cursor' };
    entries.push(
      {
        item: { id: 'work', kind: 'profile', label: 'Work' },
        profile,
        data: { kind: 'profile' },
      },
      {
        item: { id: 'style', kind: 'settings', label: 'Editor settings' },
        profile,
        data: { kind: 'settings', settings: { 'editor.fontSize': 14 } },
      },
    );
    const test = fixture(false, entries);
    await test.contribution.open();
    const actions = test.actions();
    await actions.scan();
    const allowNativePrompts = vi.fn();
    await expect(
      actions.apply([{ id: 'one' }, { id: 'two' }, { id: 'work' }, { id: 'style' }], allowNativePrompts),
    ).resolves.toEqual([
      { id: 'one', label: 'one', status: 'imported' },
      { id: 'two', label: 'two', status: 'imported' },
      { id: 'work', label: 'Work', status: 'imported' },
      { id: 'style', label: 'Work · Editor settings', status: 'imported' },
    ]);
    expect(test.destination.applyExtensions).toHaveBeenCalledExactlyOnceWith(
      [
        { id: 'one', extensionId: 'example.one' },
        { id: 'two', extensionId: 'example.two' },
      ],
      test.destination.currentProfile(),
      expect.any(Function),
      allowNativePrompts,
    );
    expect(test.destination.apply.mock.calls).toHaveLength(2);
  });

  it('discovers importable items at first launch and writes only the reviewed selection', async () => {
    const entry: GlyphImportEntry = {
      item: { id: 'settings', kind: 'settings', label: 'Editor settings' },
      data: { kind: 'settings', settings: { 'editor.fontSize': 16 } },
    };
    const test = fixture(true, [entry]);
    await vi.waitFor(() => {
      expect(test.root.childElementCount).toBe(1);
    });
    expect(test.storage.getBoolean('glyph.firstLaunchImportShown', StorageScope.APPLICATION)).toBe(true);
    expect(test.reader.detect).toHaveBeenCalledOnce();
    expect(test.destination.apply).not.toHaveBeenCalled();
    const actions = test.actions();
    expect((await actions.scan())[0]?.items).toEqual([entry.item]);
    await expect(actions.apply([{ id: 'unreviewed' }], () => {})).rejects.toThrow('Review the import selection');
    await expect(actions.apply([{ id: entry.item.id }], () => {})).resolves.toEqual([
      { id: 'settings', label: 'Editor settings', status: 'imported' },
    ]);
    expect(test.destination.apply).toHaveBeenCalledOnce();
    await expect(actions.apply([{ id: entry.item.id }], () => {})).rejects.toThrow('Review the import selection');
    actions.close();
    await expect(actions.apply([{ id: entry.item.id }], () => {})).rejects.toThrow('The active Glyph profile changed');
    expect(test.dispose).toHaveBeenCalledOnce();
    expect(test.root.childElementCount).toBe(0);
  });

  it('offers the manual wizard after startup and reports a skill that needs a trusted workspace', async () => {
    const entry: GlyphImportEntry = {
      item: { id: 'skill', kind: 'skill', label: 'Inspect changes' },
      data: { kind: 'skill', directory: URI.file('/user/.codex/skills/inspect'), manifest: 'Imported skill' },
    };
    const test = fixture(false, [entry]);
    expect(test.reader.detect).not.toHaveBeenCalled();
    await test.contribution.open();
    const actions = test.actions();
    await actions.scan();
    expect(await actions.apply([{ id: 'skill' }], () => {})).toEqual([
      expect.objectContaining({ status: 'skipped', detail: expect.stringContaining('trusted local workspace') }),
    ]);
    expect(test.glyph.connect).toHaveBeenCalledOnce();
    expect(test.destination.apply).not.toHaveBeenCalled();
  });

  it('keeps the automatic wizard out of the way when startup is suppressed or has no importable data', async () => {
    const noSources = fixture(false, []);
    await noSources.contribution.open(true);
    expect(noSources.reader.detect).toHaveBeenCalledOnce();
    expect(noSources.root.childElementCount).toBe(0);
    for (const options of [{ skipWelcome: true }, { previouslyShown: true }]) {
      const hidden = fixture(true, [], options);
      expect(hidden.reader.detect).not.toHaveBeenCalled();
      expect(hidden.root.childElementCount).toBe(0);
    }
  });

  it('reopens manually after a failed automatic scan and keeps one active review per window', async () => {
    const test = fixture(true, [], { scanError: new Error('Read failed') });
    await test.contribution.open();
    expect(mounts.mountGlyphImportWizard).not.toHaveBeenCalled();
    await vi.waitFor(async () => {
      await test.contribution.open();
      expect(test.root.childElementCount).toBe(1);
    });
    await test.contribution.open();
    expect(mounts.mountGlyphImportWizard).toHaveBeenCalledOnce();
    test.contribution.dispose();
    await test.contribution.open();
    expect(test.root.childElementCount).toBe(0);
  });

  it('reports a failed write and rejects a review after the active profile changes', async () => {
    const entry: GlyphImportEntry = {
      item: { id: 'settings', kind: 'settings', label: 'Editor settings' },
      data: { kind: 'settings', settings: { 'editor.fontSize': 16 } },
    };
    const test = fixture(false, [entry]);
    await test.contribution.open();
    const actions = test.actions();
    await actions.scan();
    test.destination.currentProfile.mockReturnValueOnce({ id: 'other' });
    await expect(actions.apply([{ id: 'settings' }], () => {})).rejects.toThrow('active Glyph profile changed');
    test.destination.apply.mockRejectedValueOnce(new Error('Destination unavailable'));
    await expect(actions.apply([{ id: 'settings' }], () => {})).resolves.toEqual([
      expect.objectContaining({ status: 'failed', label: 'Editor settings' }),
    ]);
  });

  it.each([
    { reason: 'read-only workspace', outcome: 'skipped', message: 'trusted local workspace' },
    { reason: 'open package review', outcome: 'skipped', message: 'open skill package review' },
    { reason: 'modified manifest', outcome: 'skipped', message: 'skill changed' },
    { reason: 'missing preview', outcome: 'skipped', message: 'preview changed' },
    { reason: 'wrong preview target', outcome: 'skipped', message: 'preview changed' },
    { reason: 'wrong preview source', outcome: 'skipped', message: 'preview changed' },
    { reason: 'current preview', outcome: 'imported', message: undefined },
    { reason: 'preview already cleared', outcome: 'imported', message: undefined },
  ])('checks the skill package for a $reason', async ({ reason, outcome, message }) => {
    const directory = URI.file('/user/.codex/skills/inspect');
    const skill: GlyphImportEntry = {
      item: { id: 'skill', kind: 'skill', label: 'Inspect changes' },
      data: { kind: 'skill', directory, manifest: 'Imported skill' },
    };
    const test = fixture(false, [skill]);
    const { state, connect, previewSkill, applySkill, discardSkillPreview } = test.glyph;
    state.skillTargets = [
      { id: 'project', scope: 'project' },
      { id: 'read-only', scope: 'user', updateOnly: true },
      { id: 'destination', scope: 'user' },
    ];
    state.readOnly = reason === 'read-only workspace';
    const preview = { id: 'preview', targetId: 'destination', source: directory.fsPath };
    if (reason === 'open package review') state.skillPreview = preview;
    if (reason === 'modified manifest') test.reader.currentSkillManifest.mockResolvedValueOnce('New version');
    previewSkill.mockImplementation(async () => {
      if (reason === 'missing preview') return;
      state.skillPreview = {
        ...preview,
        targetId: reason === 'wrong preview target' ? 'project' : preview.targetId,
        source: reason === 'wrong preview source' ? '/elsewhere' : preview.source,
      };
    });
    if (reason === 'preview already cleared')
      applySkill.mockImplementation(async () => {
        state.skillPreview = undefined;
      });
    if (reason === 'current preview') discardSkillPreview.mockRejectedValueOnce(new Error('Already disposed'));
    if (state.readOnly) connect.mockRejectedValueOnce(new Error('No agent connection'));
    await test.contribution.open();
    const actions = test.actions();
    await actions.scan();
    expect(await actions.apply([{ id: 'skill' }], () => {})).toEqual([
      expect.objectContaining({ status: outcome, ...(message ? { detail: expect.stringContaining(message) } : {}) }),
    ]);
    if (outcome === 'imported') expect(applySkill).toHaveBeenCalledExactlyOnceWith(preview.id);
    else expect(applySkill).not.toHaveBeenCalled();
  });
});
