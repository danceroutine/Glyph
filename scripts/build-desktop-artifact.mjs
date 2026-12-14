/**
 * @fileoverview Packages the utility-host JavaScript, production dependencies,
 * and native helpers as one auditable artifact consumed by Code OSS.
 */
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hasErrorCode } from '#scripts/support/hasErrorCode.mjs';
import { z } from 'zod';

const repositoryRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const artifactsRoot = join(repositoryRoot, '.artifacts');
const hostName = 'glyph-desktop-host';
const archiveName = `${hostName}.tgz`;
const checksumName = `${archiveName}.sha256`;
const sourcePackage = z
  .object({
    name: z.string(),
    version: z.string(),
    type: z.string(),
    engines: z.record(z.string(), z.string()),
    bin: z.record(z.string(), z.string()),
    exports: z.record(z.string(), z.unknown()),
    dependencies: z.record(z.string(), z.string()),
  })
  .parse(JSON.parse(await readFile(join(repositoryRoot, 'package.json'), 'utf8')));
const codeOssPin = z
  .object({ protocolVersion: z.number() })
  .parse(JSON.parse(await readFile(join(repositoryRoot, 'code-oss', 'upstream.json'), 'utf8')));

await mkdir(artifactsRoot, { recursive: true });
const buildDirectory = await mkdtemp(join(artifactsRoot, `.${hostName}-build-`));
try {
  await buildArtifact(buildDirectory);
} finally {
  await removeTemporaryDirectory(buildDirectory);
}

/** @param {string} directory */
async function buildArtifact(directory) {
  const staging = join(directory, hostName);
  const deployment = join(directory, 'deploy');
  const archive = join(directory, archiveName);

  // Development-only patches (Storybook) are intentionally absent from the production deployment.
  execFileSync(
    'pnpm',
    ['deploy', '--filter', sourcePackage.name, '--prod', '--legacy', '--config.allowUnusedPatches=true', deployment],
    {
      cwd: repositoryRoot,
      stdio: 'inherit',
    },
  );
  // pnpm deploy may include source/build inputs. Move only the resolved production
  // dependency graph, then emit into fresh staging. Copying local dist would
  // retain removed modules and stale casing after protocol migrations.
  await mkdir(staging, { recursive: true });
  await rename(join(deployment, 'node_modules'), join(staging, 'node_modules'));
  await rm(deployment, { recursive: true, force: true });
  execFileSync(process.execPath, ['scripts/build.mjs', '--outDir', join(staging, 'dist')], {
    cwd: repositoryRoot,
    stdio: 'inherit',
  });
  await writeFile(
    join(staging, 'package.json'),
    `${JSON.stringify(
      {
        name: sourcePackage.name,
        version: sourcePackage.version,
        private: true,
        type: sourcePackage.type,
        engines: sourcePackage.engines,
        bin: sourcePackage.bin,
        exports: sourcePackage.exports,
        dependencies: sourcePackage.dependencies,
      },
      null,
      2,
    )}\n`,
  );

  const nativeDirectory = join(staging, 'native', `${process.platform}-${process.arch}`);
  await mkdir(nativeDirectory, { recursive: true });
  for (const name of [
    process.platform === 'win32' ? 'glyph-context-index.exe' : 'glyph-context-index',
    process.platform === 'win32' ? 'glyph-shell-sandbox.exe' : 'glyph-shell-sandbox',
    process.platform === 'win32' ? 'glyph-workspace-mutations.exe' : 'glyph-workspace-mutations',
  ]) {
    await cp(join(repositoryRoot, 'target', 'release', name), join(nativeDirectory, name));
  }

  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repositoryRoot, encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: repositoryRoot, encoding: 'utf8' }).trim() !== '';
  const files = await checksums(staging);
  await writeFile(
    join(staging, 'glyph-artifact.json'),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        glyphCommit: commit,
        dirty,
        desktopProtocolVersion: codeOssPin.protocolVersion,
        platform: process.platform,
        architecture: process.arch,
        node: process.version,
        files,
      },
      null,
      2,
    )}\n`,
  );

  execFileSync('tar', ['-czf', archive, '-C', directory, hostName], { stdio: 'inherit' });
  const archiveHash = await sha256(archive);
  await writeFile(join(directory, checksumName), `${archiveHash}  ${archiveName}\n`);
  await publishArtifact(directory);
  process.stdout.write(`${join(artifactsRoot, archiveName)}\nsha256 ${archiveHash}\n`);
}

/** Publishes complete artifacts under a shared lock and restores the previous build if a move fails.
 * @param {string} directory
 */
async function publishArtifact(directory) {
  const backup = join(artifactsRoot, `.${hostName}-publish`);
  await mkdir(backup);
  /** @type {string[]} */
  const replaced = [];
  /** @type {string[]} */
  const installed = [];
  let preserveBackup = false;
  try {
    for (const name of [archiveName, checksumName, hostName]) {
      const destination = join(artifactsRoot, name);
      try {
        await rename(destination, join(backup, name));
        replaced.push(name);
      } catch (error) {
        if (!hasErrorCode(error, 'ENOENT')) throw error;
      }
      await rename(join(directory, name), destination);
      installed.push(name);
    }
  } catch (error) {
    try {
      for (const name of installed) await rename(join(artifactsRoot, name), join(directory, name));
      for (const name of replaced) await rename(join(backup, name), join(artifactsRoot, name));
    } catch (restoreError) {
      preserveBackup = true;
      throw new AggregateError(
        [error, restoreError],
        `Could not restore the desktop artifact. Backups are in ${backup}.`,
        { cause: restoreError },
      );
    }
    throw error;
  } finally {
    if (!preserveBackup) await removeTemporaryDirectory(backup);
  }
}

/** @param {string} directory */
async function removeTemporaryDirectory(directory) {
  try {
    await rm(directory, { recursive: true, force: true });
  } catch (error) {
    console.warn(`Could not clean up ${directory}`, error);
  }
}

/** @param {string} directory */
async function checksums(directory) {
  // The manifest covers every staged byte before the archive itself is created.
  /** @type {{ path: string, sha256: string, bytes: number }[]} */
  const entries = [];
  await visit(directory);
  return entries.toSorted((left, right) => left.path.localeCompare(right.path));

  /** @param {string} current */
  async function visit(current) {
    for (const name of await readdir(current)) {
      const path = join(current, name);
      const info = await stat(path);
      if (info.isDirectory()) await visit(path);
      else if (info.isFile())
        entries.push({ path: relative(directory, path), sha256: await sha256(path), bytes: info.size });
    }
  }
}

/** @param {string} path */
async function sha256(path) {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}
