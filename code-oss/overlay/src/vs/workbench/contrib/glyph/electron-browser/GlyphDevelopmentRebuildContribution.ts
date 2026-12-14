import { Disposable } from '#vs/base/common/lifecycle.js';
import { ipcRenderer } from '#vs/base/parts/sandbox/electron-browser/globals.js';
import { localize, localize2 } from '#vs/nls.js';
import { registerAction2 } from '#vs/platform/actions/common/actions.js';
import { GLYPH_DEVELOPMENT_REBUILD_CHANNEL } from '#vs/platform/glyph/common/GlyphDevelopmentRebuild.js';
import type { ServicesAccessor } from '#vs/platform/instantiation/common/instantiation.js';
import { IProgressService, ProgressLocation } from '#vs/platform/progress/common/progress.js';
import { AsyncAction2 } from '#vs/workbench/contrib/glyph/electron-browser/AsyncAction2.js';
import { IEditorService } from '#vs/workbench/services/editor/common/editorService.js';
import { IWorkbenchEnvironmentService } from '#vs/workbench/services/environment/common/environmentService.js';

export class GlyphDevelopmentRebuildContribution extends Disposable {
  static readonly ID = 'workbench.contrib.glyphDevelopmentRebuild';

  constructor(@IWorkbenchEnvironmentService environment: IWorkbenchEnvironmentService) {
    super();
    if (!environment.isBuilt) this._register(registerAction2(RebuildAndRelaunchGlyphAction));
  }
}

class RebuildAndRelaunchGlyphAction extends AsyncAction2 {
  constructor() {
    super({
      id: 'glyph.development.rebuildAndRelaunch',
      title: localize2('glyph.development.rebuildAndRelaunch', 'Rebuild and Relaunch'),
      category: localize2('glyph.development.category', 'Glyph'),
      f1: true,
    });
  }

  async run(accessor: ServicesAccessor): Promise<void> {
    const editors = accessor.get(IEditorService);
    const progress = accessor.get(IProgressService);
    if (!(await editors.saveAll()).success) return;

    await progress.withProgress(
      { location: ProgressLocation.Notification, title: localize('glyph.development.rebuilding', 'Rebuilding Glyph…') },
      async () => {
        try {
          await ipcRenderer.invoke(GLYPH_DEVELOPMENT_REBUILD_CHANNEL);
        } catch (error) {
          throw new Error(
            localize('glyph.development.rebuildError', '{0} See the Main log for build output.', String(error)),
            { cause: error },
          );
        }
      },
    );
  }
}
