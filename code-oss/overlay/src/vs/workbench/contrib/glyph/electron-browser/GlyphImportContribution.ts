import { INativeWorkbenchEnvironmentService } from '#vs/workbench/services/environment/electron-browser/environmentService.js';
import { Disposable } from '#vs/base/common/lifecycle.js';
import { env, platform } from '#vs/base/common/process.js';
import { IInstantiationService } from '#vs/platform/instantiation/common/instantiation.js';
import { IPathService } from '#vs/platform/path/common/pathService.js';
import { IStorageService, StorageScope, StorageTarget } from '#vs/platform/storage/common/storage.js';
import { GlyphWorkbenchService } from '#vs/workbench/contrib/glyph/common/GlyphWorkbenchService.js';
import { GlyphImportDestination } from '#vs/workbench/contrib/glyph/browser/GlyphImportDestination.js';
import { GlyphImportSources, type GlyphImportEntry } from '#vs/workbench/contrib/glyph/browser/GlyphImportSources.js';
import { IWorkbenchLayoutService } from '#vs/workbench/services/layout/browser/layoutService.js';
import type { GlyphImportActions, GlyphImportResult } from '#glyph/workbench/GlyphImportWizard.js';
import { mountGlyphImportWizard } from '#vs/workbench/contrib/glyph/browser/ui/mountGlyphWorkbench.js';

const firstLaunchKey = 'glyph.firstLaunchImportShown';

/** Owns the renderer's import session. A review can apply only entries captured by that window's scan. */
export class GlyphImportContribution extends Disposable {
  static readonly ID = 'workbench.contrib.glyphImport';
  private running = false;
  private closeWizard?: () => void;
  private readonly destination: GlyphImportDestination;

  constructor(
    @IWorkbenchLayoutService private readonly layout: IWorkbenchLayoutService,
    @IStorageService storage: IStorageService,
    @INativeWorkbenchEnvironmentService environment: INativeWorkbenchEnvironmentService,
    @IPathService private readonly paths: IPathService,
    @IInstantiationService private readonly instantiation: IInstantiationService,
    @GlyphWorkbenchService private readonly glyph: GlyphWorkbenchService,
  ) {
    super();
    this.destination = this._register(this.instantiation.createInstance(GlyphImportDestination));
    if (
      !environment.skipWelcome &&
      storage.isNew(StorageScope.APPLICATION) &&
      !storage.getBoolean(firstLaunchKey, StorageScope.APPLICATION)
    ) {
      storage.store(firstLaunchKey, true, StorageScope.APPLICATION, StorageTarget.MACHINE);
      void this.open(true).catch(() => {});
    }
  }

  async open(automatic = false): Promise<void> {
    if (this.running || this.closeWizard) return;
    this.running = true;
    let reader: GlyphImportSources;
    let initial: Awaited<ReturnType<GlyphImportSources['detect']>> | undefined;
    try {
      reader = this.instantiation.createInstance(
        GlyphImportSources,
        this.paths.userHome({ preferLocal: true }),
        platform,
        env,
      );
      if (automatic) initial = await reader.detect();
    } finally {
      this.running = false;
    }
    if (initial && initial.every(source => source.entries.length === 0)) return;
    if (this._store.isDisposed) return;
    const destination = this.destination;
    const profile = destination.currentProfile();
    const root = this.layout.mainContainer;
    const host = root.ownerDocument.createElement('div');
    root.append(host);
    const entries = new Map<string, GlyphImportEntry>();
    let active = true;
    let used = false;
    const assertCurrent = () => {
      if (!active || profile.id !== destination.currentProfile().id)
        throw new Error('The active Glyph profile changed. Open the import wizard again.');
    };
    const actions: GlyphImportActions = {
      scan: async () => {
        const detected = initial ?? (await reader.detect());
        assertCurrent();
        entries.clear();
        for (const source of detected) for (const entry of source.entries) entries.set(entry.item.id, entry);
        return detected.map(source => source.view);
      },
      apply: async (selection, allowNativePrompts) => {
        assertCurrent();
        if (used) throw new Error('Review the import selection again.');
        const selected = new Map<string, GlyphImportEntry>();
        for (const { id, choices } of selection) {
          const entry = entries.get(id);
          if (!entry || selected.has(id)) throw new Error('Review the import selection again.');
          selected.set(id, reader.select(entry, choices));
        }
        used = true;
        const outcomes = new Map<string, Pick<GlyphImportResult, 'status' | 'detail'>>();
        const extensions = [];
        for (const [id, entry] of selected) {
          if (entry.data.kind === 'extension') {
            extensions.push({ id, extensionId: entry.data.extensionId, profile: entry.profile });
            continue;
          }
          let outcome: Pick<GlyphImportResult, 'status' | 'detail'>;
          try {
            assertCurrent();
            outcome =
              entry.data.kind === 'skill'
                ? await this.importSkill(reader, entry.data.directory, entry.data.manifest, assertCurrent)
                : await destination.apply(entry, profile, assertCurrent, allowNativePrompts);
          } catch {
            outcome = {
              status: 'failed',
              detail: 'Glyph couldn’t import this item. Check the destination and try again.',
            };
          }
          outcomes.set(id, outcome);
        }
        if (extensions.length > 0)
          for (const [id, outcome] of await destination.applyExtensions(
            extensions,
            profile,
            assertCurrent,
            allowNativePrompts,
          ))
            outcomes.set(id, outcome);
        return [...selected].map(([id, entry]) => ({
          id,
          label:
            entry.profile && entry.data.kind !== 'profile'
              ? `${entry.profile.name} · ${entry.item.label}`
              : entry.item.label,
          ...outcomes.get(id)!,
        }));
      },
      close: () => {
        active = false;
        this.closeWizard = undefined;
        mounted.dispose();
        host.remove();
      },
    };
    const mounted = mountGlyphImportWizard(host, actions);
    this.closeWizard = actions.close;
  }

  override dispose(): void {
    this.closeWizard?.();
    super.dispose();
  }

  private async importSkill(
    reader: GlyphImportSources,
    directory: Parameters<GlyphImportSources['currentSkillManifest']>[0],
    manifest: string,
    assertCurrent: () => void,
  ): Promise<Pick<GlyphImportResult, 'status' | 'detail'>> {
    await this.glyph.connect().catch(() => {});
    assertCurrent();
    const target = this.glyph.state.skillTargets?.find(
      candidate => candidate.scope === 'user' && !candidate.updateOnly,
    );
    if (this.glyph.state.readOnly || !target)
      return {
        status: 'skipped',
        detail: 'Open a trusted local workspace, then reopen the wizard to install this skill.',
      };
    const skillPreview = () => this.glyph.state.skillPreview;
    if (skillPreview()) return { status: 'skipped', detail: 'Finish the open skill package review, then try again.' };
    if ((await reader.currentSkillManifest(directory)) !== manifest)
      return { status: 'skipped', detail: 'The skill changed during review. Open the wizard again.' };
    assertCurrent();
    await this.glyph.previewSkill(target.id, { source: { kind: 'local', path: directory.fsPath } });
    const preview = skillPreview();
    if (!preview || preview.targetId !== target.id || preview.source !== directory.fsPath)
      return { status: 'skipped', detail: 'The skill package preview changed. Try again.' };
    try {
      assertCurrent();
      await this.glyph.applySkill(preview.id);
    } finally {
      if (skillPreview()?.id === preview.id) await this.glyph.discardSkillPreview(preview.id).catch(() => {});
    }
    return { status: 'imported' };
  }
}
