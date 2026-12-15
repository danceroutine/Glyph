import { encodeBase64, type VSBuffer } from '#vs/base/common/buffer.js';
import { parse, type ParseError } from '#vs/base/common/json.js';
import { isAbsolute } from '#vs/base/common/path.js';
import { dirname, joinPath } from '#vs/base/common/resources.js';
import { URI } from '#vs/base/common/uri.js';
import { IFileService, type IFileStatWithPartialMetadata } from '#vs/platform/files/common/files.js';
import type {
  GlyphImportApp,
  GlyphImportChoice,
  GlyphImportGroup,
  GlyphImportItem,
  GlyphImportSource,
} from '#glyph/workbench/GlyphImportWizard.js';
import { parseGlyphImportToml } from './ui/mountGlyphWorkbench.js';

const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_SCAN_BYTES = 12 * MAX_CONFIG_BYTES;
const MAX_SKILLS_PER_FOLDER = 100;
const MAX_PROFILES = 30;
const MAX_EXTENSIONS = 150;
const MAX_EXTENSION_ART_BYTES = 8 * MAX_CONFIG_BYTES;
const MAX_EXTENSION_MANIFEST_BYTES = 256 * 1024;
const MAX_EXTENSION_ICON_BYTES = 128 * 1024;
const MAX_EXTENSION_ICON_DIMENSION = 1024;
const plainKey = (key: string) => !['__proto__', 'constructor', 'prototype'].includes(key);
const identifier = /^[a-z\d][a-z\d_-]*\.[a-z\d][a-z\d_-]*$/iu;
const fileName = /^[a-z\d_-][a-z\d_ .-]{0,180}$/iu;

type Data = Record<string, unknown>;

interface DestinationProfile {
  readonly id: string;
  readonly name: string;
  readonly sourceLabel: string;
  readonly icon?: string;
}

interface ExtensionReference {
  readonly id: string;
  readonly directory?: URI;
}

export interface GlyphImportEntry {
  readonly item: GlyphImportItem;
  readonly profile?: DestinationProfile;
  readonly data:
    | { readonly kind: 'settings'; readonly settings: Data }
    | { readonly kind: 'keybindings'; readonly keybindings: readonly Data[] }
    | { readonly kind: 'mcp'; readonly name: string; readonly server: Data }
    | { readonly kind: 'skill'; readonly directory: URI; readonly manifest: string }
    | { readonly kind: 'extension'; readonly extensionId: string }
    | { readonly kind: 'snippet'; readonly file: string; readonly text: string }
    | { readonly kind: 'prompt'; readonly file: string; readonly text: string }
    | { readonly kind: 'task'; readonly section: 'tasks' | 'inputs'; readonly value: Data }
    | { readonly kind: 'profile' };
}

interface DetectedSource {
  readonly view: GlyphImportSource;
  readonly entries: readonly GlyphImportEntry[];
}

type EditorSourceLocation = { readonly editor: URI; readonly extensions: URI };

type SourceSpec = {
  readonly id: GlyphImportApp;
  readonly label: string;
  readonly detected: readonly URI[];
  readonly skillFolders?: readonly URI[];
  readonly mcp?: readonly { readonly resource: URI; readonly key: string; readonly toml?: boolean }[];
} & (EditorSourceLocation | { readonly editor?: undefined; readonly extensions?: undefined });

function isRecord(value: unknown): value is Data {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value: unknown): Data | undefined {
  return isRecord(value) ? value : undefined;
}

function parseJson(text: string): unknown {
  const errors: ParseError[] = [];
  const value: unknown = parse(text, errors, { allowTrailingComma: true, allowEmptyContent: true });
  if (errors.length > 0) throw new Error('Invalid JSON configuration.');
  return value;
}

const portableSettings =
  /^(?:editor|diffEditor|files|workbench|window|breadcrumbs|explorer|search|scm|notebook|problems|emmet)\./u;
const languageOverride = /^(?:\[[\w+-]+\])+$/u;

function editorSettings(value: unknown): Data {
  return Object.fromEntries(
    Object.entries(asRecord(value) ?? {}).flatMap(([key, setting]) => {
      if (portableSettings.test(key)) return [[key, setting]];
      if (languageOverride.test(key)) {
        const overrides = editorSettings(setting);
        if (Object.keys(overrides).length > 0) return [[key, overrides]];
      }
      return [];
    }),
  );
}

