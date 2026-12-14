import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { VSBuffer } from '#vs/base/common/buffer.js';
import { URI } from '#vs/base/common/uri.js';
import { FileService } from '#vs/platform/files/common/fileService.js';
import { InMemoryFileSystemProvider } from '#vs/platform/files/common/inMemoryFilesystemProvider.js';
import { NullLogService } from '#vs/platform/log/common/log.js';
import type { IUserDataProfile } from '#vs/platform/userDataProfile/common/userDataProfile.js';
import { GlyphImportDestination } from '#vs/workbench/contrib/glyph/browser/GlyphImportDestination.js';
import type { GlyphImportEntry } from '#vs/workbench/contrib/glyph/browser/GlyphImportSources.js';

function destination() {
  const files = new FileService(new NullLogService());
  const provider = new InMemoryFileSystemProvider();
  files.registerProvider('file', provider);
  onTestFinished(() => {
    files.dispose();
    provider.dispose();
  });
  const profile = {
    id: 'active',
    name: 'Default',
    settingsResource: URI.file('/profile/settings.json'),
    keybindingsResource: URI.file('/profile/keybindings.json'),
    mcpResource: URI.file('/profile/mcp.json'),
    snippetsHome: URI.file('/profile/snippets'),
    extensionsResource: URI.file('/profile/extensions.json'),
  } as IUserDataProfile;
  const text = { isDirty: vi.fn(() => false) };
  const profiles = {
    profiles: [profile],
    createProfile: vi.fn(async (id: string, name: string) => {
      const next = { ...profile, id, name, settingsResource: URI.file('/new/settings.json') };
      profiles.profiles.push(next);
      return next;
    }),
  };
  const galleryExtension = { identifier: { id: 'fixture.extension' } };
  const local = {
    extensionManagementService: { getInstalled: vi.fn(async (): Promise<(typeof galleryExtension)[]> => []) },
  };
  const servers = { localExtensionManagementServer: local as typeof local | undefined };
  const gallery = { isEnabled: vi.fn(() => true), getExtensions: vi.fn(async () => [galleryExtension]) };
  const extensions = { installFromGallery: vi.fn(async () => {}) };
  const importer = new GlyphImportDestination(
    files,
    text as never,
    { currentProfile: profile } as never,
    profiles as never,
    gallery as never,
    extensions as never,
    servers as never,
  );
  return {
    files,
    profile,
    text,
    profiles,
    local,
    servers,
    gallery,
    extensions,
    galleryExtension,
    currentProfile: () => importer.currentProfile(),
    read: async (resource: URI) => (await files.readFile(resource)).value.toString(),
    apply: (data: GlyphImportEntry['data'], source?: GlyphImportEntry['profile'], show = () => {}) =>
      importer.apply(
        { item: { id: 'id', label: 'Item', kind: data.kind }, ...(source ? { profile: source } : {}), data },
        profile,
        () => {},
        show,
      ),
  };
}

