import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import type { IpcMainInvokeEvent } from 'electron';
import { Disposable, toDisposable } from '#vs/base/common/lifecycle.js';
import { validatedIpcMain } from '#vs/base/parts/ipc/electron-main/ipcMain.js';
import { IEnvironmentMainService } from '#vs/platform/environment/electron-main/environmentMainService.js';
import { GLYPH_DEVELOPMENT_REBUILD_CHANNEL } from '#vs/platform/glyph/common/GlyphDevelopmentRebuild.js';
import { ILifecycleMainService } from '#vs/platform/lifecycle/electron-main/lifecycleMainService.js';
import { ILogService } from '#vs/platform/log/common/log.js';
import { IWindowsMainService } from '#vs/platform/windows/electron-main/windows.js';

/** Runs the fixed development build in the source checkout that owns the running app. */
export class GlyphDevelopmentRebuildService extends Disposable {
  private rebuilding = false;

  constructor(
    @IEnvironmentMainService environment: IEnvironmentMainService,
    @ILifecycleMainService private readonly lifecycle: ILifecycleMainService,
    @ILogService private readonly log: ILogService,
    @IWindowsMainService private readonly windows: IWindowsMainService,
  ) {
    super();
    if (environment.isBuilt) return;

    const checkout = resolve(environment.appRoot, '..', '..');
    validatedIpcMain.handle(GLYPH_DEVELOPMENT_REBUILD_CHANNEL, event => this.rebuild(event, checkout));
    this._register(
      toDisposable(() => {
        validatedIpcMain.removeHandler(GLYPH_DEVELOPMENT_REBUILD_CHANNEL);
      }),
    );
  }

  private async rebuild(event: IpcMainInvokeEvent, checkout: string): Promise<void> {
    if (!this.windows.getWindowByWebContents(event.sender)) throw new Error('The requesting Glyph window is unknown.');
    if (this.rebuilding) throw new Error('A Glyph rebuild is already running.');

    this.rebuilding = true;
    try {
      await this.build(checkout);
      await this.lifecycle.relaunch();
    } finally {
      this.rebuilding = false;
    }
  }

  private build(checkout: string): Promise<void> {
    this.log.info(`[Glyph rebuild] Building ${checkout}`);
    return new Promise((complete, fail) => {
      const child = spawn('pnpm', ['run', 'code-oss:rebuild'], { cwd: checkout, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.setEncoding('utf8').on('data', (data: string) => {
        this.log.info(`[Glyph rebuild] ${data}`);
      });
      child.stderr.setEncoding('utf8').on('data', (data: string) => {
        this.log.error(`[Glyph rebuild] ${data}`);
      });
      child.once('error', fail);
      child.once('close', (code, signal) => {
        if (code === 0) complete();
        else fail(new Error(`Glyph build exited with ${signal ?? `status ${code}`}.`));
      });
    });
  }
}
