import { RunOnceScheduler, Throttler } from '#vs/base/common/async.js';
import { VSBuffer } from '#vs/base/common/buffer.js';
import { CancellationToken } from '#vs/base/common/cancellation.js';
import { groupByMap } from '#vs/base/common/collections.js';
import { CancellationError, isCancellationError } from '#vs/base/common/errors.js';
import { parse, type ParseError } from '#vs/base/common/json.js';
import { applyEdits, setProperty } from '#vs/base/common/jsonEdit.js';
import { Disposable } from '#vs/base/common/lifecycle.js';
import { joinPath } from '#vs/base/common/resources.js';
import type { URI } from '#vs/base/common/uri.js';
import { FileOperationResult, IFileService, toFileOperationResult } from '#vs/platform/files/common/files.js';
import {
  EXTENSION_IDENTIFIER_REGEX,
  IExtensionGalleryService,
} from '#vs/platform/extensionManagement/common/extensionManagement.js';
import { ILogService } from '#vs/platform/log/common/log.js';
import { IProgressService, ProgressLocation } from '#vs/platform/progress/common/progress.js';
import { IStorageService, StorageScope, StorageTarget } from '#vs/platform/storage/common/storage.js';
import {
  IUserDataProfilesService,
  type IUserDataProfile,
} from '#vs/platform/userDataProfile/common/userDataProfile.js';
import { IUserDataProfileStorageService } from '#vs/platform/userDataProfile/common/userDataProfileStorageService.js';
import {
  IExtensionManagementServerService,
  IWorkbenchExtensionManagementService,
} from '#vs/workbench/services/extensionManagement/common/extensionManagement.js';
import { ITextFileService } from '#vs/workbench/services/textfile/common/textfiles.js';
import { IUserDataProfileService } from '#vs/workbench/services/userDataProfile/common/userDataProfile.js';
import type { GlyphImportResult } from '#glyph/workbench/GlyphImportWizard.js';
import { editorSettingPaths, shortcutIdentity, type GlyphImportEntry } from './GlyphImportSources.js';

type Data = Record<string, unknown>;
type Outcome = Pick<GlyphImportResult, 'status' | 'detail'>;
interface ExtensionSelection {
  readonly id: string;
  readonly extensionId: string;
  readonly profile: GlyphImportEntry['profile'];
}
const pendingExtensionsPrefix = 'glyph.pendingExtensionImport.';

