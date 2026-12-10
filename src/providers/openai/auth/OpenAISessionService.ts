import type { AuthorizationHandler } from './AuthorizationHandler.ts';
import type { OpenAIAccount } from './OpenAIAccount.ts';

/** Authentication-session port consumed by the provider-neutral application service. */
export interface OpenAISessionService {
  dispose(): Promise<void>;
  signIn(
    existing?: OpenAIAccount,
    consent?: boolean,
    authorize?: AuthorizationHandler,
    signal?: AbortSignal,
  ): Promise<OpenAIAccount>;
  accessToken(account: OpenAIAccount): Promise<string>;
  logout(account: OpenAIAccount): Promise<boolean>;
  retryRevocation(account: OpenAIAccount): Promise<boolean>;
  hasPendingRevocation(account: OpenAIAccount): boolean;
  redact(message: string): string;
}
