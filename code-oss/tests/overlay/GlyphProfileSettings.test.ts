import { describe, expect, it, onTestFinished } from 'vitest';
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
});
