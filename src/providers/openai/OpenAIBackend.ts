import { OPENAI_PROVIDER_IDENTITY } from './OpenAIProviderIdentity.ts';
import type { ChatAccount } from '#src/chat/ChatAccount.js';
import type { ChatAuthorizationHandler } from '#src/chat/ChatAuthorizationRequest.js';
import type { ChatBackend } from '#src/chat/ChatBackend.js';
import type { ChatProvider } from '#src/chat/ChatProvider.js';
import type { ChatProviderFactory } from '#src/chat/ChatProviderFactory.js';
import type { ChatProviderState } from '#src/chat/ChatProviderState.js';
import type { Model } from '#src/chat/Model.js';
import type { ModelCatalog } from '#src/chat/ModelCatalog.js';
import { AuthenticationError } from '#src/errors/AuthenticationError.js';
import type { OpenAIConfiguration } from './OpenAIConfiguration.ts';
import {
  OpenAIModelCatalogUnavailableError,
  type OpenAIContextBudget,
  type OpenAIModel,
} from './OpenAIModelCatalog.ts';
import type { OpenAIProviderAccess } from './OpenAIProviderFactory.ts';
import type { OpenAIAccount } from './auth/OpenAIAccount.ts';
import type { OpenAIAccountStore } from './auth/OpenAIAccountStore.ts';
import type { OpenAISessionService } from './auth/OpenAISessionService.ts';

const providerId = OPENAI_PROVIDER_IDENTITY.id;
const catalogMaxAgeMs = 5 * 60_000;

/** OpenAI-specific composition kept behind the provider-neutral application boundary. */
export class OpenAIBackend implements ChatBackend {
  readonly presentation = {
    ...OPENAI_PROVIDER_IDENTITY,
    welcome: 'Glyph | Continue with ChatGPT',
    usageDescription:
      'Uses your plan allowance and any credits you authorize in ChatGPT settings.\nUsage controls: https://chatgpt.com/settings/usage',
    accountsHeading: 'ChatGPT accounts',
    addAccountLabel: 'Add another account/workspace',
    activeAccessLabel: 'ChatGPT plan',
  } as const;

  private acquired = false;
  private readonly discoveryLifetime = new AbortController();
  private discoveryRevision = 0;
  private readonly catalogs = new WeakMap<
    OpenAIAccount,
    { readonly revision: number; readonly fetchedAt: number; readonly models: readonly OpenAIModel[] }
  >();

  constructor(
    private readonly store: OpenAIAccountStore,
    private readonly session: OpenAISessionService,
    private readonly models: ModelCatalog<string, OpenAIModel>,
    private readonly providers: ChatProviderFactory<OpenAIProviderAccess>,
    private readonly configuration: OpenAIConfiguration,
  ) {}

  get accounts(): readonly ChatAccount[] {
    return this.store.state.accounts.map(account => this.toAccount(account));
  }