describe(GlyphImportDestination, () => {
  describe(GlyphImportDestination.prototype.apply, () => {
    it('adds missing settings, shortcuts, and server definitions while retaining existing entries', async () => {
      const fixture = destination();
      const { profile, files } = fixture;
      await files.createFile(
        profile.settingsResource,
        VSBuffer.fromString('{\n  // preserve me\n  "editor.fontSize": 16,\n}'),
      );
      await files.createFile(
        profile.keybindingsResource,
        VSBuffer.fromString('[{"key":"ctrl+k","command":"existing"}]'),
      );
      expect(
        await fixture.apply({
          kind: 'settings',
          settings: { 'editor.fontSize': 13, 'files.trimTrailingWhitespace': true },
        }),
      ).toMatchObject({ status: 'imported' });
      expect(await fixture.read(profile.settingsResource)).toContain('// preserve me');
      expect(await fixture.read(profile.settingsResource)).toContain('"editor.fontSize": 16');
      expect(await fixture.read(profile.settingsResource)).toContain('"files.trimTrailingWhitespace": true');
      await fixture.apply({
        kind: 'keybindings',
        keybindings: [
          { key: 'Ctrl+K', command: 'other' },
          { key: 'ctrl+l', command: 'new' },
        ],
      });
      expect(JSON.parse(await fixture.read(profile.keybindingsResource))).toEqual([
        { key: 'ctrl+k', command: 'existing' },
        { key: 'ctrl+l', command: 'new' },
      ]);
      const mcp = { kind: 'mcp', name: 'docs', server: { type: 'http', url: 'https://example.test/mcp' } } as const;
      expect(await fixture.apply(mcp)).toEqual({ status: 'imported' });
      expect(await fixture.apply(mcp)).toMatchObject({ status: 'skipped' });
      expect(JSON.parse(await fixture.read(profile.mcpResource))).toEqual({ servers: { docs: mcp.server } });
    });

    it('imports a shortcut removal and its replacement in order exactly once', async () => {
      const { apply, profile, read } = destination();
      const shortcuts = {
        kind: 'keybindings',
        keybindings: [
          { key: 'cmd+s', command: '-workbench.action.files.save' },
          { key: 'cmd+s', command: 'workbench.action.files.saveAs' },
        ],
      } as const;

      await expect(apply(shortcuts)).resolves.toEqual({ status: 'imported' });
      const saved = await read(profile.keybindingsResource);
      expect(JSON.parse(saved)).toEqual(shortcuts.keybindings);
      await expect(apply(shortcuts)).resolves.toMatchObject({ status: 'skipped' });
      expect(await read(profile.keybindingsResource)).toBe(saved);
    });

    it('preserves existing shortcuts and the order of incoming rules for other conditions', async () => {
      const { apply, files, profile, read } = destination();
      const existing = { key: 'ctrl+k', when: 'terminalFocus', command: 'existing' };
      await files.createFile(profile.keybindingsResource, VSBuffer.fromString(JSON.stringify([existing])));
      const first = { key: 'ctrl+k', when: 'editorTextFocus', command: 'first' };
      const last = { key: 'ctrl+k', when: 'editorTextFocus', command: 'last' };

      await apply({
        kind: 'keybindings',
        keybindings: [
          { key: 'Ctrl+K', when: 'terminalFocus', command: '-default' },
          first,
          { key: 'ctrl+k', when: 'terminalFocus', command: 'replacement' },
          last,
        ],
      });
      expect(JSON.parse(await read(profile.keybindingsResource))).toEqual([existing, first, last]);
    });

    it('keeps the active profile untouched when importing a named profile', async () => {
      const fixture = destination();
      fixture.profiles.profiles.push({ ...fixture.profile, id: 'different', name: 'Default (Visual Studio Code)' });
      const source = { id: 'vscode/work', name: 'Default', sourceLabel: 'Visual Studio Code' };
      await fixture.apply({ kind: 'profile' }, source);
      await fixture.apply({ kind: 'settings', settings: { 'editor.wordWrap': 'on' } }, source);
      expect(fixture.profiles.createProfile).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/^glyph-import-/u),
        'Default (Visual Studio Code) 2',
      );
      expect(fixture.currentProfile().name).toBe('Default');
      expect(await fixture.files.exists(fixture.profile.settingsResource)).toBe(false);
      expect(JSON.parse(await fixture.read(URI.file('/new/settings.json')))).toEqual({ 'editor.wordWrap': 'on' });
      await expect(
        fixture.apply({ kind: 'profile' }, { id: 'cursor/research', name: 'Research', sourceLabel: 'Cursor' }),
      ).resolves.toEqual({ status: 'imported', detail: 'Available as Research in Profiles.' });
    });

    it('uses the local extension installer and allows it to request publisher trust', async () => {
      const fixture = destination();
      const show = vi.fn();
      expect(await fixture.apply({ kind: 'extension', extensionId: 'fixture.extension' }, undefined, show)).toEqual({
        status: 'imported',
      });
      expect(show).toHaveBeenCalledOnce();
      expect(fixture.extensions.installFromGallery).toHaveBeenCalledExactlyOnceWith(
        fixture.galleryExtension,
        expect.objectContaining({ profileLocation: fixture.profile.extensionsResource }),
        [fixture.local],
      );
    });

    it('leaves a dirty destination file alone', async () => {
      const fixture = destination();
      fixture.text.isDirty.mockReturnValue(true);
      await expect(fixture.apply({ kind: 'settings', settings: { 'editor.fontSize': 12 } })).rejects.toThrow(
        'Save open profile files',
      );
      expect(await fixture.files.exists(fixture.profile.settingsResource)).toBe(false);
    });

    it('copies a snippet once and preserves saved and unsaved snippets', async () => {
      const fixture = destination();
      const snippet = { kind: 'snippet', file: 'javascript.json', text: '{"example":{}}' } as const;
      await expect(fixture.apply(snippet)).resolves.toEqual({ status: 'imported' });
      await expect(fixture.apply({ ...snippet, text: '{}' })).resolves.toEqual({
        status: 'skipped',
        detail: 'A snippet file with that name already exists.',
      });
      expect(await fixture.read(URI.file('/profile/snippets/javascript.json'))).toBe(snippet.text);
      fixture.text.isDirty.mockReturnValue(true);
      await expect(fixture.apply({ ...snippet, file: 'typescript.json' })).rejects.toThrow('Save open profile files');
    });

    it('skips unavailable extensions and extensions already installed in the target profile', async () => {
      const fixture = destination();
      const extension = { kind: 'extension', extensionId: 'fixture.extension' } as const;
      fixture.servers.localExtensionManagementServer = undefined;
      await expect(fixture.apply(extension)).resolves.toMatchObject({
        status: 'skipped',
        detail: expect.stringMatching(/registry is unavailable/u),
      });
      fixture.servers.localExtensionManagementServer = fixture.local;
      fixture.gallery.isEnabled.mockReturnValueOnce(false);
      await expect(fixture.apply(extension)).resolves.toMatchObject({
        status: 'skipped',
        detail: expect.stringMatching(/registry is unavailable/u),
      });
      fixture.local.extensionManagementService.getInstalled.mockResolvedValueOnce([fixture.galleryExtension]);
      await expect(fixture.apply(extension)).resolves.toMatchObject({
        status: 'skipped',
        detail: expect.stringMatching(/Already installed/u),
      });
      fixture.gallery.getExtensions.mockResolvedValueOnce([]);
      await expect(fixture.apply(extension)).resolves.toMatchObject({
        status: 'skipped',
        detail: expect.stringMatching(/compatible version/u),
      });
      expect(fixture.extensions.installFromGallery).not.toHaveBeenCalled();
    });

    it('retains platform line endings and considers the shortcut condition when merging', async () => {
      const { apply, files, profile, read } = destination();
      await files.createFile(profile.settingsResource, VSBuffer.fromString('{\r\n  // retained\r\n}\r\n'));
      await apply({ kind: 'settings', settings: { 'editor.fontSize': 16 } });
      expect(await read(profile.settingsResource)).toContain('// retained\r\n');
      await files.createFile(
        profile.keybindingsResource,
        VSBuffer.fromString(
          '[\r\n  null, "legacy", {}, {"key":4}, {"key":"ctrl+k","when":false},\r\n  {"key":"ctrl+k","when":"focus"}\r\n]\r\n',
        ),
      );
      await apply({
        kind: 'keybindings',
        keybindings: [
          { key: 'Ctrl+K ', when: ' focus ', command: 'existing-condition' },
          { key: 'ctrl+k', when: 'editorFocus', command: 'new-condition' },
        ],
      });
      const saved = await read(profile.keybindingsResource);
      expect(saved).toContain('new-condition');
      expect(saved).not.toContain('existing-condition');
      expect(saved).toMatch(/\r\n$/u);
    });

    it('leaves invalid files alone and accepts a comment-only settings file', async () => {
      const { apply, files, profile, read } = destination();
      const settings = { kind: 'settings', settings: { 'editor.fontSize': 16 } } as const;
      await files.createFile(profile.settingsResource, VSBuffer.fromString('// local settings\n'));
      await expect(apply(settings)).resolves.toEqual({ status: 'imported' });
      expect(await read(profile.settingsResource)).toContain('// local settings');
      await files.writeFile(profile.settingsResource, VSBuffer.fromString('[]'));
      await expect(apply(settings)).rejects.toThrow('Expected a JSON object');
      await files.writeFile(profile.settingsResource, VSBuffer.fromString('{'));
      await expect(apply(settings)).rejects.toThrow('Fix the JSON');
      expect(await read(profile.settingsResource)).toBe('{');
      await files.createFile(profile.keybindingsResource, VSBuffer.fromString('{}'));
      await expect(apply({ kind: 'keybindings', keybindings: [{ key: 'ctrl+s', command: 'save' }] })).rejects.toThrow(
        'Expected keybindings',
      );
      vi.spyOn(files, 'readFile').mockRejectedValueOnce(new Error('File is unavailable'));
      await expect(apply(settings)).rejects.toThrow('File is unavailable');
      await expect(apply({ kind: 'skill', directory: URI.file('/outside'), manifest: '' })).rejects.toThrow(
        'The skill package installer owns skill imports',
      );
    });
  });
});
