import type { GlyphConfigurationView } from '#glyph/workbench/GlyphConfigurationView.js';
import * as DOM from '#vs/base/browser/dom.js';
import type { CancellationToken } from '#vs/base/common/cancellation.js';
import { toErrorMessage } from '#vs/base/common/errorMessage.js';
import { DisposableStore } from '#vs/base/common/lifecycle.js';
import type { IEditorOptions } from '#vs/platform/editor/common/editor.js';
import { INotificationService } from '#vs/platform/notification/common/notification.js';
import { IStorageService } from '#vs/platform/storage/common/storage.js';
import { ITelemetryService } from '#vs/platform/telemetry/common/telemetry.js';
import { IThemeService } from '#vs/platform/theme/common/themeService.js';
import { localize } from '#vs/nls.js';
import { EditorPane } from '#vs/workbench/browser/parts/editor/editorPane.js';
import {
  EditorInputCapabilities,
  type IEditorOpenContext,
  type IUntypedEditorInput,
} from '#vs/workbench/common/editor.js';
import { EditorInput } from '#vs/workbench/common/editor/editorInput.js';
import { GlyphWorkbenchService } from '#vs/workbench/contrib/glyph/common/GlyphWorkbenchService.js';
import type { IEditorGroup } from '#vs/workbench/services/editor/common/editorGroupsService.js';
import { IGlyphCatalogManagement } from './GlyphCatalogManagement.js';
import { mountGlyphConfiguration } from './ui/mountGlyphWorkbench.js';

export class GlyphConfigurationInput extends EditorInput {
  static readonly ID = 'workbench.input.glyphConfiguration';
  readonly resource = undefined;

  private content: HTMLElement | undefined;
  private view: ReturnType<typeof mountGlyphConfiguration> | undefined;

  override get capabilities(): EditorInputCapabilities {
    return EditorInputCapabilities.Singleton;
  }

  override get typeId(): string {
    return GlyphConfigurationInput.ID;
  }

  override getName(): string {
    return localize('glyphConfigurationTab', 'Glyph Configuration');
  }

  override matches(other: EditorInput | IUntypedEditorInput): boolean {
    return super.matches(other) || other instanceof GlyphConfigurationInput;
  }

  /** Owns the mounted form for the tab lifetime, including when its editor group hides it. */
  showIn(parent: HTMLElement, catalogs: GlyphConfigurationView): ReturnType<typeof mountGlyphConfiguration> {
    if (this.content && this.view) {
      this.view.update(catalogs);
    } else {
      this.content = parent.ownerDocument.createElement('div');
      this.content.style.height = '100%';
      this.view = this._register(mountGlyphConfiguration(this.content, catalogs));
    }
    parent.append(this.content);
    return this.view;
  }
}

/** Hosts the configuration UI and exposes the live catalogs available to this workbench window. */
export class GlyphConfigurationEditor extends EditorPane {
  static readonly ID = 'workbench.editor.glyphConfiguration';
  private readonly mounted = this._register(new DisposableStore());
  private element: HTMLElement | undefined;

  constructor(
    group: IEditorGroup,
    @ITelemetryService telemetry: ITelemetryService,
    @IThemeService theme: IThemeService,
    @IStorageService storage: IStorageService,
    @GlyphWorkbenchService private readonly glyph: GlyphWorkbenchService,
    @IGlyphCatalogManagement private readonly management: IGlyphCatalogManagement,
    @INotificationService private readonly notifications: INotificationService,
  ) {
    super(GlyphConfigurationEditor.ID, group, telemetry, theme, storage);
  }

  override layout(dimension: DOM.Dimension): void {
    if (this.element) this.element.style.height = `${dimension.height}px`;
  }

  override focus(): void {
    super.focus();
    this.element?.focus();
  }

  override async setInput(
    input: EditorInput,
    options: IEditorOptions | undefined,
    context: IEditorOpenContext,
    token: CancellationToken,
  ): Promise<void> {
    this.mounted.clear();
    await super.setInput(input, options, context, token);
    if (token.isCancellationRequested || !this.element || !(input instanceof GlyphConfigurationInput)) return;
    const view = input.showIn(this.element, this.catalogs());
    this.mounted.add(
      this.glyph.onDidChangeState(() => {
        view.update(this.catalogs());
      }),
    );
  }

  override clearInput(): void {
    this.mounted.clear();
    if (this.element) DOM.clearNode(this.element);
    super.clearInput();
  }

  protected override createEditor(parent: HTMLElement): void {
    this.element = DOM.append(parent, DOM.$('.glyph-configuration-editor', { tabindex: -1 }));
  }

  private catalogs(): GlyphConfigurationView {
    const state = this.glyph.state;
    const { skills: skillManagement, rules: ruleManagement } = this.management;
    return {
      skills: state.skills ?? [],
      sources: state.instructionSources ?? [],
      ...(skillManagement && { skillManagement }),
      ...(ruleManagement && { ruleManagement }),
      openSkill: skill => {
        void this.glyph.openLink(`glyph-skill:${encodeURIComponent(skill.id)}`).catch((error: unknown) => {
          this.notifications.error(toErrorMessage(error));
        });
      },
      openSource: source => this.glyph.openLink(`glyph-instruction:${encodeURIComponent(source.id)}`),
      refreshCatalog: catalog =>
        catalog === 'skills' ? this.glyph.refreshSkills() : this.glyph.refreshInstructionSources(),
    };
  }
}
