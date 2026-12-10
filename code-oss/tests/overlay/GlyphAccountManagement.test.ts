import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { GlyphWorkbenchCommandType as Command } from '#glyph/protocol/GlyphWorkbenchCommand.js';
import { GlyphDesktopCommandError, GlyphDesktopErrorCode } from '#glyph/protocol/GlyphDesktopError.js';
import type { GlyphAccountSummary } from '#glyph/protocol/events/GlyphAccountSummary.js';
import { GlyphAccountManagement } from '#vs/workbench/contrib/glyph/browser/GlyphAccountManagement.js';
import type { IDialogService } from '#vs/platform/dialogs/common/dialogs.js';
import type { INotificationService } from '#vs/platform/notification/common/notification.js';
import type { IQuickInputService } from '#vs/platform/quickinput/common/quickInput.js';
import { Deferred } from '#src/shared/Deferred.js';

const account = {
  provider: 'fixture',
  id: 'account',
  label: 'Fixture account',
  connected: true,
  inferenceAccess: true,
} satisfies GlyphAccountSummary;

function fixture() {
  let windowRevision = 0;
  const accounts = vi.fn((): readonly GlyphAccountSummary[] => [account]);
  const isReadOnly = vi.fn(() => false);
  const request = vi
    .fn<ConstructorParameters<typeof GlyphAccountManagement>[0]['request']>()
    .mockResolvedValue(undefined);
  const useSignedInAccountForDraft = vi.fn(async () => {});
  const pick = vi.fn(async (items: readonly unknown[]) => items.at(-1));
  const confirmation = new Deferred<{ confirmed: boolean }>();
  const confirm = vi.fn(() => confirmation.promise);
  const warn = vi.fn();
  const info = vi.fn();
  const management = new GlyphAccountManagement(
    {
      accounts,
      isReadOnly,
      bindToWindow: () => {
        const boundRevision = windowRevision;
        return () => {
          if (boundRevision !== windowRevision) throw new Error('Workspace changed.');
        };
      },
      request,
      reveal: async () => {},
      useSignedInAccountForDraft,
    },
    { pick } as unknown as IQuickInputService,
    { confirm } as Partial<IDialogService> as IDialogService,
    { info, warn } as Partial<INotificationService> as INotificationService,
  );
  onTestFinished(() => {
    management.dispose();
  });
  return {
    management,
    accounts,
    isReadOnly,
    request,
    pick,
    confirm,
    warn,
    info,
    confirmation,
    useSignedInAccountForDraft,
    rebind: () => {
      windowRevision++;
    },
  };
}

