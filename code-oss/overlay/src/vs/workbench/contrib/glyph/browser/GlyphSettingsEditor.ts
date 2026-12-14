import { OPEN_GLYPH_IMPORT } from '#glyph/workbench/GlyphImportWizard.js';
import { GLYPH_SETTINGS_PROVIDERS } from '#glyph/workbench/GlyphSettingsProviders.js';
import { GlyphWorkbenchService } from '#vs/workbench/contrib/glyph/common/GlyphWorkbenchService.js';
import { GlyphWorkbenchStatus } from '#glyph/workbench/GlyphWorkbenchState.js';
import type { Dimension } from '#vs/base/browser/dom.js';
import type { CancellationToken } from '#vs/base/common/cancellation.js';
import { DisposableStore } from '#vs/base/common/lifecycle.js';
import { localize } from '#vs/nls.js';
import { CommandsRegistry, ICommandService } from '#vs/platform/commands/common/commands.js';
import { IConfigurationService } from '#vs/platform/configuration/common/configuration.js';
import type { IEditorOptions } from '#vs/platform/editor/common/editor.js';
import { INotificationService } from '#vs/platform/notification/common/notification.js';
import { IStorageService } from '#vs/platform/storage/common/storage.js';
import { ITelemetryService } from '#vs/platform/telemetry/common/telemetry.js';
import { IThemeService } from '#vs/platform/theme/common/themeService.js';
import { EditorPane } from '#vs/workbench/browser/parts/editor/editorPane.js';
import {
  EditorInputCapabilities,
  type IEditorOpenContext,
  type IUntypedEditorInput,
} from '#vs/workbench/common/editor.js';
import { EditorInput } from '#vs/workbench/common/editor/editorInput.js';
import type { IEditorGroup } from '#vs/workbench/services/editor/common/editorGroupsService.js';
import { IPreferencesService } from '#vs/workbench/services/preferences/common/preferences.js';
import type { GlyphSettingsState } from '#glyph/workbench/GlyphSettingsView.js';
import { GlyphProfileSettings } from './GlyphProfileSettings.js';
import { mountGlyphSettings } from './ui/mountGlyphWorkbench.js';

const OPEN_GLYPH_CONFIGURATION = 'glyph.openConfiguration';

export class GlyphSettingsInput extends EditorInput {
  static readonly ID = 'workbench.input.glyphSettings';
  readonly resource = undefined;

  override get capabilities(): EditorInputCapabilities {
    return EditorInputCapabilities.Singleton;
  }

  override get typeId(): string {
    return GlyphSettingsInput.ID;
  }

  override getName(): string {
    return localize('glyphSettingsTab', 'Glyph Settings');
  }

  override matches(other: EditorInput | IUntypedEditorInput): boolean {
    return super.matches(other) || other instanceof GlyphSettingsInput;
  }
}

/** Owns the native settings tab and adapts its controls to profile and editor preferences. */
export class GlyphSettingsEditor extends EditorPane {
  static readonly ID = 'workbench.editor.glyphSettings';
  private readonly mounted = this._register(new DisposableStore());
  private readonly profile: GlyphProfileSettings;
  private element: HTMLElement | undefined;

  constructor(
    group: IEditorGroup,
    @ITelemetryService telemetry: ITelemetryService,
    @IThemeService theme: IThemeService,
    @IStorageService storage: IStorageService,
    @IConfigurationService configuration: IConfigurationService,
    @IPreferencesService private readonly preferences: IPreferencesService,
    @ICommandService private readonly commands: ICommandService,
    @INotificationService private readonly notifications: INotificationService,
    @GlyphWorkbenchService private readonly glyph: GlyphWorkbenchService,
  ) {
    super(GlyphSettingsEditor.ID, group, telemetry, theme, storage);
    this.profile = this._register(new GlyphProfileSettings(storage, configuration));
  }

