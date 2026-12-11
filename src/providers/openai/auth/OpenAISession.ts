import { AuthenticationError } from '#src/errors/AuthenticationError.js';
import type { OpenAIConfiguration } from '#src/providers/openai/OpenAIConfiguration.js';
import type { AuthorizationHandler } from './AuthorizationHandler.ts';
import type { OpenAIAccount } from './OpenAIAccount.ts';
import type { OpenAIAccountStore } from './OpenAIAccountStore.ts';
import type { OpenAIAuthenticationClient } from './OpenAIAuthenticationClient.ts';
import { OpenAIOAuthError } from './OpenAIOAuthError.ts';
import type { OpenAISessionService } from './OpenAISessionService.ts';
import type { OpenAITokens } from './OpenAITokens.ts';

export class OpenAISession implements OpenAISessionService {
  private readonly secrets = new Set<string>();
  // Borrowed stores share account objects across workspaces. Refresh-token
  // rotation must be serialized for that account, never for unrelated accounts.
  private static readonly pending = new WeakMap<OpenAIAccount, Promise<string>>();
  /** One browser sign-in at a time for a shared account store. */
  private static readonly signingIn = new WeakMap<OpenAIAccountStore, Set<OpenAIAccount>>();
  private static readonly unpersisted = new WeakSet<OpenAIAccount>();
  /** Shared credential snapshots awaiting issuer revocation after local sign-out. */
  private static readonly revocations = new WeakMap<OpenAIAccountStore, Set<OpenAIAccount>>();
  /** Rejected sign-in grants can retry after the next verified sign-in in this store. */
  private static readonly orphanedGrants = new WeakSet<OpenAIAccount>();
  private disposed = false;
  private readonly saves = new Set<Promise<void>>();

  constructor(
    private readonly store: OpenAIAccountStore,
    private readonly authentication: OpenAIAuthenticationClient,
    private readonly configuration: OpenAIConfiguration,
    private readonly signal?: AbortSignal,
  ) {}

  /** Stop this caller and drain its writes; shared refreshes follow the account owner's lifetime. */
  async dispose(): Promise<void> {
    this.disposed = true;
    await Promise.allSettled(this.saves);
  }

  redact(message: string): string {
    for (const account of this.store.state.accounts) {
      if (account.tokens) this.remember(account.tokens);
    }
    for (const value of this.secrets) message = message.split(value).join('[REDACTED]');
    return message.replaceAll(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gu, '[REDACTED JWT]');
  }

  async signIn(
    existing?: OpenAIAccount,
    consent = false,
    authorize?: AuthorizationHandler,
    cancellation?: AbortSignal,
  ): Promise<OpenAIAccount> {
    this.assertOpen();
    if (!authorize) throw new AuthenticationError('An authorization handler is required to sign in.');
    const signals = [this.signal, this.store.lifetimeSignal, cancellation].filter(
      (signal): signal is AbortSignal => signal !== undefined,
    );
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    signal?.throwIfAborted();
    if (OpenAISession.signingIn.has(this.store)) throw new AuthenticationError('A sign-in is already in progress.');
    const signedOut = new Set<OpenAIAccount>();
    OpenAISession.signingIn.set(this.store, signedOut);
    try {
      return await this.completeSignIn(existing, consent, authorize, signal, signedOut);
    } finally {
      OpenAISession.signingIn.delete(this.store);
    }
  }

  async accessToken(account: OpenAIAccount): Promise<string> {
    this.assertOpen();
    const lifetime = this.store.lifetimeSignal;
    if (!account.tokens) throw new AuthenticationError('This account is signed out. Use /login or restart to sign in.');
    if (!account.tokens.scopes.includes(this.configuration.planScope)) {
      throw new AuthenticationError('ChatGPT plan usage was not granted. Use /login to enable it explicitly.');
    }
    this.remember(account.tokens);
    let pending = OpenAISession.pending.get(account);
    if (!pending) {
      if (OpenAISession.unpersisted.has(account)) {
        pending = this.persist(account, { shared: true }).then(() => {
          this.assertRefreshOpen(lifetime);
          if (!account.tokens) throw new AuthenticationError('This account is signed out.');
          return account.tokens.expiresAt > Date.now() + 30_000 ? account.tokens.accessToken : this.refresh(account);
        });
      } else if (account.tokens.expiresAt > Date.now() + 30_000) {
        return account.tokens.accessToken;
      } else {
        pending = this.refresh(account);
      }
      OpenAISession.pending.set(account, pending);
    }
    try {
      const token = await pending;
      this.assertOpen();
      this.assertRefreshOpen(lifetime);
      if (account.tokens?.accessToken !== token || !this.store.state.accounts.includes(account)) {
        throw new AuthenticationError('The account session changed during authentication.');
      }
      return token;
    } finally {
      if (OpenAISession.pending.get(account) === pending) OpenAISession.pending.delete(account);
    }
  }

  async logout(account: OpenAIAccount): Promise<boolean> {
    this.assertOpen();
    OpenAISession.signingIn.get(this.store)?.add(account);
    if (account.tokens) this.queueRevocation({ ...account, tokens: account.tokens });
    delete account.tokens;
    OpenAISession.unpersisted.delete(account);
    const snapshots = this.pendingRevocations(account);
    await this.save();
    this.assertOpen();
    return snapshots.length > 0 && (await this.revokeSnapshots(snapshots));
  }

  async retryRevocation(account: OpenAIAccount): Promise<boolean> {
    this.assertOpen();
    const snapshots = this.pendingRevocations(account);
    if (snapshots.length === 0) return true;
    // The first sign-out may have failed to persist. Save current account state
    // so this retry never writes its captured credentials over a new sign-in.
    await this.save();
    this.assertOpen();
    return this.revokeSnapshots(snapshots);
  }

