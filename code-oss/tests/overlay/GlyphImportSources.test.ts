import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { decodeBase64, VSBuffer } from '#vs/base/common/buffer.js';
import { joinPath } from '#vs/base/common/resources.js';
import { URI } from '#vs/base/common/uri.js';
import { FileService } from '#vs/platform/files/common/fileService.js';
import { InMemoryFileSystemProvider } from '#vs/platform/files/common/inMemoryFilesystemProvider.js';
import { NullLogService } from '#vs/platform/log/common/log.js';
import { GlyphImportSources } from '#vs/workbench/contrib/glyph/browser/GlyphImportSources.js';

function filesAtHome() {
  const files = new FileService(new NullLogService());
  const provider = new InMemoryFileSystemProvider();
  files.registerProvider('file', provider);
  const home = URI.file('/users/fixture');
  onTestFinished(() => {
    files.dispose();
    provider.dispose();
  });
  return {
    files,
    home,
    put: (name: string, content: string) => files.createFile(joinPath(home, name), VSBuffer.fromString(content)),
  };
}

describe(GlyphImportSources, () => {
  describe(GlyphImportSources.prototype.detect, () => {
    it('uses local extension icons in both default and named profiles and ignores unusable icons', async () => {
      const { files, home, put } = filesAtHome();
      const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XlZkAAAAASUVORK5CYII=';
      const extensions = JSON.stringify([
        { identifier: { id: 'Example.Formatter' }, relativeLocation: 'example.formatter-1.0.0' },
        { identifier: { id: 'example.formatter' } },
        { identifier: { id: 'example.outside' }, relativeLocation: 'example.outside-1.0.0' },
        { identifier: { id: 'example.broken' }, relativeLocation: 'example.broken-1.0.0' },
        { identifier: { id: 'example.invalid' }, relativeLocation: 'example.invalid-1.0.0' },
        { identifier: { id: 'example.oversized' }, relativeLocation: 'example.oversized-1.0.0' },
      ]);
      await put('.vscode/extensions/extensions.json', extensions);
      await put('.config/Code/User/profiles/work/extensions.json', extensions);
      await put('.vscode/extensions/example.formatter-1.0.0/package.json', '{"icon":"./art/icon.png"}');
      await put(
        '.vscode/extensions/example.outside-1.0.0/package.json',
        '{"icon":"../example.formatter-1.0.0/art/icon.png"}',
      );
      await put('.vscode/extensions/example.invalid-1.0.0/package.json', '{"icon":"icon.png"}');
      await put('.vscode/extensions/example.invalid-1.0.0/icon.png', 'This file is not an image.');
      await put('.vscode/extensions/example.broken-1.0.0/package.json', '{ malformed');
      await put('.vscode/extensions/example.oversized-1.0.0/package.json', '{"icon":"icon.png"}');
      const oversized = decodeBase64(image);
      oversized.writeUInt32BE(1025, 16);
      await files.createFile(joinPath(home, '.vscode/extensions/example.oversized-1.0.0/icon.png'), oversized);
      const icon = joinPath(home, '.vscode/extensions/example.formatter-1.0.0/art/icon.png');
      await files.createFile(icon, decodeBase64(image));
      const reads = vi.spyOn(files, 'readFile');

      const sources = await new GlyphImportSources(home, 'linux', {}, files).detect();
      expect(
        sources
          .flatMap(source => [source.view, ...(source.view.profiles ?? [])])
          .map(group => group.items.filter(item => item.kind === 'extension').map(item => [item.label, item.icon])),
      ).toEqual([
        [
          ['example.formatter', `data:image/png;base64,${image}`],
          ['example.outside', undefined],
          ['example.broken', undefined],
          ['example.invalid', undefined],
          ['example.oversized', undefined],
        ],
        [
          ['example.formatter', `data:image/png;base64,${image}`],
          ['example.outside', undefined],
          ['example.broken', undefined],
          ['example.invalid', undefined],
          ['example.oversized', undefined],
        ],
      ]);
      expect(reads.mock.calls.filter(([resource]) => resource.toString() === icon.toString())).toHaveLength(1);
    });

    it('keeps detected extensions selectable when their icons exceed the per-file or scan budget', async () => {
      const { files, home, put } = filesAtHome();
      const limit = 256 * 1024;
      const sizes = [limit + 1, ...Array.from({ length: 31 }, () => limit), limit - 1, 2, 1, 1];
      const extensions = sizes.map((_, index) => ({
        identifier: { id: `example.extension-${index}` },
        relativeLocation: `example.extension-${index}-1.0.0`,
      }));
      await put('.vscode/extensions/extensions.json', JSON.stringify(extensions));
      const manifestSizes = new Map<string, number>();
      for (const [index, extension] of extensions.entries()) {
        const manifest = `.vscode/extensions/${extension.relativeLocation}/package.json`;
        manifestSizes.set(joinPath(home, manifest).path, sizes[index]);
        await put(manifest, '{}');
      }
      const stat = files.stat.bind(files);
      vi.spyOn(files, 'stat').mockImplementation(async resource => {
        const entry = await stat(resource);
        return { ...entry, size: manifestSizes.get(resource.path) ?? entry.size };
      });
      const reads = vi.spyOn(files, 'readFile');

      const [source] = await new GlyphImportSources(home, 'linux', {}, files).detect();
      expect(source?.view.items.map(item => [item.label, item.icon])).toEqual(
        extensions.map(extension => [extension.identifier.id, undefined]),
      );
      const manifestsRead = reads.mock.calls.map(([resource]) => resource.path).filter(path => manifestSizes.has(path));
      expect(manifestsRead).toEqual([...manifestSizes.keys()].filter((_, index) => ![0, 33, 35].includes(index)));
    });

    it('caps the number of detected extensions from an inventory', async () => {
      const { files, home, put } = filesAtHome();
      const extensions = Array.from({ length: 151 }, (_, index) => ({
        identifier: { id: `example.extension-${index}` },
      }));
      await put('.vscode/extensions/extensions.json', JSON.stringify(extensions));
      const [source] = await new GlyphImportSources(home, 'linux', {}, files).detect();
      expect(source?.view.items.map(item => item.label)).toEqual(
        extensions.slice(0, 150).map(item => item.identifier.id),
      );
    });

    it('finds all five user setups and keeps named profile data together', async () => {
      const { files, home, put } = filesAtHome();
      await put(
        'Library/Application Support/Code/User/settings.json',
        '{ // personal\n "editor.fontSize": 15, "telemetry.telemetryLevel": "off", }',
      );
      await put(
        'Library/Application Support/Code/User/keybindings.json',
        '[{"key":"cmd+e","command":"editor.action.commentLine"}]',
      );
      await put(
        'Library/Application Support/Code/User/globalStorage/storage.json',
        '{"userDataProfiles":[{"name":"Work","location":"work"}]}',
      );
      await put('Library/Application Support/Code/User/profiles/work/settings.json', '{"editor.fontSize": 13}');
      await put(
        'Library/Application Support/Code/User/profiles/work/snippets/javascript.json',
        '{"Print": {"prefix":"print", "body":"console.log()"}}',
      );
      await put(
        'Library/Application Support/Code/User/profiles/work/extensions.json',
        '[{"identifier":{"id":"Example.Formatter"}}]',
      );
      await put('.vscode/extensions/extensions.json', '[{"identifier":{"id":"GitHub.copilot-chat"}}]');
      await put('.copilot/mcp-config.json', '{"mcpServers": {"c":{"command":"mcp-cli"}}}');
      await put('.claude/settings.json', '{"env":{"PRIVATE_KEY":"ignore-me"}}');
      await put('.claude/skills/check/SKILL.md', '---\nname: check\ndescription: Check changes\n---\nReview');
      await put(
        '.claude.json',
        '{"mcpServers":{"claude-docs":{"type":"sse","url":"https://example.test/sse"}},"projects":{"repo":{"mcpServers":{"private":{"command":"ignore"}}}}}',
      );
      await put(
        '.codex/config.toml',
        '[mcp_servers.docs]\nurl = "https://example.test/mcp"\nbearer_token_env_var = "MCP_TOKEN"\nhttp_headers = { Authorization = "private" }',
      );
      await put('.agents/skills/inspect/SKILL.md', 'Inspect changes');
      await put('Library/Application Support/Cursor/User/settings.json', '{"workbench.colorTheme":"Quiet"}');
      await put(
        '.cursor/mcp.json',
        '{"mcpServers":{"cursor-test":{"command":"fixture","env":{"SECRET":"literal","FROM_ENV":"${env:VALUE}"}}}}',
      );

      const sources = await new GlyphImportSources(home, 'darwin', {}, files).detect();
      expect(sources.map(source => source.view.label)).toEqual([
        'Visual Studio Code',
        'GitHub Copilot',
        'Claude Code',
        'Codex',
        'Cursor',
      ]);
      expect(sources.map(source => source.view.app)).toEqual(['vscode', 'copilot', 'claude', 'codex', 'cursor']);
      expect(sources[0]?.view.profiles?.map(profile => profile.label)).toEqual(['Work']);
      const find = (id: string) =>
        sources.flatMap(source => source.entries.filter(entry => (entry.profile?.id ?? source.view.id) === id));
      expect(find('vscode').find(entry => entry.data.kind === 'settings')?.data).toEqual({
        kind: 'settings',
        settings: { 'editor.fontSize': 15 },
      });
      expect(find('vscode/work').map(entry => [entry.item.kind, entry.profile?.name])).toEqual([
        ['profile', 'Work'],
        ['settings', 'Work'],
        ['snippet', 'Work'],
        ['extension', 'Work'],
      ]);
      expect(find('copilot').map(entry => entry.item.label)).toEqual(['github.copilot-chat', 'c']);
      expect(find('claude').map(entry => entry.item.label)).toEqual(['claude-docs', 'check']);
      expect(find('codex').find(entry => entry.data.kind === 'mcp')?.data).toEqual({
        kind: 'mcp',
        name: 'docs',
        server: {
          type: 'http',
          url: 'https://example.test/mcp',
          headers: { Authorization: 'Bearer ${env:MCP_TOKEN}' },
        },
      });
      expect(find('cursor').find(entry => entry.data.kind === 'mcp')?.data).toEqual({
        kind: 'mcp',
        name: 'cursor-test',
        server: { type: 'stdio', command: 'fixture', env: { FROM_ENV: '${env:VALUE}' } },
      });
    });

    it('reports malformed preferences and omits disabled or credential-bearing endpoints', async () => {
      const { files, home, put } = filesAtHome();
      await put('.config/Code/User/settings.json', '{ invalid');
      await put(
        '.cursor/mcp.json',
        '{"mcpServers":{"inactive":{"enabled":false,"command":"fixture"},"private":{"url":"https://example.test/mcp?token=private"},"ok":{"url":"https://example.test/mcp"}}}',
      );
      const sources = await new GlyphImportSources(home, 'linux', {}, files).detect();
      expect(sources.map(source => source.view.notes)).toEqual([
        ['Couldn’t read settings.json.'],
        ['Skipped an unavailable or unsupported server in mcp.json.'],
      ]);
      expect(sources.flatMap(source => source.view.items.map(item => item.label))).toEqual(['ok']);
    });

    it('finds named Cursor profiles and independently selects their inherited and local configuration', async () => {
      const { files, home, put } = filesAtHome();
      const root = '.config/Cursor/User';
      await put(
        `${root}/globalStorage/storage.json`,
        JSON.stringify({
          userDataProfiles: [
            {
              location: 'django',
              name: 'Django',
              icon: 'code',
              useDefaultFlags: { keybindings: true, extensions: true },
            },
            { location: 'typescript', name: 'TypeScript', useDefaultFlags: { settings: true } },
            { location: '.', name: 'Invalid profile location' },
          ],
        }),
      );
      await put(
        `${root}/keybindings.json`,
        JSON.stringify([
          { key: 'ctrl+f', command: '-workbench.action.findInFiles', when: 'editorFocus' },
          { key: 'ctrl+p', command: 'workbench.action.quickOpen' },
          { key: 'CTRL+F', command: 'editor.action.startFindReplaceAction', when: 'editorFocus' },
        ]),
      );
      await put(`${root}/settings.json`, '{"editor.fontSize":14}');
      await put(`${root}/profiles/django/settings.json`, '{"[python]":{"editor.tabSize":4,"editor.wordWrap":"on"}}');
      await put(
        `${root}/profiles/django/tasks.json`,
        JSON.stringify({
          version: '2.0.0',
          tasks: [null, { label: ' ' }, { label: 'Run tests', type: 'shell', command: 'pytest' }, { label: 'Prepare' }],
          inputs: [{ id: 'pattern', type: 'promptString' }],
        }),
      );
      await put(`${root}/profiles/django/prompts/review.prompt.md`, 'Review test coverage.');
      await put(`${root}/profiles/django/prompts/ignored.txt`, 'Ignore this file.');
      await put('.cursor/extensions/extensions.json', '[{"identifier":{"id":"example.formatter"}}]');
      const reader = new GlyphImportSources(home, 'linux', {}, files);
      const [cursor] = await reader.detect();
      expect(cursor.view.profiles?.map(profile => profile.label)).toEqual(['Django', 'TypeScript']);
      const django = cursor.entries.filter(entry => entry.profile?.name === 'Django');
      expect(django.map(entry => entry.item.kind)).toEqual([
        'profile',
        'settings',
        'keybindings',
        'prompt',
        'task',
        'task',
        'task',
        'extension',
      ]);
      expect(django[0]?.profile?.icon).toBe('code');
      const settings = django.find(entry => entry.item.kind === 'settings')!;
      expect(reader.select(settings, [settings.item.choices![0].id]).data).toEqual({
        kind: 'settings',
        settings: { '[python]': { 'editor.tabSize': 4 } },
      });
      const shortcuts = django.find(entry => entry.item.kind === 'keybindings')!;
      const typescript = cursor.entries.filter(entry => entry.profile?.name === 'TypeScript');
      expect(typescript.map(entry => entry.item.kind)).toEqual(['profile', 'settings']);
      const inheritedSettings = typescript[1];
      expect(reader.select(inheritedSettings, [inheritedSettings.item.choices![0].id]).data).toEqual({
        kind: 'settings',
        settings: { 'editor.fontSize': 14 },
      });
      expect(shortcuts.item.choices?.map(choice => choice.label)).toEqual(['ctrl+f', 'ctrl+p']);
      expect(reader.select(shortcuts, [shortcuts.item.choices![0].id]).data).toEqual({
        kind: 'keybindings',
        keybindings: [
          { key: 'ctrl+f', command: '-workbench.action.findInFiles', when: 'editorFocus' },
          { key: 'CTRL+F', command: 'editor.action.startFindReplaceAction', when: 'editorFocus' },
        ],
      });
      expect(() => reader.select(settings, [typescript[1].item.choices![0].id])).toThrow('Review the import selection');
      const profile = django[0];
      const choice = { id: 'forged', label: 'Unexpected profile option' };
      expect(() => reader.select({ ...profile, item: { ...profile.item, choices: [choice] } }, [choice.id])).toThrow(
        'Review the import selection',
      );
    });

    it('finds Windows installations and keeps portable settings and profile names', async () => {
      const { files, home, put } = filesAtHome();
      await put('bin/copilot.cmd', 'CLI fixture');
      await put(
        'custom/Code/User/settings.json',
        JSON.stringify({
          '[typescript][javascript]': { 'editor.tabSize': 2, 'vendor.config': 'ignore' },
          '[json]': { 'vendor.config': true },
        }),
      );
      await put('custom/Code/User/keybindings.json', '[null,{"key":"ctrl+e"},{"key":"ctrl+e","command":"example"}]');
      await put(
        'custom/Code/User/globalStorage/storage.json',
        JSON.stringify({
          userDataProfiles: [
            null,
            { name: ' ' },
            { name: 'Invalid location', location: 42 },
            { name: 'Named profile', location: { path: '/profiles/folder' } },
          ],
        }),
      );
      await put('custom/Code/User/profiles/folder/settings.json', '{"editor.fontSize":14}');
      await put('custom/Code/User/profiles/unnamed/settings.json', '{"editor.fontSize":12}');
      await put('custom/Code/User/snippets/subfolder/nested.json', '{}');
      await put('custom/Code/User/snippets/notes.txt', 'ignored');
      await put('custom/Code/User/snippets/empty.json', '');
      await put('.vscode/extensions/extensions.json', '[null,{}, {"identifier":{"id":"bad"}}]');
      const sources = await new GlyphImportSources(
        home,
        'win32',
        {
          APPDATA: home.fsPath + '/custom',
          Path: home.fsPath + '/bin;relative-bin',
          CLAUDE_CONFIG_DIR: 'relative-home',
        },
        files,
      ).detect();
      expect(sources.map(source => source.view.label)).toEqual(['Visual Studio Code', 'GitHub Copilot']);
      expect(sources[0]?.view.profiles?.map(profile => profile.label)).toEqual(['Named profile', 'Profile unnamed']);
      expect(sources[0]?.entries.filter(entry => !entry.profile).map(entry => entry.data)).toEqual([
        { kind: 'settings', settings: { '[typescript][javascript]': { 'editor.tabSize': 2 } } },
        { kind: 'keybindings', keybindings: [{ key: 'ctrl+e', command: 'example' }] },
      ]);
      expect(sources.at(-1)?.entries).toEqual([]);
    });

    it('normalizes supported transports and removes unsupported server fields and duplicate source names', async () => {
      const { files, home, put } = filesAtHome();
      await put(
        '.claude.json',
        JSON.stringify({
          mcpServers: {
            '': { command: 'ignore' },
            ['x'.repeat(121)]: { command: 'ignore' },
            constructor: { command: 'ignore' },
            noObject: null,
            disabled: { command: 'ignore', disabled: true },
            invalidType: { type: 'tcp', command: 'ignore' },
            noCommand: {},
            emptyCommand: { command: '  ' },
            wrongArgs: { command: 'ignore', args: 'a b' },
            nonStringArgs: { command: 'ignore', args: [1] },
            invalidUrl: { url: 'bad-url' },
            ftp: { url: 'ftp://example.test/mcp' },
            user: { url: 'https://name@example.test/mcp' },
            password: { url: 'https://:password@example.test/mcp' },
            fragment: { url: 'https://example.test/mcp#private' },
            first: {
              type: 'streamable-http',
              url: 'https://example.test/mcp',
              headers: {
                constructor: '${ENV}',
                'X-Token': '${TOKEN}',
                'X-Ignored': 2,
              },
              env_http_headers: { 'X-App': 'APP_TOKEN', constructor: 'TOKEN', 'X-Invalid': '42x', 'X-Number': 5 },
              bearer_token_env_var: '2bad',
            },
            local: {
              type: 'stdio',
              command: 'fixture',
              args: ['example'],
              cwd: '/folder',
              env_vars: ['SECRET', 4, '2bad'],
            },
          },
        }),
      );
      await put(
        '.claude/.claude.json',
        '{"mcpServers":{"first":{"url":"https://other.test"},"second":{"type":"http","url":"https://second.test"}}}',
      );
      const [source] = await new GlyphImportSources(home, 'linux', { PATH: home.fsPath + '/bin' }, files).detect();
      expect(source?.entries.map(entry => entry.data)).toEqual([
        {
          kind: 'mcp',
          name: 'first',
          server: {
            type: 'http',
            url: 'https://example.test/mcp',
            headers: { 'X-Token': '${env:TOKEN}', 'X-App': '${env:APP_TOKEN}' },
          },
        },
        {
          kind: 'mcp',
          name: 'local',
          server: {
            type: 'stdio',
            command: 'fixture',
            args: ['example'],
            cwd: '/folder',
            env: { SECRET: '${env:SECRET}' },
          },
        },
        { kind: 'mcp', name: 'second', server: { type: 'http', url: 'https://second.test/' } },
      ]);
    });

    it('skips symlinked and oversized configuration and refreshes the selected skill manifest', async () => {
      const { files, home, put } = filesAtHome();
      const editor = '.config/Code/User';
      await put(editor + '/settings.json', '{"editor.fontSize":24}');
      await put(editor + '/snippets/oversize.json', ' '.repeat(1024 * 1024 + 1));
      await put(editor + '/profiles/work/settings.json', '{"editor.fontSize":18}');
      await put('.claude/skills/good/SKILL.md', 'selected snapshot');
      await put('.claude/skills/huge/SKILL.md', ' '.repeat(1024 * 1024 + 1));
      await put('.claude/skills/missing/other.md', 'unused');
      const stat = files.stat.bind(files);
      vi.spyOn(files, 'stat').mockImplementation(async resource => {
        const entry = await stat(resource);
        return resource.path.endsWith(editor + '/settings.json') ? { ...entry, isSymbolicLink: true } : entry;
      });
      const resolve = files.resolve.bind(files);
      vi.spyOn(files, 'resolve').mockImplementation(async (resource, options) => {
        if (resource.path.endsWith(editor + '/profiles')) throw new Error('Unavailable directory');
        return resolve(resource, options);
      });
      const scanner = new GlyphImportSources(home, 'linux', {}, files);
      expect((await scanner.detect()).flatMap(source => source.view.items.map(item => item.label))).toEqual(['good']);
      const skill = joinPath(home, '.claude/skills/good');
      expect(await scanner.currentSkillManifest(skill)).toBe('selected snapshot');
      await files.writeFile(joinPath(skill, 'SKILL.md'), VSBuffer.fromString('updated snapshot'));
      expect(await scanner.currentSkillManifest(skill)).toBe('updated snapshot');
    });
  });
});
