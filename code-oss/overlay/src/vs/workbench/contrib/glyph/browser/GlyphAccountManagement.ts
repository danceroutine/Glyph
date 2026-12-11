import type { GlyphAccountSummary } from '#glyph/protocol/events/GlyphAccountSummary.js';
import { GlyphDesktopCommandError, GlyphDesktopErrorCode } from '#glyph/protocol/GlyphDesktopError.js';
import { GlyphWorkbenchCommandType, type GlyphWorkbenchCommand } from '#glyph/protocol/GlyphWorkbenchCommand.js';
import {
  GlyphAccountStatus,
  getGlyphAccountStatusForGlyphAccountSummary,
} from '#glyph/workbench/GlyphAccountStatus.js';
import type { GlyphWorkbenchState } from '#glyph/workbench/GlyphWorkbenchState.js';
import { Emitter } from '#vs/base/common/event.js';
import { Disposable } from '#vs/base/common/lifecycle.js';
import { IDialogService } from '#vs/platform/dialogs/common/dialogs.js';
import { INotificationService } from '#vs/platform/notification/common/notification.js';
import { IQuickInputService } from '#vs/platform/quickinput/common/quickInput.js';
import { localize } from '#vs/nls.js';
import type { WorkbenchAccountManagementItem } from './WorkbenchAccountManagement.js';

type AccountIdentity = Pick<GlyphAccountSummary, 'provider' | 'id'>;
type AccountCommand = Extract<
  GlyphWorkbenchCommand,
  {
    type:
      | GlyphWorkbenchCommandType.REQUEST_SNAPSHOT
      | GlyphWorkbenchCommandType.SIGN_IN_ACCOUNT
      | GlyphWorkbenchCommandType.CANCEL_ACCOUNT_SIGN_IN
      | GlyphWorkbenchCommandType.SIGN_OUT_ACCOUNT;
  }
>;

interface GlyphAccountManagementHost {
  accounts(): readonly GlyphAccountSummary[];
  isReadOnly(): boolean;
  /** Capture this window's binding before opening a picker or confirmation dialog. */
  bindToWindow(): () => void;
  request(command: AccountCommand): Promise<void>;
  reveal(): Promise<void>;
  useSignedInAccountForDraft(): Promise<void>;
}

/** Owns account management and the sign-in interaction for one workbench window. */
export class GlyphAccountManagement extends Disposable {
  private static readonly ACCOUNT_STATUS_TO_LABEL: Readonly<Record<GlyphAccountStatus, string>> = {
    [GlyphAccountStatus.CONNECTED]: localize('glyph.accounts.connected', 'Glyph · Connected'),
    [GlyphAccountStatus.ACCESS_REQUIRED]: localize('glyph.accounts.accessRequired', 'Glyph · Model access required'),
    [GlyphAccountStatus.SIGNED_OUT]: localize('glyph.accounts.signedOut', 'Glyph · Signed out'),
  };

  private readonly changes = this._register(new Emitter<void>());
  readonly onDidChange = this.changes.event;
  private attempt: { pending: boolean; cancelled: boolean; assertCurrent: () => void } | undefined;
  private signInError: string | undefined;

  constructor(
    private readonly host: GlyphAccountManagementHost,
    @IQuickInputService private readonly quickInput: IQuickInputService,
    @IDialogService private readonly dialogs: IDialogService,
    @INotificationService private readonly notifications: INotificationService,
  ) {
    super();
  }

  get state(): Pick<GlyphWorkbenchState, 'accountSignInPending' | 'accountSignInError'> {
    return {
      ...(this.attempt?.pending && { accountSignInPending: true }),
      ...(this.signInError !== undefined && { accountSignInError: this.signInError }),
    };
  }

  async listItems(): Promise<readonly WorkbenchAccountManagementItem[]> {
    let accounts: readonly GlyphAccountSummary[];
    let assertCurrent: () => void;
    try {
      assertCurrent = this.host.bindToWindow();
      accounts = await this.refreshAccounts(assertCurrent);
    } catch (error) {
      this.notifications.warn(
        error instanceof Error
          ? error.message
          : localize('glyph.accounts.unavailable', 'Glyph accounts are unavailable.'),
      );
      return [];
    }

    const items = accounts.map((account): WorkbenchAccountManagementItem => ({
      label: account.label,
      description: GlyphAccountManagement.ACCOUNT_STATUS_TO_LABEL[getGlyphAccountStatusForGlyphAccountSummary(account)],
      manage: () => this.manageAccount(assertCurrent, { provider: account.provider, id: account.id }),
    }));
    if (!this.host.isReadOnly()) {
      items.push({
        label: localize('glyph.accounts.add', 'Add Glyph Account…'),
        manage: () => this.signIn(assertCurrent),
      });
    }
    return items;
  }

  async addAccount(): Promise<void> {
    await this.signIn(this.host.bindToWindow());
  }

  async cancelSignIn(): Promise<void> {
    const attempt = this.attempt;
    if (!attempt?.pending || attempt.cancelled) return;
    attempt.assertCurrent();
    attempt.cancelled = true;
    try {
      await this.host.request({ type: GlyphWorkbenchCommandType.CANCEL_ACCOUNT_SIGN_IN });
    } catch (error) {
      attempt.cancelled = false;
      throw error;
    }
  }

