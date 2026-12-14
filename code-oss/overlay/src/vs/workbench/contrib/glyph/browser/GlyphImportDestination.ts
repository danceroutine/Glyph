import { VSBuffer } from '#vs/base/common/buffer.js';
import { CancellationToken } from '#vs/base/common/cancellation.js';
import { parse, type ParseError } from '#vs/base/common/json.js';
import { applyEdits, setProperty } from '#vs/base/common/jsonEdit.js';
import { joinPath } from '#vs/base/common/resources.js';
import type { URI } from '#vs/base/common/uri.js';
import { FileOperationResult, IFileService, toFileOperationResult } from '#vs/platform/files/common/files.js';
import { IExtensionGalleryService } from '#vs/platform/extensionManagement/common/extensionManagement.js';
import {
  IUserDataProfilesService,
  type IUserDataProfile,
} from '#vs/platform/userDataProfile/common/userDataProfile.js';
import {
  IExtensionManagementServerService,
  IWorkbenchExtensionManagementService,
} from '#vs/workbench/services/extensionManagement/common/extensionManagement.js';
import { ITextFileService } from '#vs/workbench/services/textfile/common/textfiles.js';
import { IUserDataProfileService } from '#vs/workbench/services/userDataProfile/common/userDataProfile.js';
import type { GlyphImportResult } from '#glyph/workbench/GlyphImportWizard.js';
import type { GlyphImportEntry } from './GlyphImportSources.js';

type Data = Record<string, unknown>;
type Outcome = Pick<GlyphImportResult, 'status' | 'detail'>;

function isRecord(value: unknown): value is Data {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function settingsRecord(value: unknown): Data {
  if (!isRecord(value)) throw new Error('Expected a JSON object in the destination profile.');
  return value;
}

function settingEdits(text: string, path: readonly string[], value: unknown): string {
  return applyEdits(
    text,
    setProperty(text, [...path], value, { insertSpaces: true, tabSize: 2, eol: text.includes('\r\n') ? '\r\n' : '\n' }),
  );
}

function shortcutIdentity(binding: unknown): string | undefined {
  if (!binding || typeof binding !== 'object' || !('key' in binding) || typeof binding.key !== 'string') return;
  const when = 'when' in binding && typeof binding.when === 'string' ? binding.when.trim() : '';
  return JSON.stringify([binding.key.toLowerCase().trim().replaceAll(/\s+/gu, ' '), when]);
}

/** Applies approved entries only to native profile resources, with revision-checked writes and native extension trust prompts. */
export class GlyphImportDestination {
  constructor(
    @IFileService private readonly files: IFileService,
    @ITextFileService private readonly textFiles: ITextFileService,
    @IUserDataProfileService private readonly activeProfile: IUserDataProfileService,
    @IUserDataProfilesService private readonly profiles: IUserDataProfilesService,
    @IExtensionGalleryService private readonly gallery: IExtensionGalleryService,
    @IWorkbenchExtensionManagementService private readonly extensions: IWorkbenchExtensionManagementService,
    @IExtensionManagementServerService private readonly extensionServers: IExtensionManagementServerService,
  ) {}

  async apply(
    entry: GlyphImportEntry,
    profile: IUserDataProfile,
    assertCurrent: () => void,
    allowNativePrompts: () => void,
  ): Promise<Outcome> {
    assertCurrent();
    const selected = entry.profile ? await this.importedProfile(entry.profile, assertCurrent) : profile;
    const data = entry.data;
    switch (data.kind) {
      case 'settings':
        return this.updateJson(
          selected.settingsResource,
          '{}',
          (text, value) =>
            Object.entries(data.settings).reduce(
              (current, [key, setting]) =>
                Object.hasOwn(settingsRecord(value), key) ? current : settingEdits(current, [key], setting),
              text,
            ),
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
      case 'snippet': {
        const resource = joinPath(selected.snippetsHome, data.file);
        if (await this.files.exists(resource))
          return { status: 'skipped', detail: 'A snippet file with that name already exists.' };
        assertCurrent();
        if (this.textFiles.isDirty(resource)) throw new Error('Save open profile files before importing.');
        await this.files.createFile(resource, VSBuffer.fromString(data.text), { overwrite: false });
        return { status: 'imported' };
      }
      case 'profile':
        return { status: 'imported', detail: `Available as ${selected.name} in Profiles.` };
      case 'extension':
        return this.installExtension(data.extensionId, selected, assertCurrent, allowNativePrompts);
      case 'skill':
        throw new Error('The skill package installer owns skill imports.');
    }
  }

  currentProfile(): IUserDataProfile {
    return this.activeProfile.currentProfile;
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
    return this.profiles.createProfile(id, name);
  }

  private async installExtension(
    id: string,
    profile: IUserDataProfile,
    assertCurrent: () => void,
    allowNativePrompts: () => void,
  ): Promise<Outcome> {
    const local = this.extensionServers.localExtensionManagementServer;
    if (!local || !this.gallery.isEnabled())
      return { status: 'skipped', detail: 'The Glyph extension registry is unavailable.' };
    const installed = await local.extensionManagementService.getInstalled(undefined, profile.extensionsResource);
    if (installed.some(extension => extension.identifier.id.toLowerCase() === id))
      return { status: 'skipped', detail: 'Already installed in this profile.' };
    const gallery = await this.gallery.getExtensions([{ id }], { compatible: true }, CancellationToken.None);
    const extension = gallery.find(item => item.identifier.id.toLowerCase() === id);
    if (!extension)
      return { status: 'skipped', detail: 'A compatible version is unavailable in the Glyph extension registry.' };
    assertCurrent();
    allowNativePrompts();
    await this.extensions.installFromGallery(
      extension,
      { profileLocation: profile.extensionsResource, donotIncludePackAndDependencies: true, isMachineScoped: true },
      [local],
    );
    return { status: 'imported' };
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
