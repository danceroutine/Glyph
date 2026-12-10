import type { GlyphWorkbenchState } from '#src/desktop/workbench/GlyphWorkbenchState.js';
import type { GlyphWorkbenchViewActions } from '#src/desktop/workbench/GlyphWorkbenchView.js';
import {
  GlyphAccountStatus,
  getGlyphAccountStatusForGlyphAccountSummary,
} from '#src/desktop/workbench/GlyphAccountStatus.js';

export interface GlyphAccountPickerStateOptions {
  readonly state: GlyphWorkbenchState;
  readonly actions: GlyphWorkbenchViewActions;
}

export type GlyphAccountPickerState = ReturnType<typeof useGlyphAccountPickerState>;

export function useGlyphAccountPickerState({ state, actions }: GlyphAccountPickerStateOptions) {
  const chat = state.chats.find(value => value.id === state.selectedChatId);
  const identity = chat ? { provider: chat.accountProvider, id: chat.accountId } : state.selectedAccount;
  const account = state.accounts.find(value => value.provider === identity?.provider && value.id === identity.id);
  const connected =
    account !== undefined && getGlyphAccountStatusForGlyphAccountSummary(account) === GlyphAccountStatus.CONNECTED;
  const selectedKey = identity ? JSON.stringify([identity.provider, identity.id]) : '';
  return {
    selectedKey,
    avatar: account?.label.slice(0, 2).toUpperCase() ?? 'G',
    disabled: !!chat || state.navigationPending === true || state.readOnly || state.accountSignInPending === true,
    accountSignInPending: state.accountSignInPending === true,
    accountSignInError: state.accountSignInError,
    signInAccount:
      !state.readOnly && actions.signInAccount
        ? () => {
            void actions.signInAccount?.().catch(() => {});
          }
        : undefined,
    cancelAccountSignIn: actions.cancelAccountSignIn
      ? () => {
          void actions.cancelAccountSignIn?.().catch(() => {});
        }
      : undefined,
    unavailableLabel: account ? undefined : chat ? 'Account unavailable' : 'No connected account',
    accounts: state.accounts.map(value => {
      const unavailable = getGlyphAccountStatusForGlyphAccountSummary(value) !== GlyphAccountStatus.CONNECTED;
      return {
        key: JSON.stringify([value.provider, value.id]),
        disabled: unavailable,
        label: value.label + (unavailable ? ' — unavailable' : ''),
      };
    }),
    detail: chat
      ? 'Account for this conversation'
      : state.catalogPending === true
        ? 'Loading models…'
        : state.navigationError !== undefined &&
            state.navigationError !== '' &&
            (state.selectedModel === undefined || state.selectedModel === '')
          ? 'Models unavailable'
          : connected
            ? 'Connected account'
            : 'Choose an account for new chats',
    loadingModels: !chat && connected && state.catalogPending === true,
    canRetry:
      !chat &&
      connected &&
      (state.catalogPending === true ||
        (state.navigationError !== undefined &&
          state.navigationError !== '' &&
          (state.selectedModel === undefined || state.selectedModel === ''))),
    selectAccount: (key: string) => {
      const selected = state.accounts.find(value => JSON.stringify([value.provider, value.id]) === key);
      if (selected && getGlyphAccountStatusForGlyphAccountSummary(selected) === GlyphAccountStatus.CONNECTED)
        void actions.selectAccount(selected.provider, selected.id);
    },
    retryModels: () => {
      if (connected) void actions.selectAccount(account.provider, account.id);
    },
  };
}
