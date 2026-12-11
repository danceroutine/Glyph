import { describe, expect, it, vi } from 'vitest';
import type { OpenAIAccountStore } from '#src/providers/openai/auth/OpenAIAccountStore.js';
import { OpenAIAccountService } from '#src/providers/openai/auth/OpenAIAccountService.js';

describe(OpenAIAccountService, () => {
  it('publishes account changes only to listeners in the initiating profile', async () => {
    const service = new OpenAIAccountService(fixtureStore());
    await service.initialize();
    const first = vi.fn();
    const sibling = vi.fn();
    const otherProfile = vi.fn();
    const account = { provider: 'fixture', id: 'id', label: 'Account', connected: true, inferenceAccess: true };
    const unsubscribe = service.onDidChange('first', first);
    service.onDidChange('first', sibling);
    service.onDidChange('second', otherProfile);

    service.notifyChanged('first', account);
    expect(first).toHaveBeenCalledExactlyOnceWith(account);
    expect(sibling).toHaveBeenCalledExactlyOnceWith(account);
    expect(otherProfile).not.toHaveBeenCalled();

    unsubscribe();
    service.notifyChanged('first', account);
    expect(first).toHaveBeenCalledOnce();
    expect(sibling).toHaveBeenCalledTimes(2);
    await service.dispose();
  });

  it('delivers changes past a closed listener and keeps newer subscriptions after stale disposal', async () => {
    const service = new OpenAIAccountService(fixtureStore());
    const throwing = vi.fn(() => {
      throw new Error('Workbench closed.');
    });
    const stopThrowing = service.onDidChange('profile', throwing);
    const receive = vi.fn();
    const account = { provider: 'fixture', id: 'id', label: 'Account', connected: true, inferenceAccess: true };

    service.notifyChanged('profile', account);
    expect(throwing).not.toHaveBeenCalled();
    await service.initialize();
    service.notifyChanged('unknown profile', account);
    service.onDidChange('profile', receive);
    service.notifyChanged('profile', account);
    expect(throwing).toHaveBeenCalledExactlyOnceWith(account);
    expect(receive).toHaveBeenCalledExactlyOnceWith(account);

    stopThrowing();
    const stopOld = service.onDidChange('replacement', throwing);
    stopOld();
    const stopNew = service.onDidChange('replacement', receive);
    stopOld();
    service.notifyChanged('replacement', account);
    expect(receive).toHaveBeenCalledTimes(2);

    stopNew();
    await service.dispose();
  });

  it('owns the exclusive store once while borrowed workspace stores cannot release it', async () => {
    const store = fixtureStore();
    const service = new OpenAIAccountService(store);
    await service.initialize();
    await service.initialize();
    const first = service.borrowStore();
    const second = service.borrowStore();
    await first.acquire();
    await first.load();
    await first.save();
    await first.release();
    await second.release();
    expect(store.acquire).toHaveBeenCalledTimes(1);
    expect(store.load).toHaveBeenCalledTimes(1);
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(store.release).not.toHaveBeenCalled();
    await service.dispose();
    await service.dispose();
    expect(store.release).toHaveBeenCalledTimes(1);
    expect(() => service.borrowStore()).toThrow(/not initialized/u);
  });

  it('releases the lock when loading fails and reports cleanup failures', async () => {
    const store = fixtureStore();
    vi.mocked(store.load).mockRejectedValueOnce(new Error('load'));
    const service = new OpenAIAccountService(store);
    await expect(service.initialize()).rejects.toThrow('load');
    expect(store.release).toHaveBeenCalledTimes(1);

    vi.mocked(store.load).mockRejectedValueOnce(new Error('load again'));
    vi.mocked(store.release).mockRejectedValueOnce(new Error('release'));
    await expect(service.initialize()).rejects.toBeInstanceOf(AggregateError);
  });
});

function fixtureStore(): OpenAIAccountStore {
  return {
    state: { version: 1, hostId: 'urn:uuid:test', accounts: [] },
    acquire: vi.fn(async () => {}),
    load: vi.fn(async () => {}),
    save: vi.fn(async () => {}),
    release: vi.fn(async () => {}),
  };
}
