import { OPENAI_PROVIDER_IDENTITY } from '#src/providers/openai/OpenAIProviderIdentity.js';

/** Providers included in the desktop product, available before any workspace attaches. */
export const GLYPH_SETTINGS_PROVIDERS: readonly { readonly id: string; readonly name: string }[] = [
  OPENAI_PROVIDER_IDENTITY,
];