type EditorSetting = [path: [key: string] | [key: string, nested: string], value: unknown];

export function editorSettingPaths(settings: Data): EditorSetting[] {
  return Object.entries(settings).flatMap(([key, value]): EditorSetting[] =>
    languageOverride.test(key) && isRecord(value)
      ? Object.entries(value).map(([name, setting]) => [[key, name], setting])
      : [[[key], value]],
  );
}

export function shortcutIdentity(binding: unknown): string | undefined {
  const rule = asRecord(binding);
  if (typeof rule?.key !== 'string') return;
  const when = typeof rule.when === 'string' ? rule.when.trim() : '';
  return JSON.stringify([rule.key.toLowerCase().trim().replaceAll(/\s+/gu, ' '), when]);
}

function editorKeybindings(value: unknown): Data[] {
  return Array.isArray(value)
    ? value.flatMap(binding => {
        const item = asRecord(binding);
        return typeof item?.key === 'string' && typeof item.command === 'string' ? [item] : [];
      })
    : [];
}

function extensionReferences(value: unknown, root: URI | undefined): ExtensionReference[] {
  const extensions = new Map<string, ExtensionReference>();
  for (const record of Array.isArray(value) ? value : []) {
    const entry = asRecord(record);
    const extensionId = asRecord(entry?.identifier)?.id;
    if (typeof extensionId !== 'string' || !identifier.test(extensionId)) continue;
    const id = extensionId.toLowerCase();
    if (extensions.has(id)) continue;
    const folder = entry?.relativeLocation;
    const directory =
      root &&
      typeof folder === 'string' &&
      /^[a-z\d_-][a-z\d_.-]{0,250}$/iu.test(folder) &&
      folder.toLowerCase().startsWith(`${id}-`)
        ? joinPath(root, folder)
        : undefined;
    extensions.set(id, { id, ...(directory ? { directory } : {}) });
    if (extensions.size === MAX_EXTENSIONS) break;
  }
  return [...extensions.values()];
}

const envName = /^[A-Z_][A-Z0-9_]*$/iu;
function environmentReference(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^\$\{(?:env:)?([a-z_][\w]*)\}$/iu.exec(value);
  return match ? '${env:' + match[1] + '}' : undefined;
}

function portableServer(value: unknown): Data | undefined {
  const server = asRecord(value);
  if (!server || server.enabled === false || server.disabled === true) return undefined;
  const type = server.type;
  if (
    typeof server.url === 'string' &&
    (type === undefined || type === 'sse' || type === 'http' || type === 'streamable-http')
  ) {
    const url = URL.parse(server.url);
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      return undefined;
    const headers: [string, string][] = Object.entries({
      ...asRecord(server.headers),
      ...asRecord(server.http_headers),
    }).flatMap(([name, setting]) => {
      const reference = environmentReference(setting);
      return plainKey(name) && reference ? [[name, reference]] : [];
    });
    for (const [name, env] of Object.entries(asRecord(server.env_http_headers) ?? {}))
      if (plainKey(name) && typeof env === 'string' && envName.test(env)) headers.push([name, '${env:' + env + '}']);
    if (typeof server.bearer_token_env_var === 'string' && envName.test(server.bearer_token_env_var))
      headers.push(['Authorization', 'Bearer ${env:' + server.bearer_token_env_var + '}']);
    return {
      type: 'http',
      ...(type === 'sse' ? { transport: 'sse' } : {}),
      url: url.href,
      ...(headers.length > 0 ? { headers: Object.fromEntries(headers) } : {}),
    };
  }
  if ((type !== undefined && type !== 'stdio') || typeof server.command !== 'string' || !server.command.trim())
    return undefined;
  const args = server.args;
  if (args !== undefined && (!Array.isArray(args) || !args.every(arg => typeof arg === 'string'))) return undefined;
  const env: [string, string][] = Object.entries(asRecord(server.env) ?? {}).flatMap(([name, setting]) => {
    const reference = environmentReference(setting);
    return envName.test(name) && reference ? [[name, reference]] : [];
  });
  if (Array.isArray(server.env_vars))
    for (const name of server.env_vars)
      if (typeof name === 'string' && envName.test(name)) env.push([name, '${env:' + name + '}']);
  return {
    type: 'stdio',
    command: server.command,
    ...(args ? { args } : {}),
    ...(typeof server.cwd === 'string' ? { cwd: server.cwd } : {}),
    ...(env.length > 0 ? { env: Object.fromEntries(env) } : {}),
  };
}