function isRecord(value: unknown): value is Data {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function settingsRecord(value: unknown): Data {
  if (!isRecord(value)) throw new Error('Expected a JSON object in the destination profile.');
  return value;
}

function settingEdits(text: string, path: readonly (string | number)[], value: unknown): string {
  return applyEdits(
    text,
    setProperty(text, [...path], value, { insertSpaces: true, tabSize: 2, eol: text.includes('\r\n') ? '\r\n' : '\n' }),
  );
}

/** Applies approved entries only to native profile resources, with revision-checked writes and native extension trust prompts. */
export class GlyphImportDestination extends Disposable {
  private readonly pendingInstalls = this._register(new Throttler());
  private readonly resumePending = this._register(
    new RunOnceScheduler(() => {
      this.installPendingForProfile(this.currentProfile());
    }, 0),
  );
  private activation = 0;

  constructor(
    @IFileService private readonly files: IFileService,
    @ITextFileService private readonly textFiles: ITextFileService,
    @IUserDataProfileService private readonly activeProfile: IUserDataProfileService,
    @IUserDataProfilesService private readonly profiles: IUserDataProfilesService,
    @IExtensionGalleryService private readonly gallery: IExtensionGalleryService,
    @IWorkbenchExtensionManagementService private readonly extensions: IWorkbenchExtensionManagementService,
    @IExtensionManagementServerService private readonly extensionServers: IExtensionManagementServerService,
    @IUserDataProfileStorageService private readonly profileStorage: IUserDataProfileStorageService,
    @ILogService private readonly log: ILogService,
    @IStorageService private readonly storage: IStorageService,
    @IProgressService private readonly progress: IProgressService,
  ) {
    super();
    this._register(
      this.activeProfile.onDidChangeCurrentProfile(() => {
        this.activation++;
        this.resumePending.schedule();
      }),
    );
    this._register(
      this.storage.onDidChangeValue(
        StorageScope.PROFILE,
        undefined,
        this._store,
      )(({ key }) => {
        // Code OSS publishes the incoming profile's keys after its storage has loaded.
        if (
          key.startsWith(this.pendingExtensionKey(this.currentProfile(), '')) &&
          this.storage.getBoolean(key, StorageScope.PROFILE)
        )
          this.resumePending.schedule();
      }),
    );
    this.resumePending.schedule();
  }

  async apply(
    entry: GlyphImportEntry,
    profile: IUserDataProfile,
    assertCurrent: () => void,
    allowNativePrompts: () => void,
  ): Promise<Outcome> {
    assertCurrent();
    const data = entry.data;
    if (data.kind === 'extension') {
      const selected = await this.applyExtensions(
        [{ id: entry.item.id, extensionId: data.extensionId, profile: entry.profile }],
        profile,
        assertCurrent,
        allowNativePrompts,
      );
      return selected.get(entry.item.id)!;
    }
    const selected = entry.profile ? await this.importedProfile(entry.profile, assertCurrent) : profile;
    switch (data.kind) {
      case 'settings':
        return this.updateJson(
          selected.settingsResource,
          '{}',
          (text, value) => {
            const existing = settingsRecord(value);
            return editorSettingPaths(data.settings).reduce((current, [path, setting]) => {
              const [key, nested] = path;
              if (!Object.hasOwn(existing, key)) return settingEdits(current, path, setting);
              const group = existing[key];
              return nested && isRecord(group) && !Object.hasOwn(group, nested)
                ? settingEdits(current, path, setting)
                : current;
            }, text);
          },
          assertCurrent,
        );
      case 'keybindings':
        return this.updateJson(
          selected.keybindingsResource,
          '[]',
          (text, value) => {
            if (!Array.isArray(value)) throw new Error('Expected keybindings in the destination profile.');
            // Preserve source order so a shortcut removal and its replacement stay together.
            const existingShortcuts = new Set(value.map(binding => shortcutIdentity(binding)));
            return data.keybindings.reduce((current, binding) => {
              if (existingShortcuts.has(shortcutIdentity(binding))) return current;
              return applyEdits(
                current,
                setProperty(current, [-1], binding, {
                  tabSize: 2,
                  insertSpaces: true,
                  eol: text.includes('\r\n') ? '\r\n' : '\n',
                }),
              );
            }, text);
          },
          assertCurrent,
        );
      case 'mcp':
        return this.updateJson(
          selected.mcpResource,
          '{}',
          (text, value) => {
            const current = settingsRecord(value);
            if (current.servers !== undefined && Object.hasOwn(settingsRecord(current.servers), data.name)) return text;
            return settingEdits(text, ['servers', data.name], data.server);
          },
          assertCurrent,
        );
      case 'task':
        return this.updateJson(
          selected.tasksResource,
          '{"version":"2.0.0"}',
          (text, value) => {
            const current = settingsRecord(value);
            const entries: unknown = current[data.section];
            const field = data.section === 'tasks' ? 'label' : 'id';
            if (entries !== undefined && !Array.isArray(entries))
              throw new Error('Expected a task list in the destination profile.');
            if (entries?.some(existing => isRecord(existing) && existing[field] === data.value[field])) return text;
            const versioned = current.version === undefined ? settingEdits(text, ['version'], '2.0.0') : text;
            return entries
              ? settingEdits(versioned, [data.section, -1], data.value)
              : settingEdits(versioned, [data.section], [data.value]);
          },
          assertCurrent,
        );
      case 'snippet':
      case 'prompt': {
        const resource = joinPath(data.kind === 'prompt' ? selected.promptsHome : selected.snippetsHome, data.file);
        if (await this.files.exists(resource))
          return { status: 'skipped', detail: `A ${data.kind} file with that name already exists.` };
        assertCurrent();
        if (this.textFiles.isDirty(resource)) throw new Error('Save open profile files before importing.');
        await this.files.createFile(resource, VSBuffer.fromString(data.text), { overwrite: false });
        return { status: 'imported' };
      }
      case 'profile':
        return { status: 'imported', detail: `Available as ${selected.name} in Profiles.` };
      case 'skill':
        throw new Error('The skill package installer owns skill imports.');
    }
  }

  currentProfile(): IUserDataProfile {
    return this.activeProfile.currentProfile;
  }

  async applyExtensions(
    entries: ExtensionSelection[],
    profile: IUserDataProfile,
    assertCurrent: () => void,
    allowNativePrompts: () => void,
  ): Promise<ReadonlyMap<string, Outcome>> {
    const results = new Map<string, Outcome>();
    const active: ExtensionSelection[] = [];
    for (const group of groupByMap(entries, entry => entry.profile?.id).values()) {
      try {
        const source = group[0]?.profile;
        const target = source ? await this.importedProfile(source, assertCurrent) : profile;
        if (target.id === profile.id) {
          active.push(...group);
          continue;
        }
        await this.profileStorage.withProfileScopedStorageService(target, async storage => {
          assertCurrent();
          for (const entry of group)
            storage.store(
              this.pendingExtensionKey(target, entry.extensionId),
              true,
              StorageScope.PROFILE,
              StorageTarget.MACHINE,
            );
        });
        for (const entry of group)
          results.set(entry.id, { status: 'queued', detail: `Installs when you open the ${target.name} profile.` });
      } catch (error) {
        this.log.warn('Could not queue Glyph extension imports', error);
        for (const entry of group)
          results.set(entry.id, { status: 'failed', detail: 'Glyph couldn’t queue this extension for its profile.' });
      }
    }
    if (active.length > 0) {
      const ids = [...new Set(active.map(entry => entry.extensionId))];
      try {
        const outcomes = await this.installExtensions(ids, profile, assertCurrent, allowNativePrompts);
        for (const entry of active) results.set(entry.id, outcomes.get(entry.extensionId)!);
      } catch (error) {
        this.log.warn('Could not finish Glyph extension imports', error);
        for (const entry of active)
          results.set(entry.id, {
            status: 'failed',
            detail: 'Glyph couldn’t finish this extension import. Try again.',
          });
      }
    }
    return results;
  }

  private pendingExtensionKey(profile: IUserDataProfile, extensionId: string): string {
    return `${pendingExtensionsPrefix}${profile.id}.${extensionId}`;
  }

  private installPendingForProfile(profile: IUserDataProfile): void {
    const activation = this.activation;
    const isActive = () => !this._store.isDisposed && this.activation === activation;
    const assertActive = () => {
      if (!isActive()) throw new CancellationError();
    };
    const prefix = this.pendingExtensionKey(profile, '');
    void this.pendingInstalls
      .queue(async () => {
        if (!isActive() || !this.storage.hasScope(profile)) return;
        const ids = await this.profileStorage.withProfileScopedStorageService(profile, async storage =>
          storage
            .keys(StorageScope.PROFILE, StorageTarget.MACHINE)
            .filter(key => key.startsWith(prefix))
            .map(key => key.slice(prefix.length))
            .filter(id => EXTENSION_IDENTIFIER_REGEX.test(id)),
        );
        if (ids.length === 0 || !this.extensionServers.localExtensionManagementServer || !this.gallery.isEnabled())
          return;
        assertActive();
        await this.progress.withProgress(
          { location: ProgressLocation.Notification, title: `Installing imported extensions for ${profile.name}` },
          async () => {
            const results = await this.installExtensions(ids, profile, assertActive);
            const completed = [...results]
              .filter(([, outcome]) => outcome.status !== 'failed')
              .map(([id]): [string, undefined] => [this.pendingExtensionKey(profile, id), undefined]);
            if (completed.length > 0)
              await this.profileStorage.updateStorageData(profile, new Map(completed), StorageTarget.MACHINE);
          },
        );
      })
      .catch((error: unknown) => {
        if (!isCancellationError(error)) this.log.warn('Could not resume Glyph extension imports', error);
      });
  }

  private async importedProfile(
    source: NonNullable<GlyphImportEntry['profile']>,
    assertCurrent: () => void,
  ): Promise<IUserDataProfile> {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source.id));
    const id =
      'glyph-import-' +
      Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 20);
    assertCurrent();
    const existing = this.profiles.profiles.find(profile => profile.id === id);
    if (existing) return existing;
    const names = new Set(this.profiles.profiles.map(profile => profile.name.toLowerCase()));
    const fallback = `${source.name} (${source.sourceLabel})`;
    let name = names.has(source.name.toLowerCase()) ? fallback : source.name;
    for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = `${fallback} ${suffix}`;
    return this.profiles.createProfile(id, name, source.icon ? { icon: source.icon } : undefined);
  }

  private async installExtensions(
    ids: readonly string[],
    profile: IUserDataProfile,
    assertCurrent: () => void,
    allowNativePrompts?: () => void,
  ): Promise<Map<string, Outcome>> {
    assertCurrent();
    const results = new Map<string, Outcome>();
    const local = this.extensionServers.localExtensionManagementServer;
    if (!local || !this.gallery.isEnabled())
      return new Map(
        ids.map(id => [id, { status: 'skipped', detail: 'The Glyph extension registry is unavailable.' }]),
      );
    const installed = await local.extensionManagementService.getInstalled(undefined, profile.extensionsResource);
    const installedIds = new Set(installed.map(extension => extension.identifier.id.toLowerCase()));
    const missingIds = ids.filter(id => {
      if (!installedIds.has(id)) return true;
      results.set(id, { status: 'skipped', detail: 'Already installed in this profile.' });
      return false;
    });
    if (missingIds.length === 0) return results;
    const gallery = await this.gallery.getExtensions(
      missingIds.map(id => ({ id })),
      { compatible: true },
      CancellationToken.None,
    );
    const byId = new Map(gallery.map(extension => [extension.identifier.id.toLowerCase(), extension]));
    const options = {
      profileLocation: profile.extensionsResource,
      donotIncludePackAndDependencies: true,
      isMachineScoped: true,
    };
    const extensions = missingIds.flatMap(id => {
      const extension = byId.get(id);
      if (extension) return [{ id, extension, options }];
      results.set(id, {
        status: 'skipped',
        detail: 'A compatible version is unavailable in the Glyph extension registry.',
      });
      return [];
    });
    if (extensions.length === 0) return results;

    assertCurrent();
    allowNativePrompts?.();
    const untrusted = extensions.filter(
      ({ extension }) => !extension.private && !this.extensions.isPublisherTrusted(extension),
    );
    if (untrusted.length > 0) {
      try {
        await this.extensions.requestPublisherTrust(untrusted);
      } catch (error) {
        assertCurrent();
        const outcome: Outcome = isCancellationError(error)
          ? { status: 'skipped', detail: 'Publisher trust was declined.' }
          : {
              status: 'failed',
              detail: 'Glyph couldn’t complete publisher review. Try importing these extensions again.',
            };
        for (const { id } of untrusted) results.set(id, outcome);
      }
    }
    for (const { id, extension } of extensions) {
      if (results.has(id)) continue;
      assertCurrent();
      try {
        await this.extensions.installFromGallery(extension, options, [local], assertCurrent);
        results.set(id, { status: 'imported' });
      } catch (error) {
        assertCurrent();
        if (!isCancellationError(error)) this.log.warn('Glyph extension import failed', id, error);
        results.set(
          id,
          isCancellationError(error)
            ? { status: 'skipped', detail: 'Extension installation was canceled.' }
            : { status: 'failed', detail: 'Glyph couldn’t install this extension. Try again.' },
        );
      }
    }
    return results;
  }

  private async updateJson(
    resource: URI,
    initial: string,
    transform: (text: string, value: unknown) => string,
    assertCurrent: () => void,
  ): Promise<Outcome> {
    const file = await this.files.readFile(resource, { limits: { size: 1024 * 1024 } }).catch((error: unknown) => {
      if (!(error instanceof Error) || toFileOperationResult(error) !== FileOperationResult.FILE_NOT_FOUND) throw error;
      return undefined;
    });
    const before = file?.value.toString() || initial;
    const errors: ParseError[] = [];
    const value: unknown = parse(before, errors, { allowEmptyContent: true, allowTrailingComma: true });
    if (errors.length > 0) throw new Error('Fix the JSON in the destination profile and try again.');
    const after = transform(before, value ?? JSON.parse(initial));
    if (before === after) return { status: 'skipped', detail: 'The destination already has these entries.' };
    assertCurrent();
    if (this.textFiles.isDirty(resource)) throw new Error('Save open profile files before importing.');
    const content = VSBuffer.fromString(after.endsWith('\n') ? after : after + '\n');
    if (file) await this.files.writeFile(resource, content, { etag: file.etag, mtime: file.mtime });
    else await this.files.createFile(resource, content, { overwrite: false });
    return { status: 'imported' };
  }
}
