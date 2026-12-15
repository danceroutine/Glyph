import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { VSBuffer } from '#vs/base/common/buffer.js';
import { Emitter } from '#vs/base/common/event.js';
import { DeferredPromise } from '#vs/base/common/async.js';
import { CancellationError } from '#vs/base/common/errors.js';
import { URI } from '#vs/base/common/uri.js';
import { FileService } from '#vs/platform/files/common/fileService.js';
import { InMemoryFileSystemProvider } from '#vs/platform/files/common/inMemoryFilesystemProvider.js';
import { NullLogService } from '#vs/platform/log/common/log.js';
import { InMemoryStorageService, StorageScope, StorageTarget } from '#vs/platform/storage/common/storage.js';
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
    tasksResource: URI.file('/profile/tasks.json'),
    promptsHome: URI.file('/profile/prompts'),
    extensionsResource: URI.file('/profile/extensions.json'),
  } as IUserDataProfile;
  const changes = new Emitter<{ profile: IUserDataProfile }>();
  const storageChanges = new Emitter<{ key: string }>();
  const loadingStorage = new InMemoryStorageService();
  const active = { currentProfile: profile, onDidChangeCurrentProfile: changes.event };
  let loadingProfile: string | undefined;
  const activate = (next: IUserDataProfile, storageReady = true) => {
    loadingProfile = storageReady ? undefined : next.id;
    active.currentProfile = next;
    changes.fire({ profile: next });
  };
  const storages = new Map<string, InMemoryStorageService>();
  const storageFor = (target: IUserDataProfile) => {
    let storage = storages.get(target.id);
    if (!storage) {
      storage = new InMemoryStorageService();
      storages.set(target.id, storage);
    }
    return storage;
  };
  const profileStorage = {
    withProfileScopedStorageService: vi.fn(
      async <T>(target: IUserDataProfile, fn: (service: InMemoryStorageService) => Promise<T>) =>
        fn(target.id === loadingProfile ? loadingStorage : storageFor(target)),
    ),
    updateStorageData: vi.fn(async (target: IUserDataProfile, items: Map<string, string | undefined>) => {
      for (const [key, value] of items)
        storageFor(target).store(key, value, StorageScope.PROFILE, StorageTarget.MACHINE);
    }),
  };
  const storage = {
    hasScope: vi.fn((target: IUserDataProfile) => target.id === active.currentProfile.id),
    onDidChangeValue: () => storageChanges.event,
    getBoolean: (key: string, scope: StorageScope) => storageFor(active.currentProfile).getBoolean(key, scope),
  };
  const progress = {
    withProgress: vi.fn(async (_options: unknown, run: () => Promise<void>) => run()),
  };
  const log = new NullLogService();
  vi.spyOn(log, 'warn');
  const text = { isDirty: vi.fn(() => false) };
  const profiles = {
    profiles: [profile],
    createProfile: vi.fn(async (id: string, name: string, options?: { icon?: string }) => {
      const next = {
        ...profile,
        id,
        name,
        icon: options?.icon,
        settingsResource: URI.file('/new/settings.json'),
        tasksResource: URI.file('/new/tasks.json'),
        promptsHome: URI.file('/new/prompts'),
        extensionsResource: URI.file('/new/extensions.json'),
      };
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
  const extensions = {
    isPublisherTrusted: vi.fn((_extension: typeof galleryExtension) => false),
    requestPublisherTrust: vi.fn(async () => {}),
    installFromGallery: vi.fn(
      async (_extension: unknown, _options: unknown, _servers: unknown, beforeInstall: () => void) => {
        beforeInstall();
      },
    ),
  };
  const createImporter = () =>
    new GlyphImportDestination(
      files,
      text as never,
      active as never,
      profiles as never,
      gallery as never,
      extensions as never,
      servers as never,
      profileStorage as never,
      log,
      storage as never,
      progress as never,
    );
  const importer = createImporter();
  onTestFinished(() => {
    importer.dispose();
    changes.dispose();
    storageChanges.dispose();
    loadingStorage.dispose();
    for (const profileStore of storages.values()) profileStore.dispose();
  });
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
    activate,
    profileStorage,
    progress,
    storage,
    storageChanges,
    log,
    finishLoadingProfile: () => {
      loadingProfile = undefined;
      for (const key of storageFor(active.currentProfile).keys(StorageScope.PROFILE, StorageTarget.MACHINE))
        storageChanges.fire({ key });
    },
    applyExtensions: (entries: Parameters<GlyphImportDestination['applyExtensions']>[0], show = () => {}) =>
      importer.applyExtensions(entries, profile, () => {}, show),
    restart: (next: IUserDataProfile) => {
      importer.dispose();
      active.currentProfile = next;
      const restarted = createImporter();
      onTestFinished(() => {
        restarted.dispose();
      });
    },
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
    it('merges distinct language settings and initializes valid task lists without a version', async () => {
      const { files, profile, apply, read } = destination();
      await files.createFile(profile.settingsResource, VSBuffer.fromString('{"[vue]":{"editor.fontSize":16}}'));
      await apply({ kind: 'settings', settings: { '[vue]': { 'editor.fontSize': 13, 'editor.tabSize': 4 } } });
      expect(JSON.parse(await read(profile.settingsResource))).toEqual({
        '[vue]': { 'editor.fontSize': 16, 'editor.tabSize': 4 },
      });
      const task = { kind: 'task', section: 'tasks', value: { label: 'Build' } } as const;
      await files.createFile(profile.tasksResource, VSBuffer.fromString('{"tasks":"invalid"}'));
      await expect(apply(task)).rejects.toThrow('Expected a task list');
      await files.writeFile(profile.tasksResource, VSBuffer.fromString('{"tasks":[]}'));
      await expect(apply(task)).resolves.toMatchObject({ status: 'imported' });
      expect(JSON.parse(await read(profile.tasksResource))).toEqual({ tasks: [task.value], version: '2.0.0' });
    });

    it('keeps selected tasks, task inputs, and prompts in their named profile', async () => {
      const { apply, read, files, profiles, profile } = destination();
      const source = { id: 'cursor/django', name: 'Django', sourceLabel: 'Cursor', icon: 'code' };
      const runTests = { label: 'Run tests', type: 'shell', command: 'pytest' };
      const lint = { label: 'Lint', type: 'shell', command: 'ruff check' };
      const query = { id: 'pattern', type: 'promptString' };
      await expect(apply({ kind: 'task', section: 'tasks', value: runTests }, source)).resolves.toMatchObject({
        status: 'imported',
      });
      await expect(apply({ kind: 'task', section: 'tasks', value: lint }, source)).resolves.toMatchObject({
        status: 'imported',
      });
      await expect(apply({ kind: 'task', section: 'inputs', value: query }, source)).resolves.toMatchObject({
        status: 'imported',
      });
      await expect(
        apply({ kind: 'task', section: 'tasks', value: { ...runTests, command: 'changed' } }, source),
      ).resolves.toMatchObject({ status: 'skipped' });
      await expect(
        apply({ kind: 'prompt', file: 'review.prompt.md', text: 'Review tests.' }, source),
      ).resolves.toMatchObject({ status: 'imported' });
      const imported = profiles.profiles.find(candidate => candidate.name === 'Django')!;
      expect(imported.icon).toBe('code');
      expect(JSON.parse(await read(imported.tasksResource))).toEqual({
        version: '2.0.0',
        tasks: [runTests, lint],
        inputs: [query],
      });
      expect(await read(URI.joinPath(imported.promptsHome, 'review.prompt.md'))).toBe('Review tests.');
      expect(await files.exists(profile.tasksResource)).toBe(false);
      expect(await files.exists(profile.promptsHome)).toBe(false);
    });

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
        undefined,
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
      expect(fixture.extensions.requestPublisherTrust).toHaveBeenCalledOnce();
      expect(fixture.extensions.installFromGallery).toHaveBeenCalledExactlyOnceWith(
        fixture.galleryExtension,
        expect.objectContaining({ profileLocation: fixture.profile.extensionsResource }),
        [fixture.local],
        expect.any(Function),
      );
    });

    it('asks once for the active profile’s untrusted publishers and queues other profiles separately', async () => {
      const test = destination();
      const first = test.galleryExtension;
      const second = { identifier: { id: 'example.formatter' } };
      const trusted = { identifier: { id: 'example.theme' } };
      const installed = { identifier: { id: 'example.installed' } };
      test.gallery.getExtensions.mockResolvedValueOnce([first, second, trusted, installed]);
      test.extensions.isPublisherTrusted.mockImplementation(extension => extension === trusted);
      test.local.extensionManagementService.getInstalled.mockResolvedValueOnce([installed]);
      const review = [
        { id: 'cursor/one', extensionId: first.identifier.id, profile: undefined },
        { id: 'code/one', extensionId: first.identifier.id, profile: undefined },
        { id: 'cursor/two', extensionId: second.identifier.id, profile: undefined },
        { id: 'code/theme', extensionId: trusted.identifier.id, profile: undefined },
        { id: 'code/existing', extensionId: installed.identifier.id, profile: undefined },
        {
          id: 'work/two',
          extensionId: second.identifier.id,
          profile: { id: 'cursor/work', name: 'Work', sourceLabel: 'Cursor' },
        },
      ];
      const outcomes = await test.applyExtensions(review);
      expect(test.extensions.requestPublisherTrust).toHaveBeenCalledExactlyOnceWith([
        expect.objectContaining({ extension: first }),
        expect.objectContaining({ extension: second }),
      ]);
      expect(test.extensions.installFromGallery.mock.calls.map(([extension]) => extension)).toEqual([
        first,
        second,
        trusted,
      ]);
      expect(review.map(entry => outcomes.get(entry.id)?.status)).toEqual([
        'imported',
        'imported',
        'imported',
        'imported',
        'skipped',
        'queued',
      ]);
    });

    it('skips declined publishers without prompting individually and still installs approved extensions', async () => {
      const test = destination();
      const first = test.galleryExtension;
      const second = { identifier: { id: 'example.formatter' } };
      const trusted = { identifier: { id: 'example.theme' } };
      test.gallery.getExtensions.mockResolvedValueOnce([first, second, trusted]);
      test.extensions.isPublisherTrusted.mockImplementation(extension => extension === trusted);
      test.extensions.requestPublisherTrust.mockRejectedValueOnce(new CancellationError());
      const outcomes = await test.applyExtensions(
        [first, second, trusted].map(({ identifier: { id } }) => ({
          id,
          extensionId: id,
          profile: undefined,
        })),
      );
      expect(test.extensions.requestPublisherTrust).toHaveBeenCalledOnce();
      expect(test.extensions.installFromGallery.mock.calls.map(([extension]) => extension)).toEqual([trusted]);
      expect([...outcomes.values()].map(outcome => outcome.status)).toEqual(['skipped', 'skipped', 'imported']);
    });

    it('keeps queued extensions through restart and installs them only when their profile opens', async () => {
      const test = destination();
      const source = { id: 'cursor/work', name: 'Work', sourceLabel: 'Cursor' };
      const entry = { kind: 'extension', extensionId: 'fixture.extension' } as const;
      const allowNativePrompts = vi.fn();
      await expect(test.apply(entry, source, allowNativePrompts)).resolves.toEqual({
        status: 'queued',
        detail: 'Installs when you open the Work profile.',
      });
      await test.apply(entry, source, allowNativePrompts);
      expect(allowNativePrompts).not.toHaveBeenCalled();
      expect(test.extensions.installFromGallery).not.toHaveBeenCalled();

      const work = test.profiles.profiles.find(profile => profile.name === 'Work')!;
      test.restart(work);
      await vi.waitFor(() => {
        expect(test.profileStorage.updateStorageData).toHaveBeenCalledOnce();
      });
      expect(test.extensions.installFromGallery).toHaveBeenCalledExactlyOnceWith(
        test.galleryExtension,
        expect.objectContaining({ profileLocation: work.extensionsResource }),
        [test.local],
        expect.any(Function),
      );
    });

    it('keeps the selection queued when the user changes profile during native approval', async () => {
      const test = destination();
      await test.apply(
        { kind: 'extension', extensionId: 'fixture.extension' },
        { id: 'cursor/work', name: 'Work', sourceLabel: 'Cursor' },
      );
      const work = test.profiles.profiles.find(profile => profile.name === 'Work')!;
      const prompt = new DeferredPromise<void>();
      const committed = vi.fn();
      const delayed = new DeferredPromise<void>();
      test.extensions.installFromGallery.mockImplementation(async (_extension, _options, _servers, beforeInstall) => {
        try {
          await prompt.p;
          beforeInstall();
          committed();
        } finally {
          void delayed.complete();
        }
      });
      test.activate(work);
      await vi.waitFor(() => {
        expect(test.extensions.installFromGallery).toHaveBeenCalledOnce();
      });
      test.activate(test.profile);
      await prompt.complete();
      await delayed.p;
      expect(committed).not.toHaveBeenCalled();
      expect(test.profileStorage.updateStorageData).not.toHaveBeenCalled();

      test.activate(work);
      await vi.waitFor(() => {
        expect(committed).toHaveBeenCalledOnce();
      });
      await vi.waitFor(() => {
        expect(test.profileStorage.updateStorageData).toHaveBeenCalledOnce();
      });
    });

    it('resumes queued installs when profile storage finishes loading after the profile switch', async () => {
      const test = destination();
      const source = { id: 'cursor/work', name: 'Work', sourceLabel: 'Cursor' };
      await test.apply({ kind: 'extension', extensionId: 'fixture.extension' }, source);
      const work = test.profiles.profiles.find(profile => profile.name === 'Work')!;
      test.profileStorage.withProfileScopedStorageService.mockClear();
      test.activate(work, false);
      await vi.waitFor(() => {
        expect(test.profileStorage.withProfileScopedStorageService).toHaveBeenCalledWith(work, expect.any(Function));
      });
      expect(test.extensions.installFromGallery).not.toHaveBeenCalled();
      expect(test.progress.withProgress).not.toHaveBeenCalled();
      test.storageChanges.fire({ key: 'unrelatedSetting' });

      test.finishLoadingProfile();
      await vi.waitFor(() => {
        expect(test.profileStorage.updateStorageData).toHaveBeenCalledOnce();
      });
      expect(test.extensions.installFromGallery).toHaveBeenCalledExactlyOnceWith(
        test.galleryExtension,
        expect.objectContaining({ profileLocation: work.extensionsResource }),
        [test.local],
        expect.any(Function),
      );
      expect(test.progress.withProgress).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ title: 'Installing imported extensions for Work' }),
        expect.any(Function),
      );
    });

    it('reports a failed queue write and continues importing extensions into other profiles', async () => {
      const test = destination();
      await vi.waitFor(() => {
        expect(test.profileStorage.withProfileScopedStorageService).toHaveBeenCalled();
      });
      test.profileStorage.withProfileScopedStorageService.mockRejectedValueOnce(new Error('Storage unavailable'));
      test.gallery.getExtensions.mockRejectedValueOnce(new Error('Registry unavailable'));
      const results = await test.applyExtensions([
        {
          id: 'work',
          extensionId: 'fixture.extension',
          profile: { id: 'cursor/work', name: 'Work', sourceLabel: 'Cursor' },
        },
        { id: 'active', extensionId: 'fixture.extension', profile: undefined },
      ]);
      expect(results.get('work')).toMatchObject({ status: 'failed', detail: expect.stringMatching(/queue/u) });
      expect(results.get('active')).toMatchObject({ status: 'failed', detail: expect.stringMatching(/finish/u) });
    });

    it('reports errors from publisher lookup and native installation, and distinguishes cancellation', async () => {
      const test = destination();
      const entry = { kind: 'extension', extensionId: 'fixture.extension' } as const;
      test.extensions.requestPublisherTrust.mockRejectedValueOnce(new Error('Publisher metadata unavailable'));
      await expect(test.apply(entry)).resolves.toMatchObject({
        status: 'failed',
        detail: expect.stringMatching(/publisher/u),
      });
      test.extensions.installFromGallery.mockRejectedValueOnce(new CancellationError());
      await expect(test.apply(entry)).resolves.toMatchObject({
        status: 'skipped',
        detail: expect.stringMatching(/canceled/u),
      });
      test.extensions.installFromGallery.mockRejectedValueOnce(new Error('Download failed'));
      await expect(test.apply(entry)).resolves.toMatchObject({
        status: 'failed',
        detail: expect.stringMatching(/install/u),
      });
    });

    it('retains the queue if profile storage or an extension install fails during activation', async () => {
      const test = destination();
      await test.apply(
        { kind: 'extension', extensionId: 'fixture.extension' },
        { id: 'cursor/work', name: 'Work', sourceLabel: 'Cursor' },
      );
      const work = test.profiles.profiles.find(profile => profile.name === 'Work')!;
      await vi.waitFor(() => {
        expect(test.storage.hasScope).toHaveBeenCalled();
      });
      test.storage.hasScope.mockReturnValueOnce(false);
      test.activate(work);
      await vi.waitFor(() => {
        expect(test.storage.hasScope).toHaveBeenLastCalledWith(work);
      });
      expect(test.extensions.installFromGallery).not.toHaveBeenCalled();
      test.profileStorage.withProfileScopedStorageService.mockRejectedValueOnce(new Error('Storage unavailable'));
      test.finishLoadingProfile();
      await vi.waitFor(() => {
        expect(test.log.warn).toHaveBeenCalledWith('Could not resume Glyph extension imports', expect.any(Error));
      });
      test.extensions.installFromGallery.mockRejectedValueOnce(new Error('Download failed'));
      test.finishLoadingProfile();
      await vi.waitFor(() => {
        expect(test.log.warn).toHaveBeenCalledWith(
          'Glyph extension import failed',
          'fixture.extension',
          expect.any(Error),
        );
      });
      expect(test.profileStorage.updateStorageData).not.toHaveBeenCalled();
      test.finishLoadingProfile();
      await vi.waitFor(() => {
        expect(test.profileStorage.updateStorageData).toHaveBeenCalledOnce();
      });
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