/** Reads bounded configuration snapshots from known local app locations. Review retains those snapshots and skill manifest versions. */
export class GlyphImportSources {
  private bytesRead = 0;
  private extensionArtBytesRead = 0;
  private readonly probes = new Map<string, Promise<IFileStatWithPartialMetadata | undefined>>();
  private readonly texts = new Map<string, Promise<string | undefined>>();
  private readonly extensionIcons = new Map<string, Promise<string | undefined>>();

  constructor(
    private readonly home: URI,
    private readonly platform: string,
    private readonly environment: Readonly<Record<string, string | undefined>>,
    @IFileService private readonly files: IFileService,
  ) {}

  async detect(): Promise<readonly DetectedSource[]> {
    this.probes.clear();
    this.texts.clear();
    this.bytesRead = 0;
    this.extensionArtBytesRead = 0;
    this.extensionIcons.clear();
    const sources = await Promise.all(this.specifications().map(spec => this.detectSource(spec)));
    return sources.filter(source => source !== undefined);
  }

  async currentSkillManifest(directory: URI): Promise<string | undefined> {
    this.probes.clear();
    this.texts.clear();
    this.bytesRead = 0;
    return this.readText(joinPath(directory, 'SKILL.md'));
  }

  select(entry: GlyphImportEntry, choices: readonly string[] | undefined): GlyphImportEntry {
    const { data, item } = entry;
    if (!item.choices && choices === undefined) return entry;
    const selected = new Set(choices);
    const valid = new Set(item.choices?.map(choice => choice.id));
    if (selected.size === 0 || [...selected].some(id => !valid.has(id)))
      throw new Error('Review the import selection again.');
    if (data.kind === 'settings') {
      const settings: Data = {};
      for (const [path, value] of editorSettingPaths(data.settings)) {
        if (!selected.has(this.choiceId(item.id, path))) continue;
        const [key, nested] = path;
        if (nested === undefined) settings[key] = value;
        else settings[key] = { ...asRecord(settings[key]), [nested]: value };
      }
      return { ...entry, data: { kind: 'settings', settings } };
    }
    if (data.kind === 'keybindings') {
      const keybindings = data.keybindings.filter(rule => selected.has(this.choiceId(item.id, shortcutIdentity(rule))));
      return { ...entry, data: { kind: 'keybindings', keybindings } };
    }
    throw new Error('Review the import selection again.');
  }

