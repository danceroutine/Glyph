import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

const hostName = 'glyph-desktop-host';
const entryName = join('dist', 'desktop', 'host', 'utilityMain.js');

/** @param {string} text */
const sha256 = text => createHash('sha256').update(text).digest('hex');

/** @param {{ status?: string, platform?: string, hasPrevious?: boolean }} [options] */
async function fixture({ status = '', platform = process.platform, hasPrevious = false } = {}) {
  const repository = await mkdtemp(join(tmpdir(), 'glyph-artifact-test-'));
  const artifacts = join(repository, '.artifacts');
  const live = join(artifacts, hostName);
  const archive = `${live}.tgz`;
  const checksum = `${archive}.sha256`;
  const backup = join(artifacts, `.${hostName}-publish`);
  const suffix = platform === 'win32' ? '.exe' : '';
  const helpers = ['glyph-context-index', 'glyph-shell-sandbox', 'glyph-workspace-mutations'].map(
    name => `${name}${suffix}`,
  );
  const sourcePackage = {
    name: 'glyph',
    version: '1.2.3',
    type: 'module',
    engines: { node: '>=22' },
    bin: { glyph: './dist/cli.js' },
    exports: { './desktop-host': './dist/desktop/host/index.js' },
    dependencies: { zod: '^4.0.0' },
    devDependencies: { vitest: '^5.0.0' },
    scripts: { test: 'vitest' },
  };
  const platformProperty = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform });
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  onTestFinished(async () => {
    Object.defineProperty(process, 'platform', platformProperty);
    stdout.mockRestore();
    vi.doUnmock('node:child_process');
    vi.doUnmock('node:fs/promises');
    vi.doUnmock('node:url');
    await rm(repository, { recursive: true, force: true });
  });
  await mkdir(join(repository, 'code-oss'));
  await writeFile(join(repository, 'package.json'), JSON.stringify(sourcePackage));
  await writeFile(join(repository, 'code-oss', 'upstream.json'), '{"protocolVersion":9}');
  const release = join(repository, 'target', 'release');
  await mkdir(release, { recursive: true });
  for (const binary of helpers) await writeFile(join(release, binary), binary);
  if (hasPrevious) {
    await mkdir(dirname(join(live, entryName)), { recursive: true });
    await writeFile(join(live, entryName), 'old host');
    await writeFile(archive, 'old archive');
    await writeFile(checksum, `${sha256('old archive')}  ${hostName}.tgz\n`);
  }

  /**
   * @param {{ failAt?: 'deploy' | 'tar', renameFile?: typeof rename, removeFile?: typeof rm }} [options]
   */
  async function build({ failAt, renameFile = rename, removeFile = rm } = {}) {
    const exec = vi.fn((/** @type {string} */ command, /** @type {string[]} */ arguments_) => {
      if (command === 'pnpm') {
        if (hasPrevious) expect(readFileSync(join(live, entryName), 'utf8')).toBe('old host');
        if (failAt === 'deploy') throw new Error('Deployment failed');
        const dependencies = join(arguments_.at(-1), 'node_modules', 'fixture');
        mkdirSync(dependencies, { recursive: true });
        writeFileSync(join(dependencies, 'index.js'), 'dependency');
      } else if (command === process.execPath) {
        const dist = arguments_.at(-1);
        const entry = join(dirname(dist), entryName);
        mkdirSync(dirname(entry), { recursive: true });
        writeFileSync(entry, 'new host');
        writeFileSync(join(dist, 'special-file'), 'fixture for non-regular file metadata');
      } else if (command === 'tar') {
        if (hasPrevious) expect(readFileSync(join(live, entryName), 'utf8')).toBe('old host');
        const [, output, , directory, member] = arguments_;
        expect(member).toBe(hostName);
        expect(readFileSync(join(directory, member, entryName), 'utf8')).toBe('new host');
        writeFileSync(output, 'partial archive');
        if (failAt === 'tar') throw new Error('Archive failed');
        writeFileSync(output, 'archive bytes');
      } else if (command === 'git') {
        return arguments_[0] === 'rev-parse' ? 'abc123\n' : status;
      }
      return undefined;
    });
    vi.resetModules();
    vi.doMock('node:url', async importOriginal => {
      const original = /** @type {typeof import('node:url')} */ (await importOriginal());
      return {
        ...original,
        fileURLToPath: (/** @type {URL} */ url) =>
          url.href === new URL('../..', import.meta.url).href ? repository : original.fileURLToPath(url),
      };
    });
    vi.doMock('node:fs/promises', async importOriginal => {
      const original = /** @type {typeof import('node:fs/promises')} */ (await importOriginal());
      return {
        ...original,
        rename: renameFile,
        rm: removeFile,
        stat: (/** @type {string} */ path) =>
          path.endsWith(join('dist', 'special-file'))
            ? Promise.resolve({ isDirectory: () => false, isFile: () => false })
            : original.stat(path),
      };
    });
    vi.doMock('node:child_process', () => ({ execFileSync: exec }));
    await import('#scripts/build-desktop-artifact.mjs');
    return exec;
  }

  return { archive, artifacts, backup, build, checksum, helpers, live, sourcePackage, stdout };
}

/** @param {Awaited<ReturnType<typeof fixture>>} test */
async function expectPrevious(test) {
  expect(await readFile(join(test.live, entryName), 'utf8')).toBe('old host');
  expect(await readFile(test.archive, 'utf8')).toBe('old archive');
  expect(await readFile(test.checksum, 'utf8')).toBe(`${sha256('old archive')}  ${hostName}.tgz\n`);
  expect((await readdir(test.artifacts)).toSorted()).toEqual([hostName, `${hostName}.tgz`, `${hostName}.tgz.sha256`]);
}