  hasPendingRevocation(account: OpenAIAccount): boolean {
    return this.pendingRevocations(account).length > 0;
  }

  private async revokeSnapshots(snapshots: readonly OpenAIAccount[]): Promise<boolean> {
    const results = await Promise.all(snapshots.map(snapshot => this.revoke(snapshot, this.signal)));
    return results.every(Boolean);
  }

  private pendingRevocations(account: OpenAIAccount): OpenAIAccount[] {
    return [...(OpenAISession.revocations.get(this.store) ?? [])].filter(
      snapshot => snapshot.clientId === account.clientId && snapshot.subject === account.subject,
    );
  }

  private async completeSignIn(
    existing: OpenAIAccount | undefined,
    consent: boolean,
    authorize: AuthorizationHandler,
    signal: AbortSignal | undefined,
    signedOut: ReadonlySet<OpenAIAccount>,
  ): Promise<OpenAIAccount> {
    const lifetime = this.store.lifetimeSignal;
    const result = await this.authentication.signIn(this.store.state.hostId, existing, consent, signal, authorize);
    const account = {
      ...result,
      planNoticeSeen: existing?.planNoticeSeen ?? false,
    };
    const index = this.store.state.accounts.findIndex(
      candidate => candidate.clientId === account.clientId && candidate.subject === account.subject,
    );
    const wasSignedOut = index >= 0 && signedOut.has(this.store.state.accounts[index]!);
    try {
      if (wasSignedOut)
        throw new AuthenticationError(
          'This account was signed out while sign-in was in progress. Start a new sign-in.',
        );
      signal?.throwIfAborted();
      this.assertOpen();
    } catch (error) {
      OpenAISession.orphanedGrants.add(account);
      this.queueRevocation(account);
      await this.revoke(account, lifetime).catch(() => {});
      throw error;
    }
    this.remember(result.tokens);
    if (index < 0) this.store.state.accounts.push(account);
    else this.store.state.accounts[index] = account;
    OpenAISession.unpersisted.add(account);
    await this.persist(account);
    // A new sign-in can recover earlier rejected grants even if the original
    // window closed. Cleanup uses the captured credentials and store lifetime.
    for (const snapshot of OpenAISession.revocations.get(this.store) ?? []) {
      if (OpenAISession.orphanedGrants.has(snapshot)) void this.revoke(snapshot, lifetime).catch(() => {});
    }
    return account;
  }

  private queueRevocation(snapshot: OpenAIAccount & { readonly tokens: OpenAITokens }): void {
    this.remember(snapshot.tokens);
    const pending = OpenAISession.revocations.get(this.store) ?? new Set<OpenAIAccount>();
    pending.add(snapshot);
    OpenAISession.revocations.set(this.store, pending);
  }

  private async revoke(snapshot: OpenAIAccount, signal?: AbortSignal): Promise<boolean> {
    const revoked = await this.authentication.revoke(snapshot, signal);
    if (revoked) OpenAISession.revocations.get(this.store)?.delete(snapshot);
    return revoked;
  }

  private remember(tokens: OpenAITokens): void {
    for (const secret of [tokens.accessToken, tokens.refreshToken, tokens.idToken]) this.secrets.add(secret);
  }

  private async persist(account: OpenAIAccount, options: { shared?: boolean } = {}): Promise<void> {
    const tokens = account.tokens;
    await this.save(options);
    if (account.tokens === tokens) OpenAISession.unpersisted.delete(account);
  }

  private async refresh(account: OpenAIAccount): Promise<string> {
    const original = account.tokens;
    // Capture the owner's generation. Reopening the account service must not
    // revive work issued under its previous lock/lifetime.
    const lifetime = this.store.lifetimeSignal;
    const assertCurrent = (): void => {
      this.assertRefreshOpen(lifetime);
      if (account.tokens !== original || !this.store.state.accounts.includes(account)) {
        throw new AuthenticationError('The account session changed during authentication.');
      }
    };
    try {
      const tokens = await this.authentication.refresh(account, lifetime ?? this.signal);
      assertCurrent();
      this.remember(tokens);
      account.tokens = tokens;
      OpenAISession.unpersisted.add(account);
      await this.persist(account, { shared: true });
      if (!tokens.scopes.includes(this.configuration.planScope)) {
        throw new AuthenticationError('ChatGPT plan usage is disabled. Use /login to enable it.');
      }
      return tokens.accessToken;
    } catch (error) {
      if (error instanceof OpenAIOAuthError && terminalRefreshErrors.has(error.code)) {
        assertCurrent();
        delete account.tokens;
        await this.save({ shared: true });
        throw new AuthenticationError('The renewable session expired or was revoked. Use /login to sign in again.', {
          cause: error,
        });
      }
      throw error;
    }
  }

  private assertOpen(): void {
    if (this.disposed || this.signal?.aborted === true || this.store.lifetimeSignal?.aborted === true)
      throw new AuthenticationError('The authentication session has stopped.');
  }

  private assertRefreshOpen(lifetime = this.store.lifetimeSignal): void {
    if (!lifetime) {
      this.assertOpen();
      return;
    }
    if (lifetime.aborted) throw new AuthenticationError('The shared account store has stopped.');
  }

  private async save({ shared = false }: { shared?: boolean } = {}): Promise<void> {
    if (shared) this.assertRefreshOpen();
    else this.assertOpen();
    const pending = this.store.save();
    this.saves.add(pending);
    try {
      await pending;
    } finally {
      this.saves.delete(pending);
    }
  }
}

const terminalRefreshErrors = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);
