import { GLYPH_SETTINGS_PROVIDERS } from '#glyph/workbench/GlyphSettingsProviders.js';
import {
  isProviderSubagentModelPreferences,
  isSubagentModelPreference,
  type ProviderSubagentModelPreference,
  type SubagentModelPreference,
} from '#vs/platform/glyph/chat/SubagentModelPreference.js';
import { Emitter } from '#vs/base/common/event.js';
import { Disposable } from '#vs/base/common/lifecycle.js';
import { ConfigurationTarget, IConfigurationService } from '#vs/platform/configuration/common/configuration.js';
import { DEFAULT_SUBAGENT_LIMIT, isSubagentLimit } from '#vs/platform/glyph/chat/SubagentLimit.js';
import { IStorageService, StorageScope, StorageTarget } from '#vs/platform/storage/common/storage.js';
import type { GlyphModeSwapPolicy } from '#glyph/protocol/events/GlyphModeSwap.js';
import { GlyphFollowUpBehavior } from '#glyph/workbench/GlyphFollowUpBehavior.js';

/** Owns personal Glyph preferences and preserves existing settings.json values. */
export class GlyphProfileSettings extends Disposable {
  static readonly keys = {
    maxLiveSubagents: 'glyph.agents.maxLiveSubagents',
    subagentModels: 'glyph.agents.subagentModels',
    followUpBehavior: 'glyph.chat.followUpBehavior',
    integratedBrowser: 'glyph.preferOpeningWebLinksInGlyph',
    modeSwitchAutoApprove: 'glyph.modeSwitch.autoApprove',
    modeSwitchTimeoutSeconds: 'glyph.modeSwitch.timeoutSeconds',
  } as const;
  private static readonly subagentModelPrefix = 'glyph.agents.subagentModel.';
  private readonly change = this._register(new Emitter<void>());
  readonly onDidChange = this.change.event;
  private readonly subagentChange = this._register(new Emitter<void>());
  readonly onDidChangeSubagents = this.subagentChange.event;

  constructor(
    @IStorageService private readonly storage: IStorageService,
    @IConfigurationService private readonly configuration: IConfigurationService,
  ) {
    super();
    this._register(
      storage.onDidChangeValue(
        StorageScope.PROFILE,
        undefined,
        this._store,
      )(event => {
        const { key } = event;
        if (
          key !== GlyphProfileSettings.keys.maxLiveSubagents &&
          key !== GlyphProfileSettings.keys.subagentModels &&
          !key.startsWith(GlyphProfileSettings.subagentModelPrefix)
        )
          return;
        this.change.fire();
        this.subagentChange.fire();
      }),
    );
    this._register(
      configuration.onDidChangeConfiguration(event => {
        if (Object.values(GlyphProfileSettings.keys).some(key => event.affectsConfiguration(key))) this.change.fire();
      }),
    );
  }

  get maxLiveSubagents(): number {
    const stored = this.storage.get(GlyphProfileSettings.keys.maxLiveSubagents, StorageScope.PROFILE);
    const limit = stored === undefined || stored.trim() === '' ? undefined : Number(stored);
    return isSubagentLimit(limit) ? limit : DEFAULT_SUBAGENT_LIMIT;
  }

  subagentModels(available: Iterable<string> = []): readonly ProviderSubagentModelPreference[] {
    const scope = StorageScope.PROFILE;
    const prefix = GlyphProfileSettings.subagentModelPrefix;
    const legacy = new Map(this.legacySubagentModels().map(({ provider, model }) => [provider, model]));
    const providers = new Set([
      ...GLYPH_SETTINGS_PROVIDERS.map(provider => provider.id),
      ...available,
      ...legacy.keys(),
    ]);
    const choices: ProviderSubagentModelPreference[] = [];
    for (const provider of [...providers].toSorted((left, right) => left.localeCompare(right))) {
      const stored = this.storage.get(prefix + encodeURIComponent(provider), scope);
      if (stored === undefined) {
        const model = legacy.get(provider);
        if (model) choices.push({ provider, model });
        continue;
      }
      try {
        const model: unknown = JSON.parse(stored);
        if (isSubagentModelPreference(model)) choices.push({ provider, model });
      } catch {
        // Ignore damaged storage entries for individual providers.
      }
    }
    return choices;
  }

  setSubagentModel(provider: string, model: SubagentModelPreference | undefined): void {
    const key = GlyphProfileSettings.subagentModelPrefix + encodeURIComponent(provider);
    if (model || this.legacySubagentModels().some(entry => entry.provider === provider))
      this.storage.store(key, JSON.stringify(model ?? null), StorageScope.PROFILE, StorageTarget.USER);
    else this.storage.remove(key, StorageScope.PROFILE);
  }

  get followUpBehavior(): GlyphFollowUpBehavior {
    return this.configuration.getValue<GlyphFollowUpBehavior>(GlyphProfileSettings.keys.followUpBehavior) ===
      GlyphFollowUpBehavior.SEND_IMMEDIATELY
      ? GlyphFollowUpBehavior.SEND_IMMEDIATELY
      : GlyphFollowUpBehavior.QUEUE;
  }

  get preferIntegratedBrowser(): boolean {
    return this.configuration.getValue<unknown>(GlyphProfileSettings.keys.integratedBrowser) === true;
  }

  get modeSwitchPolicy(): GlyphModeSwapPolicy {
    const { modeSwitchAutoApprove, modeSwitchTimeoutSeconds } = GlyphProfileSettings.keys;
    const seconds = this.configuration.getValue<number>(modeSwitchTimeoutSeconds);
    return {
      autoApprove: this.configuration.getValue<unknown>(modeSwitchAutoApprove) === true,
      timeoutSeconds: Number.isInteger(seconds) && seconds >= 5 && seconds <= 300 ? seconds : 15,
    };
  }

  setMaxLiveSubagents(limit: number): void {
    if (!isSubagentLimit(limit)) throw new Error('Enter a whole number of zero or more.');
    this.storage.store(GlyphProfileSettings.keys.maxLiveSubagents, limit, StorageScope.PROFILE, StorageTarget.USER);
  }

  setFollowUpBehavior(value: GlyphFollowUpBehavior): Promise<void> {
    return this.configuration.updateValue(
      GlyphProfileSettings.keys.followUpBehavior,
      value,
      ConfigurationTarget.USER_LOCAL,
    );
  }

  setPreferIntegratedBrowser(value: boolean): Promise<void> {
    return this.configuration.updateValue(
      GlyphProfileSettings.keys.integratedBrowser,
      value,
      ConfigurationTarget.USER_LOCAL,
    );
  }

  setModeSwitchAutoApprove(value: boolean): Promise<void> {
    return this.configuration.updateValue(
      GlyphProfileSettings.keys.modeSwitchAutoApprove,
      value,
      ConfigurationTarget.USER_LOCAL,
    );
  }

  setModeSwitchTimeoutSeconds(value: number): Promise<void> {
    if (!Number.isInteger(value) || value < 5 || value > 300)
      return Promise.reject(new Error('Enter a whole number between 5 and 300 seconds.'));
    return this.configuration.updateValue(
      GlyphProfileSettings.keys.modeSwitchTimeoutSeconds,
      value,
      ConfigurationTarget.USER_LOCAL,
    );
  }

  private legacySubagentModels(): readonly ProviderSubagentModelPreference[] {
    try {
      const value: unknown = JSON.parse(
        this.storage.get(GlyphProfileSettings.keys.subagentModels, StorageScope.PROFILE) ?? '[]',
      );
      return isProviderSubagentModelPreferences(value) ? value : [];
    } catch {
      return [];
    }
  }
}