describe(GlyphAccountManagement, () => {
  it.each([
    [new Error('Could not load accounts.'), 'Could not load accounts.'],
    ['opaque failure', 'Glyph accounts are unavailable.'],
  ])('reports a failed account refresh', async (error, message) => {
    const { management, request, warn } = fixture();
    request.mockRejectedValueOnce(error);

    await expect(management.listItems()).resolves.toEqual([]);

    expect(warn).toHaveBeenCalledExactlyOnceWith(message);
  });

  it('shows saved accounts in read-only windows and directs changes to the owning window', async () => {
    const { management, isReadOnly, request, pick, info } = fixture();
    isReadOnly.mockReturnValue(true);
    const items = await management.listItems();

    expect(items).toHaveLength(1);
    await items[0].manage();
    await management.addAccount();

    expect(pick).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.map(([command]) => command.type)).toEqual([
      Command.REQUEST_SNAPSHOT,
      Command.REQUEST_SNAPSHOT,
    ]);
  });

  it('checks that a saved account still exists before offering its management actions', async () => {
    const { management, accounts, pick } = fixture();
    const [item] = await management.listItems();
    accounts.mockReturnValue([]);

    await expect(item.manage()).rejects.toThrow('This Glyph account is no longer available.');
    expect(pick).not.toHaveBeenCalled();
  });

  it('keeps a signed-out account reconnectable from its management menu', async () => {
    const { management, accounts, request, pick, useSignedInAccountForDraft } = fixture();
    accounts.mockReturnValue([{ ...account, connected: false }]);
    const [item] = await management.listItems();

    await item.manage();

    expect(pick).toHaveBeenCalledOnce();
    expect(pick.mock.calls[0][0]).toEqual([{ label: 'Reconnect', run: expect.any(Function) }]);
    expect(request).toHaveBeenCalledWith({
      type: Command.SIGN_IN_ACCOUNT,
      account: { provider: account.provider, id: account.id },
    });
    expect(useSignedInAccountForDraft).toHaveBeenCalledOnce();
  });

  it('offers saved accounts requiring model access from the add-account picker', async () => {
    const { management, accounts, request, pick } = fixture();
    accounts.mockReturnValue([{ ...account, inferenceAccess: false }]);
    pick.mockImplementationOnce(async items => items[0]);

    await management.addAccount();

    const identity = { provider: account.provider, id: account.id };
    expect(pick.mock.calls[0][0]).toEqual([
      { label: 'Reconnect Fixture account', account: identity },
      { label: 'Connect a new account', account: undefined },
    ]);
    expect(request).toHaveBeenCalledWith({ type: Command.SIGN_IN_ACCOUNT, account: identity });
  });

  it('leaves an account alone when its management picker is dismissed', async () => {
    const { management, request, pick } = fixture();
    pick.mockResolvedValueOnce(undefined);
    const [item] = await management.listItems();

    await item.manage();

    expect(request).toHaveBeenCalledExactlyOnceWith({ type: Command.REQUEST_SNAPSHOT, afterSequence: 0 });
  });

  it.each(['dismissed', 'ownership lost'])('does not sign in when the account picker is %s', async reason => {
    const { management, request, pick, isReadOnly } = fixture();
    pick.mockImplementationOnce(async items => {
      if (reason === 'dismissed') return undefined;
      isReadOnly.mockReturnValue(true);
      return items.at(-1);
    });

    await management.addAccount();

    expect(request).toHaveBeenCalledExactlyOnceWith({ type: Command.REQUEST_SNAPSHOT, afterSequence: 0 });
  });

  it.each([
    [new Error('Browser sign-in failed.'), 'Browser sign-in failed.'],
    ['opaque failure', 'Sign-in failed.'],
  ])('shows a sign-in failure and clears it when sign-in succeeds', async (error, message) => {
    const { management, request, useSignedInAccountForDraft } = fixture();
    request.mockResolvedValueOnce(undefined).mockRejectedValueOnce(error);

    await management.addAccount();
    expect(management.state).toEqual({ accountSignInError: message });

    await management.addAccount();
    expect(management.state).toEqual({});
    expect(useSignedInAccountForDraft).toHaveBeenCalledOnce();
  });

  it('allows retrying provider revocation after sign-out reports a failure', async () => {
    const { management, request, confirm } = fixture();
    const [item] = await management.listItems();
    let signOutAttempts = 0;
    request.mockImplementation(async command => {
      if (command.type === Command.SIGN_OUT_ACCOUNT && ++signOutAttempts === 1)
        throw new GlyphDesktopCommandError(
          GlyphDesktopErrorCode.ACCOUNT_REVOCATION_UNCONFIRMED,
          'Remote revocation failed',
        );
    });
    confirm.mockResolvedValueOnce({ confirmed: true }).mockResolvedValueOnce({ confirmed: true });

    await item.manage();

    expect(confirm).toHaveBeenLastCalledWith({
      type: 'warning',
      message: 'Remote revocation failed',
      primaryButton: 'Retry Revocation',
    });
    expect(signOutAttempts).toBe(2);
    expect(
      request.mock.calls.map(([command]) => command).filter(command => command.type === Command.SIGN_OUT_ACCOUNT),
    ).toEqual([
      { type: Command.SIGN_OUT_ACCOUNT, account: { provider: account.provider, id: account.id } },
      { type: Command.SIGN_OUT_ACCOUNT, account: { provider: account.provider, id: account.id }, retry: true },
    ]);
  });

  it('shows an error without offering a revocation retry when sign-out never started', async () => {
    const { management, request, confirm, warn } = fixture();
    const [item] = await management.listItems();
    request.mockImplementation(async command => {
      if (command.type === Command.SIGN_OUT_ACCOUNT)
        throw new Error('Finish signing in before signing out an account.');
    });
    confirm.mockResolvedValueOnce({ confirmed: true });

    await item.manage();

    expect(confirm).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledExactlyOnceWith('Finish signing in before signing out an account.');
  });

  it.each(['declined', 'ownership lost'])('does not sign out when confirmation is %s', async result => {
    const { management, request, confirm, isReadOnly } = fixture();
    const [item] = await management.listItems();
    confirm.mockImplementationOnce(async () => {
      if (result === 'ownership lost') isReadOnly.mockReturnValue(true);
      return { confirmed: result !== 'declined' };
    });

    await item.manage();

    expect(request).toHaveBeenCalledExactlyOnceWith({ type: Command.REQUEST_SNAPSHOT, afterSequence: 0 });
  });

  it.each(['declined', 'ownership lost'])('does not retry revocation when the retry is %s', async result => {
    const { management, request, confirm, isReadOnly } = fixture();
    const [item] = await management.listItems();
    request
      .mockRejectedValueOnce(
        new GlyphDesktopCommandError(GlyphDesktopErrorCode.ACCOUNT_REVOCATION_UNCONFIRMED, 'Revocation failed.'),
      )
      .mockRejectedValueOnce(new Error('Could not refresh accounts.'));
    confirm.mockResolvedValueOnce({ confirmed: true }).mockImplementationOnce(async () => {
      if (result === 'ownership lost') isReadOnly.mockReturnValue(true);
      return { confirmed: result !== 'declined' };
    });

    await item.manage();

    expect(confirm).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.map(([command]) => command.type)).toEqual([
      Command.REQUEST_SNAPSHOT,
      Command.SIGN_OUT_ACCOUNT,
      Command.REQUEST_SNAPSHOT,
    ]);
  });

  it('shows a generic sign-out error when the host returns an opaque failure', async () => {
    const { management, request, confirm, warn } = fixture();
    const [item] = await management.listItems();
    request.mockRejectedValueOnce('opaque failure');
    confirm.mockResolvedValueOnce({ confirmed: true });

    await item.manage();

    expect(confirm).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledExactlyOnceWith('Sign-out failed.');
  });

  it('shares sign-in progress and cancellation across entry points', async () => {
    const { management, request, pick, useSignedInAccountForDraft } = fixture();
    const signIn = new Deferred<void>();
    request.mockImplementation(async command => {
      if (command.type === Command.SIGN_IN_ACCOUNT) return signIn.promise;
      if (command.type === Command.CANCEL_ACCOUNT_SIGN_IN) signIn.resolve(undefined);
    });
    const items = await management.listItems();
    const fromMenu = items.at(-1)!.manage();
    await management.addAccount();
    await vi.waitFor(() => {
      expect(management.state.accountSignInPending).toBe(true);
    });
    expect(pick).toHaveBeenCalledOnce();

    await management.cancelSignIn();
    await fromMenu;

    expect(request).toHaveBeenCalledWith({ type: Command.CANCEL_ACCOUNT_SIGN_IN });
    expect(management.state).toEqual({});
    expect(useSignedInAccountForDraft).not.toHaveBeenCalled();
  });

  it('can retry a failed cancellation and hides a subsequent error from a cancelled sign-in', async () => {
    const { management, request, useSignedInAccountForDraft } = fixture();
    const signIn = new Deferred<void>();
    const cancellation = new Deferred<void>();
    let attempts = 0;
    request.mockImplementation(async command => {
      if (command.type === Command.SIGN_IN_ACCOUNT) return signIn.promise;
      if (command.type === Command.CANCEL_ACCOUNT_SIGN_IN) {
        if (++attempts === 1) throw new Error('Could not cancel.');
        return cancellation.promise;
      }
    });

    await management.cancelSignIn();
    const adding = management.addAccount();
    await vi.waitFor(() => {
      expect(management.state.accountSignInPending).toBe(true);
    });
    await expect(management.cancelSignIn()).rejects.toThrow('Could not cancel.');
    const cancelling = management.cancelSignIn();
    await management.cancelSignIn();
    signIn.reject(new Error('Late provider failure.'));
    cancellation.resolve(undefined);

    await Promise.all([adding, cancelling]);
    expect(attempts).toBe(2);
    expect(management.state).toEqual({});
    expect(useSignedInAccountForDraft).not.toHaveBeenCalled();
  });

  it('does not select an account for the draft when sign-in is cancelled during the final refresh', async () => {
    const { management, request, useSignedInAccountForDraft } = fixture();
    const refresh = new Deferred<void>();
    let snapshots = 0;
    request.mockImplementation(async command => {
      if (command.type === Command.REQUEST_SNAPSHOT && ++snapshots === 2) return refresh.promise;
      if (command.type === Command.CANCEL_ACCOUNT_SIGN_IN) refresh.resolve(undefined);
    });

    const adding = management.addAccount();
    await vi.waitFor(() => {
      expect(snapshots).toBe(2);
    });
    await management.cancelSignIn();
    await adding;

    expect(management.state).toEqual({});
    expect(useSignedInAccountForDraft).not.toHaveBeenCalled();
  });

  it('cancels only a sign-in that has reached the provider', async () => {
    const { management, request, pick } = fixture();
    const pendingPicker = new Deferred<undefined>();
    pick.mockReturnValueOnce(pendingPicker.promise);

    const adding = management.addAccount();
    await vi.waitFor(() => {
      expect(pick).toHaveBeenCalledOnce();
    });
    await management.cancelSignIn();
    pendingPicker.resolve(undefined);
    await adding;

    expect(request).toHaveBeenCalledExactlyOnceWith({ type: Command.REQUEST_SNAPSHOT, afterSequence: 0 });
  });

  it('does not send a sign-out after the window binding changes during confirmation', async () => {
    const { management, request, confirm, confirmation, rebind } = fixture();
    const [item] = await management.listItems();
    expect(item).toMatchObject({ label: account.label, description: 'Glyph · Connected' });
    const rejected = expect(item.manage()).rejects.toThrow('Workspace changed.');
    await vi.waitFor(() => {
      expect(confirm).toHaveBeenCalledOnce();
    });
    rebind();
    confirmation.resolve({ confirmed: true });

    await rejected;
    expect(request).toHaveBeenCalledExactlyOnceWith({ type: Command.REQUEST_SNAPSHOT, afterSequence: 0 });
  });
});