  async initialize(): Promise<void> {
    if (this.acquired) return;
    await this.store.acquire();
    this.acquired = true;
    try {
      await this.store.load();
    } catch (error) {
      this.acquired = false;
      try {
        await this.store.release();
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Account initialization failed and cleanup was incomplete.', {
          cause: cleanupError,
        });
      }
      throw error;
    }
  }

  async dispose(): Promise<void> {
    // Discovery belongs to this backend, not the shared account store. Closing
    // one workspace cancels its catalog requests without cancelling peer refreshes.
    this.discoveryLifetime.abort(new Error('Model discovery stopped with its backend.'));
    if (!this.acquired) return;
    this.acquired = false;
    await this.session.dispose();
    await this.store.release();
  }

  async signIn(
    existing?: ChatAccount,
    options: { readonly requestInferenceAccess?: boolean; readonly signal?: AbortSignal } = {},
    authorize?: ChatAuthorizationHandler,
  ): Promise<ChatAccount> {
    const account = await this.session.signIn(
      existing ? this.resolve(existing) : undefined,
      options.requestInferenceAccess ?? false,
      authorize
        ? request =>
            authorize({
              url: request.url,
              title: 'Continue with ChatGPT',
              message: 'Authorize Glyph to use your ChatGPT plan.',
            })
        : undefined,
      ...(options.signal ? [options.signal] : []),
    );
    return this.toAccount(account);
  }

  async acknowledgeNotice(account: ChatAccount): Promise<void> {
    const value = this.resolve(account);
    if (value.planNoticeSeen === true) return;
    value.planNoticeSeen = true;
    await this.store.save();
  }

  async listModels(account: ChatAccount, cancellation?: AbortSignal): Promise<Model[]> {
    const models = await this.discoverModels(this.resolve(account), cancellation);
    return models.map(({ slug, name }) => ({ slug, name }));
  }

  createProvider(account: ChatAccount, model: Model, state?: ChatProviderState): ChatProvider {
    this.resolve(account);
    const access: OpenAIProviderAccess = {
      // Reauthentication replaces the stored account. Resolve it again on each use.
      token: () => this.session.accessToken(this.resolve(account)),
      contextBudget: signal => this.resolveContextBudget(account, model.slug, signal),
    };
    return state ? this.providers.create(model.slug, access, state) : this.providers.create(model.slug, access);
  }

  logout(account: ChatAccount): Promise<boolean> {
    const current = this.resolve(account);
    this.catalogs.delete(current);
    return this.session.logout(current);
  }

  retryRevocation(account: ChatAccount): Promise<boolean> {
    return this.session.retryRevocation(this.resolve(account));
  }

  hasPendingRevocation(account: ChatAccount): boolean {
    return this.session.hasPendingRevocation(this.resolve(account));
  }

  redact(message: string): string {
    return this.session.redact(message);
  }

  /** Reuse the account's last catalog during a transient outage. Explicit model discovery still reports failures. */
  private async resolveContextBudget(
    account: ChatAccount,
    slug: string,
    signal: AbortSignal,
  ): Promise<OpenAIContextBudget | undefined> {
    signal.throwIfAborted();
    this.discoveryLifetime.signal.throwIfAborted();
    this.store.lifetimeSignal?.throwIfAborted();
    const current = this.resolve(account);
    this.assertAccountForDiscovery(current);
    const cached = this.catalogs.get(current);
    try {
      const models =
        cached && Date.now() - cached.fetchedAt < catalogMaxAgeMs
          ? cached.models
          : await this.discoverModels(current, signal);
      signal.throwIfAborted();
      this.assertAccountForDiscovery(current);
      return models.find(candidate => candidate.slug === slug)?.contextBudget;
    } catch (error) {
      signal.throwIfAborted();
      this.discoveryLifetime.signal.throwIfAborted();
      this.store.lifetimeSignal?.throwIfAborted();
      if (!(error instanceof OpenAIModelCatalogUnavailableError)) throw error;
      this.assertAccountForDiscovery(current);
      return this.catalogs.get(current)?.models.find(candidate => candidate.slug === slug)?.contextBudget;
    }
  }

  private async discoverModels(value: OpenAIAccount, cancellation?: AbortSignal): Promise<readonly OpenAIModel[]> {
    const lifetimes = [this.discoveryLifetime.signal];
    if (cancellation) lifetimes.push(cancellation);
    if (this.store.lifetimeSignal) lifetimes.push(this.store.lifetimeSignal);
    const signal = AbortSignal.any(lifetimes);
    signal.throwIfAborted();
    this.assertAccountForDiscovery(value);
    const revision = ++this.discoveryRevision;
    const token = await this.awaitDiscoveryCredentials(value, signal);
    signal.throwIfAborted();
    this.assertAccountForDiscovery(value);
    const models = await this.models.list(token, signal);
    signal.throwIfAborted();
    this.assertAccountForDiscovery(value);
    const cached = this.catalogs.get(value);
    if (cached && cached.revision > revision) return cached.models;
    this.catalogs.set(value, { revision, fetchedAt: Date.now(), models });
    return models;
  }

  /** Abandon this caller's wait while a shared account refresh can still serve its peers. */
  private awaitDiscoveryCredentials(account: OpenAIAccount, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const abort = () => {
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      void Promise.resolve()
        .then(() => {
          signal.throwIfAborted();
          return this.session.accessToken(account);
        })
        .then(resolve, reject)
        .finally(() => {
          signal.removeEventListener('abort', abort);
        });
    });
  }

  private toAccount(account: OpenAIAccount): ChatAccount {
    return {
      provider: providerId,
      id: accountId(account),
      label: account.email,
      detail: account.clientId,
      connected: account.tokens !== undefined,
      inferenceAccess: this.hasInferenceAccess(account),
      accessPrompt: 'Enable ChatGPT plan usage for this account?',
      ...(account.planNoticeSeen === true
        ? {}
        : {
            notice: {
              message:
                "You're using your ChatGPT plan. Manage this app's plan allowance and credit access at https://chatgpt.com/settings/usage",
              acknowledgementPrompt: 'Got it [Enter]: ',
              url: 'https://chatgpt.com/settings/usage',
            },
          }),
    };
  }

  private resolve(account: ChatAccount): OpenAIAccount {
    if (account.provider !== providerId) throw new AuthenticationError('This account belongs to another provider.');
    const value = this.store.state.accounts.find(candidate => accountId(candidate) === account.id);
    if (!value) throw new AuthenticationError('This account is no longer registered.');
    return value;
  }

  private hasInferenceAccess(account: OpenAIAccount): boolean {
    return account.tokens?.scopes.includes(this.configuration.planScope) ?? false;
  }

  private assertAccountForDiscovery(account: OpenAIAccount): void {
    if (!this.store.state.accounts.includes(account))
      throw new AuthenticationError(
        'The account session changed during model discovery. Retry with the current account.',
      );
    if (!this.hasInferenceAccess(account)) {
      throw new AuthenticationError('Sign-in completed, but ChatGPT plan usage was not granted.');
    }
  }
}

function accountId(account: OpenAIAccount): string {
  return JSON.stringify([account.clientId, account.subject]);
}