  private async manageAccount(assertCurrent: () => void, identity: AccountIdentity): Promise<void> {
    assertCurrent();
    if (!this.canManage()) return;
    const account = this.host
      .accounts()
      .find(candidate => candidate.provider === identity.provider && candidate.id === identity.id);
    if (!account) throw new Error(localize('glyph.accounts.missing', 'This Glyph account is no longer available.'));
    const status = getGlyphAccountStatusForGlyphAccountSummary(account);
    const actions = [];
    if (status !== GlyphAccountStatus.CONNECTED)
      actions.push({
        label: localize('glyph.accounts.reconnect', 'Reconnect'),
        run: () => this.signIn(assertCurrent, identity),
      });
    if (status !== GlyphAccountStatus.SIGNED_OUT)
      actions.push({
        label: localize('glyph.accounts.signOut', 'Sign Out'),
        run: () => this.confirmSignOut(assertCurrent, account),
      });
    const chosen = await this.quickInput.pick(actions, {
      title: localize('glyph.accounts.manage', 'Manage {0}', account.label),
    });
    await chosen?.run();
  }

  private async signIn(assertCurrent: () => void, identity?: AccountIdentity): Promise<void> {
    if (this.attempt) return;
    const attempt = { pending: false, cancelled: false, assertCurrent };
    this.attempt = attempt;
    try {
      assertCurrent();
      await this.host.reveal();
      await this.refreshAccounts(assertCurrent);
      if (!this.canManage()) return;
      const selection = identity ? { account: identity } : await this.pickSignInAccount();
      if (!selection || !this.canManage()) return;
      assertCurrent();
      attempt.pending = true;
      this.signInError = undefined;
      this.changes.fire();
      await this.host.request({
        type: GlyphWorkbenchCommandType.SIGN_IN_ACCOUNT,
        ...(selection.account && { account: selection.account }),
      });
      if (attempt.cancelled) return;
      await this.refreshAccounts(assertCurrent);
      if (!attempt.cancelled) await this.host.useSignedInAccountForDraft();
    } catch (error) {
      if (!attempt.cancelled)
        this.signInError =
          error instanceof Error ? error.message : localize('glyph.accounts.signInFailed', 'Sign-in failed.');
    } finally {
      this.attempt = undefined;
      this.changes.fire();
    }
  }

  private pickSignInAccount() {
    const reconnect = this.host
      .accounts()
      .filter(account => getGlyphAccountStatusForGlyphAccountSummary(account) !== GlyphAccountStatus.CONNECTED);
    return this.quickInput.pick(
      [
        ...reconnect.map(({ provider, id, label }) => ({
          label: localize('glyph.accounts.reconnectNamed', 'Reconnect {0}', label),
          account: { provider, id },
        })),
        { label: localize('glyph.accounts.connect', 'Connect a new account'), account: undefined },
      ],
      { placeHolder: localize('glyph.accounts.choose', 'Choose an account to connect to Glyph') },
    );
  }

  private async confirmSignOut(assertCurrent: () => void, { provider, id, label }: GlyphAccountSummary): Promise<void> {
    assertCurrent();
    const result = await this.dialogs.confirm({
      message: localize('glyph.accounts.confirmSignOut', 'Sign out of {0} in Glyph?', label),
      detail: localize('glyph.accounts.keepChats', 'Your existing chats will be kept.'),
      primaryButton: localize('glyph.accounts.confirmButton', 'Sign Out'),
    });
    if (!result.confirmed || !this.canManage()) return;
    let retry: true | undefined;
    for (;;) {
      assertCurrent();
      try {
        await this.host.request({
          type: GlyphWorkbenchCommandType.SIGN_OUT_ACCOUNT,
          account: { provider, id },
          ...(retry ? { retry } : {}),
        });
        break;
      } catch (error) {
        await this.refreshAccounts(assertCurrent).catch(() => {});
        assertCurrent();
        if (
          !(error instanceof GlyphDesktopCommandError) ||
          error.code !== GlyphDesktopErrorCode.ACCOUNT_REVOCATION_UNCONFIRMED
        ) {
          this.notifications.warn(
            error instanceof Error ? error.message : localize('glyph.accounts.signOutFailed', 'Sign-out failed.'),
          );
          return;
        }
        const decision = await this.dialogs.confirm({
          type: 'warning',
          message: error.message,
          primaryButton: localize('glyph.accounts.retryRevocation', 'Retry Revocation'),
        });
        if (!decision.confirmed || !this.canManage()) return;
        retry = true;
      }
    }
    await this.refreshAccounts(assertCurrent);
  }

  private async refreshAccounts(assertCurrent: () => void): Promise<readonly GlyphAccountSummary[]> {
    assertCurrent();
    await this.host.request({ type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT, afterSequence: 0 });
    assertCurrent();
    return this.host.accounts();
  }

  private canManage(): boolean {
    if (!this.host.isReadOnly()) return true;
    this.notifications.info(
      localize('glyph.accounts.readOnly', 'Manage this Glyph account from the window that owns the workspace.'),
    );
    return false;
  }
}