  private specifications(): SourceSpec[] {
    const home = (...paths: string[]) => joinPath(this.home, ...paths);
    const configuredPath = (key: string, fallback: URI) => {
      const path = this.environment[key];
      return path && isAbsolute(path) ? URI.file(path) : fallback;
    };
    const config =
      this.platform === 'darwin'
        ? home('Library', 'Application Support')
        : this.platform === 'win32'
          ? configuredPath('APPDATA', home('AppData', 'Roaming'))
          : configuredPath('XDG_CONFIG_HOME', home('.config'));
    const claude = configuredPath('CLAUDE_CONFIG_DIR', home('.claude'));
    const codex = configuredPath('CODEX_HOME', home('.codex'));
    const copilot = configuredPath('COPILOT_HOME', home('.copilot'));
    const cursor = home('.cursor');
    const codeExtensions = home('.vscode', 'extensions');
    const insiderExtensions = home('.vscode-insiders', 'extensions');
    const cursorExtensions = home('.cursor', 'extensions');

    const executables = (name: string) => {
      const names = this.platform === 'win32' ? [`${name}.exe`, `${name}.cmd`] : [name];
      return (this.environment.PATH ?? this.environment.Path ?? '')
        .split(this.platform === 'win32' ? ';' : ':')
        .filter(path => isAbsolute(path))
        .slice(0, 32)
        .flatMap(path => names.map(binary => joinPath(URI.file(path), binary)));
    };
    const app = (name: string) =>
      this.platform === 'darwin' ? [URI.file(`/Applications/${name}.app`), home('Applications', `${name}.app`)] : [];
    return [
      {
        id: 'vscode',
        label: 'Visual Studio Code',
        editor: joinPath(config, 'Code', 'User'),
        extensions: codeExtensions,
        detected: [...app('Visual Studio Code'), ...executables('code')],
      },
      {
        id: 'vscode-insiders',
        label: 'Visual Studio Code Insiders',
        editor: joinPath(config, 'Code - Insiders', 'User'),
        extensions: insiderExtensions,
        detected: [...app('Visual Studio Code - Insiders'), ...executables('code-insiders')],
      },
      {
        id: 'copilot',
        label: 'GitHub Copilot',
        detected: [copilot, ...executables('copilot')],
        skillFolders: [joinPath(copilot, 'skills')],
        mcp: [{ resource: joinPath(copilot, 'mcp-config.json'), key: 'mcpServers' }],
      },
      {
        id: 'claude',
        label: 'Claude Code',
        detected: [claude, home('.claude.json'), home('.local', 'bin', 'claude'), ...executables('claude')],
        skillFolders: [joinPath(claude, 'skills')],
        mcp: [
          { resource: home('.claude.json'), key: 'mcpServers' },
          { resource: joinPath(claude, '.claude.json'), key: 'mcpServers' },
        ],
      },
      {
        id: 'codex',
        label: 'Codex',
        detected: [codex, ...app('Codex'), ...executables('codex')],
        skillFolders: [home('.agents', 'skills'), joinPath(codex, 'skills')],
        mcp: [{ resource: joinPath(codex, 'config.toml'), key: 'mcp_servers', toml: true }],
      },
      {
        id: 'cursor',
        label: 'Cursor',
        editor: joinPath(config, 'Cursor', 'User'),
        extensions: cursorExtensions,
        detected: [cursor, ...app('Cursor'), ...executables('cursor')],
        skillFolders: [joinPath(cursor, 'skills')],
        mcp: [{ resource: joinPath(cursor, 'mcp.json'), key: 'mcpServers' }],
      },
    ];
  }

  private async detectSource(spec: SourceSpec): Promise<DetectedSource | undefined> {
    const installed = (
      await Promise.all([...(spec.editor ? [spec.editor] : []), ...spec.detected].map(path => this.probe(path)))
    ).some(Boolean);
    const entries: GlyphImportEntry[] = [];
    const notes: string[] = [];
    const add = this.collect(spec.id, entries);
    if (spec.editor) await this.editorEntries(spec.editor, add, notes);
    const extensions = spec.extensions
      ? await this.readExtensions(joinPath(spec.extensions, 'extensions.json'), spec.extensions, notes)
      : [];
    if (spec.id === 'copilot') {
      const installedCopilot = await Promise.all(
        ['.vscode', '.vscode-insiders', '.cursor'].map(folder => {
          const root = joinPath(this.home, folder, 'extensions');
          return this.readExtensions(joinPath(root, 'extensions.json'), root, []);
        }),
      );
      extensions.push(
        ...installedCopilot.flat().filter(extension => /^github\.copilot(?:-chat)?$/iu.test(extension.id)),
      );
    }
    await this.addExtensions(extensions, add, 'Install through Glyph’s extension registry');
    for (const config of spec.mcp ?? []) await this.mcpEntries(config.resource, config.key, add, notes, config.toml);
    if (installed)
      for (const folder of spec.skillFolders ?? [])
        for (const directory of (await this.children(folder))
          .filter(child => child.isDirectory)
          .slice(0, MAX_SKILLS_PER_FOLDER)) {
          const manifest = await this.readText(joinPath(directory.resource, 'SKILL.md')).catch(() => undefined);
          if (manifest)
            add(
              'skill',
              directory.name,
              { kind: 'skill', directory: directory.resource, manifest },
              'User skill package',
            );
        }
    if (!installed && entries.length === 0 && notes.length === 0) return undefined;
    const profiles = spec.editor ? await this.namedProfiles(spec) : undefined;
    return {
      view: {
        ...this.group(spec.id, spec.label, entries, notes),
        app: spec.id,
        ...(profiles ? { profiles: profiles.map(profile => profile.view) } : {}),
      },
      entries: [...entries, ...(profiles ?? []).flatMap(profile => profile.entries)],
    };
  }

