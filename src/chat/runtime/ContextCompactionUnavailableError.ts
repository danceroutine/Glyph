import { ProviderError } from '#src/errors/ProviderError.js';

/** The active provider credentials cannot access an optional context maintenance endpoint. */
export class ContextCompactionUnavailableError extends ProviderError {}
