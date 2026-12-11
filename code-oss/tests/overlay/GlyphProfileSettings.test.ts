import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { GlyphFollowUpBehavior } from '#glyph/workbench/GlyphFollowUpBehavior.js';
import {
  ConfigurationTarget,
  type IConfigurationChangeEvent,
} from '#vs/platform/configuration/common/configuration.js';
import { TestConfigurationService } from '#vs/platform/configuration/test/common/testConfigurationService.js';
import { InMemoryStorageService, StorageScope, StorageTarget } from '#vs/platform/storage/common/storage.js';
import { GlyphProfileSettings } from '#vs/workbench/contrib/glyph/browser/GlyphProfileSettings.js';

describe(GlyphProfileSettings, () => {
  it('writes each provider choice independently when two windows have different storage views', () => {
    const prefix = 'glyph.agents.subagentModel.';
    const firstStorage = new InMemoryStorageService();
    const secondStorage = new InMemoryStorageService();
    const first = new GlyphProfileSettings(firstStorage, new TestConfigurationService());
    const second = new GlyphProfileSettings(secondStorage, new TestConfigurationService());
    onTestFinished(() => {
      first.dispose();
      second.dispose();
      firstStorage.dispose();
      secondStorage.dispose();
    });
    const accountModel = { kind: 'model', slug: 'child' } as const;

    first.setSubagentModel('openai', accountModel);
    second.setSubagentModel('another', { kind: 'disabled' });
    for (const key of secondStorage.keys(StorageScope.PROFILE, StorageTarget.USER)) {
      firstStorage.store(key, secondStorage.get(key, StorageScope.PROFILE), StorageScope.PROFILE, StorageTarget.USER);
    }

    expect(firstStorage.keys(StorageScope.PROFILE, StorageTarget.USER)).toEqual([
      `${prefix}openai`,
      `${prefix}another`,
    ]);
    expect(first.subagentModels(['another'])).toEqual([
      { provider: 'another', model: { kind: 'disabled' } },
      { provider: 'openai', model: accountModel },
    ]);
  });

  it('resets a saved choice with no workspace and keeps the legacy value suppressed after reopening', () => {
    const storage = new InMemoryStorageService();
    storage.store(
      GlyphProfileSettings.keys.subagentModels,
      JSON.stringify([{ provider: 'openai', model: { kind: 'disabled' } }]),
      StorageScope.PROFILE,
      StorageTarget.USER,
    );
    const settings = new GlyphProfileSettings(storage, new TestConfigurationService());
    expect(settings.subagentModels()).toEqual([{ provider: 'openai', model: { kind: 'disabled' } }]);
    settings.setSubagentModel('openai', undefined);

    const reopened = new GlyphProfileSettings(storage, new TestConfigurationService());
    onTestFinished(() => {
      reopened.dispose();
      settings.dispose();
      storage.dispose();
    });
    expect(reopened.subagentModels()).toEqual([]);
  });

  it('validates the profile limit and announces changes to sub-agent preferences', () => {
    const storage = new InMemoryStorageService();
    const settings = new GlyphProfileSettings(storage, new TestConfigurationService());
    const change = vi.fn();
    const subagentChange = vi.fn();
    settings.onDidChange(change);
    settings.onDidChangeSubagents(subagentChange);
    onTestFinished(() => {
      settings.dispose();
      storage.dispose();
    });

    const key = GlyphProfileSettings.keys.maxLiveSubagents;
    expect(settings.maxLiveSubagents).toBe(30);
    storage.store('unrelated', true, StorageScope.PROFILE, StorageTarget.USER);
    expect(change).not.toHaveBeenCalled();
    storage.store(key, '  ', StorageScope.PROFILE, StorageTarget.USER);
    expect(settings.maxLiveSubagents).toBe(30);
    expect(() => {
      settings.setMaxLiveSubagents(2.5);
    }).toThrow('whole number');
    settings.setMaxLiveSubagents(42);
    expect(settings.maxLiveSubagents).toBe(42);
    expect(change).toHaveBeenCalledTimes(2);
    expect(subagentChange).toHaveBeenCalledTimes(2);
  });

  it('keeps valid current provider choices when old or individual values are damaged', () => {
    const storage = new InMemoryStorageService();
    const settings = new GlyphProfileSettings(storage, new TestConfigurationService());
    onTestFinished(() => {
      settings.dispose();
      storage.dispose();
    });
    const key = GlyphProfileSettings.keys.subagentModels;
    storage.store(key, '{}', StorageScope.PROFILE, StorageTarget.USER);
    storage.store('glyph.agents.subagentModel.openai', '{', StorageScope.PROFILE, StorageTarget.USER);
    settings.setSubagentModel('local/provider', { kind: 'inherit' });
    expect(settings.subagentModels(['local/provider'])).toEqual([
      { provider: 'local/provider', model: { kind: 'inherit' } },
    ]);
    storage.store(key, '{', StorageScope.PROFILE, StorageTarget.USER);
    settings.setSubagentModel('local/provider', undefined);
    expect(settings.subagentModels(['local/provider'])).toEqual([]);
  });

  it('round-trips Glyph editor preferences through user settings', async () => {
    const storage = new InMemoryStorageService();
    const configuration = new TestConfigurationService();
    const settings = new GlyphProfileSettings(storage, configuration);
    const change = vi.fn();
    settings.onDidChange(change);
    onTestFinished(() => {
      settings.dispose();
      storage.dispose();
      configuration.onDidChangeConfigurationEmitter.dispose();
    });
    const keys = GlyphProfileSettings.keys;
    vi.spyOn(configuration, 'updateValue').mockImplementation((key, value) =>
      configuration.setUserConfiguration(key, value),
    );
    expect(settings.followUpBehavior).toBe(GlyphFollowUpBehavior.QUEUE);
    expect(settings.preferIntegratedBrowser).toBe(false);
    expect(settings.modeSwitchPolicy).toEqual({ autoApprove: false, timeoutSeconds: 15 });

    configuration.onDidChangeConfigurationEmitter.fire({
      affectsConfiguration: () => false,
    } as unknown as IConfigurationChangeEvent);
    expect(change).not.toHaveBeenCalled();
    for (const value of [5.5, 4, 301]) {
      await expect(settings.setModeSwitchTimeoutSeconds(value)).rejects.toThrow('between 5 and 300');
      await configuration.setUserConfiguration(keys.modeSwitchTimeoutSeconds, value);
      expect(settings.modeSwitchPolicy.timeoutSeconds).toBe(15);
    }
    await settings.setFollowUpBehavior(GlyphFollowUpBehavior.SEND_IMMEDIATELY);
    await settings.setPreferIntegratedBrowser(true);
    await settings.setModeSwitchAutoApprove(true);
    await settings.setModeSwitchTimeoutSeconds(45);
    configuration.onDidChangeConfigurationEmitter.fire({
      affectsConfiguration: (key: string) => key === keys.modeSwitchTimeoutSeconds,
    } as IConfigurationChangeEvent);
    expect(configuration.updateValue).toHaveBeenCalledWith(
      keys.modeSwitchTimeoutSeconds,
      45,
      ConfigurationTarget.USER_LOCAL,
    );
    expect(settings.followUpBehavior).toBe(GlyphFollowUpBehavior.SEND_IMMEDIATELY);
    expect(settings.preferIntegratedBrowser).toBe(true);
    expect(settings.modeSwitchPolicy).toEqual({ autoApprove: true, timeoutSeconds: 45 });
    expect(change).toHaveBeenCalledOnce();
  });
});