describe('build-desktop-artifact', () => {
  it('publishes the desktop host, production dependencies, native helpers, and matching archive and digest', async () => {
    const test = await fixture({ hasPrevious: true });
    const exec = await test.build();
    const packageJson = await readFile(join(test.live, 'package.json'), 'utf8');
    expect(JSON.parse(packageJson)).toEqual({
      name: test.sourcePackage.name,
      version: test.sourcePackage.version,
      private: true,
      type: test.sourcePackage.type,
      engines: test.sourcePackage.engines,
      bin: test.sourcePackage.bin,
      exports: test.sourcePackage.exports,
      dependencies: test.sourcePackage.dependencies,
    });
    expect(exec).toHaveBeenCalledWith(
      'pnpm',
      ['deploy', '--filter', 'glyph', '--prod', '--legacy', '--config.allowUnusedPatches=true', expect.any(String)],
      expect.objectContaining({ stdio: 'inherit' }),
    );
    expect(await readFile(join(test.live, 'node_modules', 'fixture', 'index.js'), 'utf8')).toBe('dependency');
    expect(await readFile(join(test.live, entryName), 'utf8')).toBe('new host');
    for (const helper of test.helpers) {
      expect(await readFile(join(test.live, 'native', `${process.platform}-${process.arch}`, helper), 'utf8')).toBe(
        helper,
      );
    }
    expect(await readFile(test.archive, 'utf8')).toBe('archive bytes');
    expect(await readFile(test.checksum, 'utf8')).toBe(`${sha256('archive bytes')}  ${hostName}.tgz\n`);
    expect(test.stdout).toHaveBeenCalledWith(`${test.archive}\nsha256 ${sha256('archive bytes')}\n`);
    expect((await readdir(test.artifacts)).toSorted()).toEqual([hostName, `${hostName}.tgz`, `${hostName}.tgz.sha256`]);
  });

  it.each(['', ' M src/cli.ts\n'])(
    'records source provenance and sorted file checksums for status %j',
    async status => {
      const test = await fixture({ status });
      await test.build();
      const manifest = JSON.parse(await readFile(join(test.live, 'glyph-artifact.json'), 'utf8'));
      const paths = [
        entryName,
        'package.json',
        join('node_modules', 'fixture', 'index.js'),
        ...test.helpers.map(helper => join('native', `${process.platform}-${process.arch}`, helper)),
      ].toSorted((left, right) => left.localeCompare(right));
      expect(manifest).toEqual({
        schemaVersion: 1,
        glyphCommit: 'abc123',
        dirty: status !== '',
        desktopProtocolVersion: 9,
        platform: process.platform,
        architecture: process.arch,
        node: process.version,
        files: await Promise.all(
          paths.map(async path => {
            const bytes = await readFile(join(test.live, path), 'utf8');
            return { path, sha256: sha256(bytes), bytes: Buffer.byteLength(bytes) };
          }),
        ),
      });
    },
  );

  it('copies Windows executables on Windows', async () => {
    const test = await fixture({ platform: 'win32' });
    await test.build();
    expect((await readdir(join(test.live, 'native', `win32-${process.arch}`))).toSorted()).toEqual([
      'glyph-context-index.exe',
      'glyph-shell-sandbox.exe',
      'glyph-workspace-mutations.exe',
    ]);
  });

  it.each([
    ['deploy', 'Deployment failed'],
    ['tar', 'Archive failed'],
  ])('leaves the previous host and archive available when %s fails', async (failAt, message) => {
    const test = await fixture({ hasPrevious: true });
    await expect(test.build({ failAt })).rejects.toThrow(message);
    await expectPrevious(test);
  });

  it('restores all previous artifacts when installation of the new host fails', async () => {
    const test = await fixture({ hasPrevious: true });
    await expect(
      test.build({
        renameFile: async (from, to) => {
          if (to === test.live && dirname(String(from)) !== test.backup) throw new Error('Cannot install host');
          await rename(from, to);
        },
      }),
    ).rejects.toThrow('Cannot install host');
    await expectPrevious(test);
  });

  it('preserves backups if the filesystem also refuses restoration', async () => {
    const test = await fixture({ hasPrevious: true });
    await expect(
      test.build({
        renameFile: async (from, to) => {
          if (to === test.live) throw new Error('Host path blocked');
          await rename(from, to);
        },
      }),
    ).rejects.toThrow('Could not restore the desktop artifact');
    expect(await readFile(join(test.backup, hostName, entryName), 'utf8')).toBe('old host');
  });

  it('leaves the live artifacts intact when a publication is already in progress', async () => {
    const test = await fixture({ hasPrevious: true });
    await mkdir(test.backup);
    await expect(test.build()).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readdir(test.backup)).toEqual([]);
    await rm(test.backup, { recursive: true });
    await expectPrevious(test);
  });

  it('propagates a failure backing up an existing file without replacing it', async () => {
    const test = await fixture({ hasPrevious: true });
    await expect(
      test.build({
        renameFile: async (from, to) => {
          if (from === test.archive) throw new Error('Archive locked');
          await rename(from, to);
        },
      }),
    ).rejects.toThrow('Archive locked');
    await expectPrevious(test);
  });

  it('retains a successfully published build if deleting temporary files fails', async () => {
    const test = await fixture();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => {
      warning.mockRestore();
    });
    await test.build({
      removeFile: async (path, options) => {
        if (path === test.backup) throw new Error('Cleanup denied');
        await rm(path, options);
      },
    });
    expect(await readFile(join(test.live, entryName), 'utf8')).toBe('new host');
    expect(warning).toHaveBeenCalledWith(`Could not clean up ${test.backup}`, expect.any(Error));
  });
});