  override async setInput(
    input: EditorInput,
    options: IEditorOptions | undefined,
    context: IEditorOpenContext,
    token: CancellationToken,
  ): Promise<void> {
    this.mounted.clear();
    await super.setInput(input, options, context, token);
    if (token.isCancellationRequested || !this.element || !(input instanceof GlyphSettingsInput)) return;
    const view = this.mounted.add(
      mountGlyphSettings(this.element, this.state(), {
        loadAccountModels: (provider, accountId) => this.glyph.listAccountModels(provider, accountId),
        setSubagentModel: (provider, model) => {
          this.profile.setSubagentModel(provider, model);
        },
        setMaxLiveSubagents: limit => {
          this.profile.setMaxLiveSubagents(limit);
        },
        setFollowUpBehavior: value => {
          this.handle(this.profile.setFollowUpBehavior(value));
        },
        setPreferIntegratedBrowser: value => {
          this.handle(this.profile.setPreferIntegratedBrowser(value));
        },
        setModeSwitchAutoApprove: value => {
          this.handle(this.profile.setModeSwitchAutoApprove(value));
        },
        setModeSwitchTimeoutSeconds: value => {
          this.handle(this.profile.setModeSwitchTimeoutSeconds(value));
        },
        openEditorSettings: () => {
          this.handle(this.preferences.openSettings());
        },
        ...(CommandsRegistry.getCommand(OPEN_GLYPH_IMPORT)
          ? {
              openImport: () => {
                this.handle(this.commands.executeCommand(OPEN_GLYPH_IMPORT));
              },
            }
          : {}),
        ...(CommandsRegistry.getCommand(OPEN_GLYPH_CONFIGURATION)
          ? {
              openConfiguration: () => {
                this.handle(this.commands.executeCommand(OPEN_GLYPH_CONFIGURATION));
              },
            }
          : {}),
      }),
    );
    const refresh = () => {
      view.update(this.state());
    };
    this.mounted.add(this.profile.onDidChange(refresh));
    // Provider settings are sourced from the same account projection used by chat.
    let { accounts, providers, readOnly } = this.glyph.state;
    let connected = this.glyph.state.status !== GlyphWorkbenchStatus.DISCONNECTED;
    this.mounted.add(
      this.glyph.onDidChangeState(state => {
        const online = state.status !== GlyphWorkbenchStatus.DISCONNECTED;
        if (
          state.accounts === accounts &&
          state.providers === providers &&
          state.readOnly === readOnly &&
          online === connected
        )
          return;
        ({ accounts, providers, readOnly } = state);
        connected = online;
        refresh();
      }),
    );
  }

  override clearInput(): void {
    this.mounted.clear();
    super.clearInput();
  }

  override layout(dimension: Dimension): void {
    if (this.element) this.element.style.height = `${dimension.height}px`;
  }

  override focus(): void {
    super.focus();
    const section = this.element?.querySelector<HTMLElement>('nav button[aria-current="page"]');
    (section ?? this.element)?.focus();
  }

  protected override createEditor(parent: HTMLElement): void {
    this.element = parent.ownerDocument.createElement('div');
    this.element.tabIndex = -1;
    this.element.style.height = '100%';
    parent.append(this.element);
  }

  private state(): GlyphSettingsState {
    const { accounts, providers, readOnly, status } = this.glyph.state;
    const available = new Map(
      [...GLYPH_SETTINGS_PROVIDERS, ...(providers ?? [])].map(provider => [provider.id, provider]),
    );
    const models = this.profile.subagentModels(available.keys());
    return {
      canLoadModels: !readOnly && status !== GlyphWorkbenchStatus.DISCONNECTED,
      providers: [...available.values()].map(provider => {
        const preference = models.find(entry => entry.provider === provider.id)?.model;
        return {
          ...provider,
          accounts: accounts.filter(
            account => account.provider === provider.id && account.connected && account.inferenceAccess,
          ),
          ...(preference ? { subagentModel: preference } : {}),
        };
      }),
      maxLiveSubagents: this.profile.maxLiveSubagents,
      preferIntegratedBrowser: this.profile.preferIntegratedBrowser,
      followUpBehavior: this.profile.followUpBehavior,
      modeSwitchPolicy: this.profile.modeSwitchPolicy,
    };
  }

  private handle(action: Promise<unknown>): void {
    void action.catch(error => {
      this.notifications.error(error instanceof Error ? error : String(error));
    });
  }
}
