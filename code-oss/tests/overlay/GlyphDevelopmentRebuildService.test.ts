import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { resolve } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { GLYPH_DEVELOPMENT_REBUILD_CHANNEL } from '#vs/platform/glyph/common/GlyphDevelopmentRebuild.js';
import { GlyphDevelopmentRebuildService } from '#vs/platform/glyph/electron-main/GlyphDevelopmentRebuildService.js';

const ipc = vi.hoisted(() => {
  const handlers = new Map<string, (event: { sender: unknown }) => Promise<void>>();
  return {
    handlers,
    handle: handlers.set.bind(handlers),
    removeHandler: handlers.delete.bind(handlers),
  };
});
const spawn = vi.hoisted(() => vi.fn());

vi.mock('node:child_process', () => ({ spawn }));
vi.mock('#vs/base/parts/ipc/electron-main/ipcMain.js', () => ({ validatedIpcMain: ipc }));
vi.mock('#vs/platform/environment/electron-main/environmentMainService.js', () => ({
  IEnvironmentMainService: () => {},
}));
vi.mock('#vs/platform/lifecycle/electron-main/lifecycleMainService.js', () => ({ ILifecycleMainService: () => {} }));
vi.mock('#vs/platform/windows/electron-main/windows.js', () => ({ IWindowsMainService: () => {} }));

function fixture(isBuilt = false) {
  const checkout = resolve('source checkout');
  const window = {};
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
  spawn.mockReset().mockReturnValue(child);
  const lifecycle = { relaunch: vi.fn(async () => {}) };
  const log = { info: vi.fn(), error: vi.fn() };
  const service = new GlyphDevelopmentRebuildService(
    { isBuilt, appRoot: resolve(checkout, '.code-oss', 'src') } as never,
    lifecycle as never,
    log as never,
    { getWindowByWebContents: vi.fn((contents: unknown) => (contents === window ? {} : undefined)) } as never,
  );
  onTestFinished(() => {
    service.dispose();
  });
  return {
    checkout,
    child,
    lifecycle,
    log,
    service,
    request: (sender: unknown = window) => ipc.handlers.get(GLYPH_DEVELOPMENT_REBUILD_CHANNEL)!({ sender }),
  };
}

describe(GlyphDevelopmentRebuildService, () => {
  it('exposes the rebuild request only in development and removes it on disposal', () => {
    const packaged = fixture(true);
    expect(ipc.handlers.has(GLYPH_DEVELOPMENT_REBUILD_CHANNEL)).toBe(false);
    packaged.service.dispose();

    const development = fixture();
    expect(ipc.handlers.has(GLYPH_DEVELOPMENT_REBUILD_CHANNEL)).toBe(true);
    development.service.dispose();
    expect(ipc.handlers.has(GLYPH_DEVELOPMENT_REBUILD_CHANNEL)).toBe(false);
  });

  it('rebuilds its own source checkout once and relaunches only when the build succeeds', async () => {
    const { child, checkout, lifecycle, log, request } = fixture();
    await expect(request({})).rejects.toThrow('requesting Glyph window is unknown');
    expect(spawn).not.toHaveBeenCalled();

    const result = request();
    await expect(request()).rejects.toThrow('already running');
    expect(spawn).toHaveBeenCalledExactlyOnceWith('pnpm', ['run', 'code-oss:rebuild'], {
      cwd: checkout,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(lifecycle.relaunch).not.toHaveBeenCalled();
    child.stdout.write('Build output');
    child.stderr.write('Build warning');
    expect(log.info).toHaveBeenCalledWith('[Glyph rebuild] Build output');
    expect(log.error).toHaveBeenCalledWith('[Glyph rebuild] Build warning');

    child.emit('close', 0, null);
    await result;
    expect(lifecycle.relaunch).toHaveBeenCalledExactlyOnceWith();
  });

  it('keeps the window open after a failed build and allows another attempt', async () => {
    const { child, lifecycle, request } = fixture();
    const rejected = request();
    child.emit('close', 7, null);
    await expect(rejected).rejects.toThrow('status 7');
    expect(lifecycle.relaunch).not.toHaveBeenCalled();

    const retry = request();
    child.emit('close', 0, null);
    await retry;
    expect(lifecycle.relaunch).toHaveBeenCalledOnce();
  });

  it('reports a build that cannot be started or was terminated', async () => {
    const { child, lifecycle, request } = fixture();
    const unavailable = request();
    child.emit('error', new Error('spawn pnpm ENOENT'));
    await expect(unavailable).rejects.toThrow('spawn pnpm ENOENT');

    const terminated = request();
    child.emit('close', null, 'SIGTERM');
    await expect(terminated).rejects.toThrow('SIGTERM');
    expect(lifecycle.relaunch).not.toHaveBeenCalled();
  });
});