  private async namedProfiles(
    spec: SourceSpec & EditorSourceLocation,
  ): Promise<{ view: GlyphImportGroup; entries: GlyphImportEntry[] }[]> {
    const { editor } = spec;
    const root = joinPath(editor, 'profiles');
    const state = asRecord(await this.document(joinPath(editor, 'globalStorage', 'storage.json'), []));
    const stored = Array.isArray(state?.userDataProfiles) ? state.userDataProfiles : [];
    const metadata = new Map<string, Data>();
    for (const item of stored) {
      const profile = asRecord(item);
      if (typeof profile?.name === 'string' && profile.name.trim()) {
        const path = typeof profile.location === 'string' ? profile.location : asRecord(profile.location)?.path;
        if (typeof path === 'string') {
          const directory = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
          if (fileName.test(directory)) metadata.set(directory, profile);
        }
      }
    }
    const profiles = new Set([
      ...metadata.keys(),
      ...(await this.children(root))
        .filter(child => child.isDirectory && fileName.test(child.name))
        .map(child => child.name),
    ]);
    return Promise.all(
      [...profiles].slice(0, MAX_PROFILES).map(async directory => {
        const id = `${spec.id}/${directory}`;
        const configuration = metadata.get(directory);
        const name =
          typeof configuration?.name === 'string' ? configuration.name.trim().slice(0, 100) : `Profile ${directory}`;
        const icon =
          typeof configuration?.icon === 'string' && /^[a-z\d-]{1,80}$/iu.test(configuration.icon)
            ? configuration.icon
            : undefined;
        const profile: DestinationProfile = { id, name, sourceLabel: spec.label, ...(icon ? { icon } : {}) };
        const resource = joinPath(root, directory);
        const usesDefault = asRecord(configuration?.useDefaultFlags);
        const entries: GlyphImportEntry[] = [];
        const notes: string[] = [];
        const add = this.collect(id, entries, profile);
        add('profile', name, { kind: 'profile' }, 'Create a separate Glyph profile');
        await this.editorEntries(resource, add, notes, editor, usesDefault);
        const inventory = usesDefault?.extensions === true ? spec.extensions : resource;
        const extensions = await this.readExtensions(joinPath(inventory, 'extensions.json'), spec.extensions, notes);
        await this.addExtensions(extensions, add, 'Install in the new profile');
        return { view: this.group(id, name, entries, notes), entries };
      }),
    );
  }

  private async editorEntries(
    resource: URI,
    add: ReturnType<GlyphImportSources['collect']>,
    notes: string[],
    defaultProfile = resource,
    usesDefault?: Data,
  ): Promise<void> {
    const location = (kind: string, file: string) =>
      joinPath(usesDefault?.[kind] === true ? defaultProfile : resource, file);
    const settings = editorSettings(await this.document(location('settings', 'settings.json'), notes));
    if (Object.keys(settings).length > 0)
      add(
        'settings',
        'Editor settings',
        { kind: 'settings', settings },
        `${editorSettingPaths(settings).length} compatible settings`,
      );
    const keybindings = editorKeybindings(await this.document(location('keybindings', 'keybindings.json'), notes));
    if (keybindings.length > 0)
      add('keybindings', 'Keyboard shortcuts', { kind: 'keybindings', keybindings }, `${keybindings.length} shortcuts`);
    await this.mcpEntries(location('mcp', 'mcp.json'), 'servers', add, notes);
    const folders = [
      { kind: 'snippet', resource: location('snippets', 'snippets'), pattern: /\.(?:json|code-snippets)$/iu },
      {
        kind: 'prompt',
        resource: location('prompts', 'prompts'),
        pattern: /\.(?:prompt|instructions|agent|chatmode)\.md$/iu,
      },
    ] as const;
    for (const folder of folders) {
      for (const child of (await this.children(folder.resource)).slice(0, 100)) {
        if (!child.isFile || !fileName.test(child.name) || !folder.pattern.test(child.name)) continue;
        const text = await this.readText(child.resource).catch(() => undefined);
        if (text) add(folder.kind, child.name, { kind: folder.kind, file: child.name, text });
      }
    }
    const document = asRecord(await this.document(location('tasks', 'tasks.json'), notes));
    for (const section of ['tasks', 'inputs'] as const) {
      const list = document?.[section];
      if (!Array.isArray(list)) continue;
      for (const item of list.slice(0, 100)) {
        const value = asRecord(item);
        const label = value?.[section === 'tasks' ? 'label' : 'id'];
        if (!value || typeof label !== 'string' || !label.trim() || label.length > 180) continue;
        const detail =
          section === 'inputs' ? 'Task input' : typeof value.command === 'string' ? value.command : undefined;
        add('task', label, { kind: 'task', section, value }, detail);
      }
    }
  }

