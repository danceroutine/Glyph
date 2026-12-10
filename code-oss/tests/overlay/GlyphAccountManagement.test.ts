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
  const request = vi
    .fn<ConstructorParameters<typeof GlyphAccountManagement>[0]['request']>()
    .mockResolvedValue(undefined);
  const useSignedInAccountForDraft = vi.fn(async () => {});
  const pick = vi.fn(async (items: readonly unknown[]) => items.at(-1));
  const confirmation = new Deferred<{ confirmed: boolean }>();
  const confirm = vi.fn(() => confirmation.promise);
  const warn = vi.fn();
  const management = new GlyphAccountManagement(
    {
      accounts: () => [account],
      isReadOnly: () => false,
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
    { info: vi.fn(), warn } as Partial<INotificationService> as INotificationService,
  );
  onTestFinished(() => {
    management.dispose();
  });
  return {
    management,
    request,
    pick,
    confirm,
    warn,
    confirmation,
    useSignedInAccountForDraft,
    rebind: () => {
      windowRevision++;
    },
  };
}

describe(GlyphAccountManagement, () => {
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
