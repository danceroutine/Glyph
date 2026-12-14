import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { MenuId, MenuRegistry } from '#vs/platform/actions/common/actions.js';
import { CommandsRegistry } from '#vs/platform/commands/common/commands.js';
import { GLYPH_DEVELOPMENT_REBUILD_CHANNEL } from '#vs/platform/glyph/common/GlyphDevelopmentRebuild.js';
import type { ServicesAccessor } from '#vs/platform/instantiation/common/instantiation.js';
import { InstantiationService } from '#vs/platform/instantiation/common/instantiationService.js';
import { ServiceCollection } from '#vs/platform/instantiation/common/serviceCollection.js';
import { IProgressService, ProgressLocation } from '#vs/platform/progress/common/progress.js';
import { GlyphDevelopmentRebuildContribution } from '#vs/workbench/contrib/glyph/electron-browser/GlyphDevelopmentRebuildContribution.js';
import { IEditorService } from '#vs/workbench/services/editor/common/editorService.js';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('#vs/base/parts/sandbox/electron-browser/globals.js', () => ({ ipcRenderer: { invoke } }));

const commandId = 'glyph.development.rebuildAndRelaunch';

function workbench(isBuilt: boolean) {
  const contribution = new GlyphDevelopmentRebuildContribution({ isBuilt } as never);
  const saveAll = vi.fn(async () => ({ success: true, editors: [] }));
  const withProgress = vi.fn(async (_options: unknown, task: () => Promise<void>) => task());
  const instantiation = new InstantiationService(
    new ServiceCollection([IEditorService, { saveAll }], [IProgressService, { withProgress }]),
  );
  invoke.mockReset();
  onTestFinished(() => {
    contribution.dispose();
    instantiation.dispose();
  });
  return {
    run: () => {
      const handler = CommandsRegistry.getCommand(commandId)!.handler as (accessor: ServicesAccessor) => Promise<void>;
      return instantiation.invokeFunction(handler);
    },
    saveAll,
    withProgress,
  };
}

describe(GlyphDevelopmentRebuildContribution, () => {
  it('does not register a rebuild command in a packaged window', () => {
    workbench(true);
    expect(CommandsRegistry.getCommand(commandId)).toBeUndefined();
    expect(MenuRegistry.getMenuItems(MenuId.CommandPalette)).not.toContainEqual(
      expect.objectContaining({ command: expect.objectContaining({ id: commandId }) }),
    );
  });

  it('saves open editors and shows progress for the development palette command', async () => {
    const { run, saveAll, withProgress } = workbench(false);
    expect(MenuRegistry.getMenuItems(MenuId.CommandPalette)).toContainEqual(
      expect.objectContaining({ command: expect.objectContaining({ id: commandId }) }),
    );
    await run();
    expect(saveAll).toHaveBeenCalledBefore(invoke);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(GLYPH_DEVELOPMENT_REBUILD_CHANNEL);
    expect(withProgress).toHaveBeenCalledWith(
      expect.objectContaining({ location: ProgressLocation.Notification, title: 'Rebuilding Glyph…' }),
      expect.any(Function),
    );
  });

  it('keeps the existing build if saving fails and points to the log if rebuilding fails', async () => {
    const { run, saveAll } = workbench(false);
    saveAll.mockResolvedValueOnce({ success: false, editors: [] });
    await run();
    expect(invoke).not.toHaveBeenCalled();

    invoke.mockRejectedValueOnce(new Error('Build failed'));
    await expect(run()).rejects.toThrow('See the Main log for build output');
  });
});