  private async mcpEntries(
    resource: URI,
    key: string,
    add: ReturnType<GlyphImportSources['collect']>,
    notes: string[],
    toml = false,
  ): Promise<void> {
    const record = asRecord(await this.document(resource, notes, toml));
    const servers = asRecord(record?.[key]);
    for (const [name, value] of Object.entries(servers ?? {}).slice(0, 100)) {
      if (!name.trim() || name.length > 120 || !plainKey(name)) continue;
      const server = portableServer(value);
      if (!server) {
        notes.push(`Skipped an unavailable or unsupported server in ${resource.path.split('/').at(-1)}.`);
        continue;
      }
      const detail =
        server.type === 'stdio'
          ? `Local command · ${String(server.command)}`
          : `Remote · ${new URL(String(server.url)).host}`;
      add('mcp', name, { kind: 'mcp', name, server }, detail);
    }
  }

  private async readExtensions(resource: URI, root: URI | undefined, notes: string[]): Promise<ExtensionReference[]> {
    return extensionReferences(await this.document(resource, notes), root);
  }

  private async addExtensions(
    extensions: readonly ExtensionReference[],
    add: ReturnType<GlyphImportSources['collect']>,
    detail: string,
  ): Promise<void> {
    for (const { id, directory } of extensions) {
      const icon = directory ? await this.extensionIcon(directory) : undefined;
      add('extension', id, { kind: 'extension', extensionId: id }, detail, icon);
    }
  }

  private extensionIcon(directory: URI): Promise<string | undefined> {
    const key = directory.toString();
    let result = this.extensionIcons.get(key);
    if (!result) {
      result = this.readExtensionIcon(directory).catch(() => undefined);
      this.extensionIcons.set(key, result);
    }
    return result;
  }

