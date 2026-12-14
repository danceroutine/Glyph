import { IFileDialogService } from '#vs/platform/dialogs/common/dialogs.js';
import type { GlyphRuleManagement } from '#glyph/workbench/GlyphConfigurationView.js';
import type { GlyphSkillsManagement } from '#glyph/workbench/GlyphSkillsManagement.js';
import { createDecorator } from '#vs/platform/instantiation/common/instantiation.js';
import { GlyphWorkbenchService } from '#vs/workbench/contrib/glyph/common/GlyphWorkbenchService.js';

export const IGlyphCatalogManagement = createDecorator<IGlyphCatalogManagement>('glyphCatalogManagement');

export interface IGlyphCatalogManagement {
  readonly _serviceBrand: undefined;
  readonly skills: GlyphSkillsManagement | undefined;
  readonly rules: GlyphRuleManagement | undefined;
}

/**
 * Projects the catalog controls available in this workbench window. Each access
 * reads the current host snapshot, so panes can refresh their controls when
 * workspace access or catalog state changes. Mutations run through the
 * workbench port and retain the host's authorization and proposal checks.
 */
export class GlyphCatalogManagement implements IGlyphCatalogManagement {
  declare readonly _serviceBrand: undefined;

  constructor(
    @GlyphWorkbenchService private readonly glyph: GlyphWorkbenchService,
    @IFileDialogService private readonly dialogs: IFileDialogService,
  ) {}

  /** Skill controls and the latest host-owned package preview, when management is available. */
  get skills(): GlyphSkillsManagement | undefined {
    const state = this.glyph.state;
    if (state.readOnly || state.skillTargets === undefined) return undefined;
    return {
      targets: state.skillTargets,
      ...(state.skillManagementMessage ? { message: state.skillManagementMessage } : {}),
      ...(state.skillPreview ? { preview: state.skillPreview } : {}),
      previewDraft: (targetId, draft) => this.glyph.previewSkill(targetId, { draft }),
      installLocal: (targetId, replaceId) =>
        this.glyph.previewLocalSkill(
          targetId,
          async () => {
            const selected = await this.dialogs.showOpenDialog({
              title: 'Select a skill package',
              canSelectFiles: false,
              canSelectFolders: true,
              canSelectMany: false,
            });
            return selected?.[0]?.fsPath;
          },
          replaceId,
        ),
      previewRepository: (targetId, source, replaceId) =>
        this.glyph.previewSkill(targetId, { source, ...(replaceId ? { replaceId } : {}) }),
      setEnabled: (id, enabled) => this.glyph.setSkillEnabled(id, enabled),
      remove: removeId => this.glyph.previewSkill('', { removeId }),
      apply: id => this.glyph.applySkill(id),
      discard: id => this.glyph.discardSkillPreview(id),
    };
  }

  /** User-rule controls for a writable window with an available instruction catalog. */
  get rules(): GlyphRuleManagement | undefined {
    const state = this.glyph.state;
    if (state.readOnly || state.instructionSources === undefined) return undefined;
    return {
      createUserRule: (name, activation, condition) => this.glyph.createUserRule(name, activation, condition),
      setUserRuleEnabled: (source, enabled) => this.glyph.setUserRuleEnabled(source, enabled),
      deleteUserRule: source => this.glyph.deleteUserRule(source),
    };
  }
}