  private async readExtensionIcon(directory: URI): Promise<string | undefined> {
    const file = await this.readExtensionArt(joinPath(directory, 'package.json'), MAX_EXTENSION_MANIFEST_BYTES);
    const icon = file && asRecord(parseJson(file.toString()))?.icon;
    if (typeof icon !== 'string' || !/\.png$/iu.test(icon)) return undefined;
    const segments = icon.replaceAll('\\', '/').replace(/^\.\//u, '').split('/');
    if (!segments.every(segment => fileName.test(segment))) return undefined;
    const bytes = await this.readExtensionArt(joinPath(directory, ...segments), MAX_EXTENSION_ICON_BYTES);
    if (!bytes || bytes.byteLength < 24 || bytes.readUInt32BE(0) !== 0x89504e47 || bytes.readUInt32BE(4) !== 0x0d0a1a0a)
      return undefined;
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (width === 0 || height === 0 || width > MAX_EXTENSION_ICON_DIMENSION || height > MAX_EXTENSION_ICON_DIMENSION)
      return undefined;
    return `data:image/png;base64,${encodeBase64(bytes)}`;
  }

  private async readExtensionArt(resource: URI, limit: number): Promise<VSBuffer | undefined> {
    if (this.extensionArtBytesRead >= MAX_EXTENSION_ART_BYTES) return undefined;
    const stat = await this.probe(resource);
    if (!stat?.isFile || stat.size > limit || this.extensionArtBytesRead + stat.size > MAX_EXTENSION_ART_BYTES)
      return undefined;
    this.extensionArtBytesRead += stat.size;
    return (await this.files.readFile(resource, { limits: { size: limit } })).value;
  }

  private async document(resource: URI, notes: string[], toml = false): Promise<unknown> {
    try {
      const text = await this.readText(resource);
      return text === undefined ? undefined : toml ? parseGlyphImportToml(text) : parseJson(text);
    } catch {
      notes.push(`Couldn’t read ${resource.path.split('/').at(-1)}.`);
      return undefined;
    }
  }

  private readText(resource: URI): Promise<string | undefined> {
    const key = resource.toString();
    const known = this.texts.get(key);
    if (known) return known;
    const text = this.probe(resource).then(async stat => {
      if (!stat?.isFile) return undefined;
      if (stat.size > MAX_CONFIG_BYTES || this.bytesRead + stat.size > MAX_SCAN_BYTES)
        throw new Error('Configuration exceeds the import scan budget.');
      this.bytesRead += stat.size;
      const { value } = await this.files.readFile(resource, { limits: { size: MAX_CONFIG_BYTES } });
      return value.toString();
    });
    this.texts.set(key, text);
    return text;
  }

  private async children(resource: URI) {
    if (!(await this.probe(resource))?.isDirectory) return [];
    return (
      (await this.files.resolve(resource).catch(() => undefined))?.children?.filter(child => !child.isSymbolicLink) ??
      []
    );
  }

  private probe(resource: URI): Promise<IFileStatWithPartialMetadata | undefined> {
    const key = resource.toString();
    const previous = this.probes.get(key);
    if (previous) return previous;
    const inspect = async () => {
      const parent = dirname(resource);
      if (parent.path !== resource.path && !(await this.probe(parent))?.isDirectory) return undefined;
      try {
        const entry = await this.files.stat(resource);
        return entry.isSymbolicLink ? undefined : entry;
      } catch {
        return undefined;
      }
    };
    const pending = inspect();
    this.probes.set(key, pending);
    return pending;
  }

  private collect(sourceId: string, entries: GlyphImportEntry[], profile?: DestinationProfile) {
    return (
      kind: GlyphImportItem['kind'],
      label: string,
      data: GlyphImportEntry['data'],
      detail?: string,
      icon?: string,
    ) => {
      const id = `${sourceId}/${kind}/${data.kind === 'task' ? data.section + '/' : ''}${label}`;
      const choices = this.choices(id, data);
      if (!entries.some(entry => entry.item.id === id))
        entries.push({
          item: {
            id,
            kind,
            label,
            ...(detail ? { detail } : {}),
            ...(icon ? { icon } : {}),
            ...(choices ? { choices } : {}),
          },
          data,
          ...(profile ? { profile } : {}),
        });
    };
  }

  private choiceId(itemId: string, identity: string | string[] | undefined): string {
    return `${itemId}/${JSON.stringify(identity)}`;
  }

  private choices(id: string, data: GlyphImportEntry['data']): GlyphImportChoice[] | undefined {
    if (data.kind === 'settings') {
      return editorSettingPaths(data.settings).map(([path]) => ({
        id: this.choiceId(id, path),
        label: path.at(-1)!,
        ...(path.length > 1 ? { detail: path[0] } : {}),
      }));
    }
    if (data.kind === 'keybindings') {
      const orderedRules = new Map<string, { label: string; when: string; commands: string[] }>();
      for (const rule of data.keybindings) {
        const choiceId = this.choiceId(id, shortcutIdentity(rule));
        const group = orderedRules.get(choiceId) ?? {
          label: String(rule.key),
          when: typeof rule.when === 'string' ? rule.when.trim() : '',
          commands: [],
        };
        group.commands.push(String(rule.command));
        orderedRules.set(choiceId, group);
      }
      return [...orderedRules].map(([choiceId, { label, when, commands }]) => ({
        id: choiceId,
        label,
        detail: [...commands, ...(when ? [`when ${when}`] : [])].join(' · '),
      }));
    }
    return undefined;
  }

  private group(id: string, label: string, entries: GlyphImportEntry[], notes: string[]): GlyphImportGroup {
    return { id, label, items: entries.map(entry => entry.item), notes: [...new Set(notes)] };
  }
}
