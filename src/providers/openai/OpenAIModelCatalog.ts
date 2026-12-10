import { ProviderError } from '#src/errors/ProviderError.js';
import { HttpError } from '#src/errors/HttpError.js';
import type { HttpClient } from '#src/http/HttpClient.js';
import type { HttpResponse } from '#src/http/HttpResponse.js';
import { HttpResponseBody } from '#src/http/HttpResponseBody.js';
import { toRecord } from '#src/shared/mappers/toRecord.js';
import type { Model } from '#src/chat/Model.js';
import type { ModelCatalog } from '#src/chat/ModelCatalog.js';
import type { OpenAIConfiguration } from './OpenAIConfiguration.ts';

export interface OpenAIContextBudget {
  readonly inputLimit: number;
  readonly compactAt?: number;
}

/** Account-scoped model metadata used internally by the OpenAI provider. */
export interface OpenAIModel extends Model {
  readonly contextBudget?: OpenAIContextBudget;
}

/** Transient failure of the catalog, independent of the account's inference access. */
export class OpenAIModelCatalogUnavailableError extends ProviderError {}

export class OpenAIModelCatalog implements ModelCatalog<string, OpenAIModel> {
  constructor(
    private readonly configuration: OpenAIConfiguration,
    private readonly http: HttpClient,
  ) {}

  async list(accessToken: string, signal?: AbortSignal): Promise<OpenAIModel[]> {
    signal?.throwIfAborted();
    let response: HttpResponse<unknown>;
    try {
      response = await this.http.get(`${this.configuration.resource}/models`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        responseBody: HttpResponseBody.TEXT,
        redirect: 'error',
        timeoutMs: this.configuration.requestTimeoutMs,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof HttpError)) throw error;
      throw new OpenAIModelCatalogUnavailableError('The model catalog is temporarily unavailable.', { cause: error });
    }
    signal?.throwIfAborted();
    if (!response.ok) {
      const transient = response.status === 408 || response.status === 429 || response.status >= 500;
      const message = `Model discovery returned HTTP ${response.status}. Check ChatGPT plan permissions or try again later. No API-key fallback is available.`;
      throw transient ? new OpenAIModelCatalogUnavailableError(message) : new ProviderError(message);
    }
    const body = parseCatalog(response.body);
    if (!Array.isArray(body.models)) {
      throw new ProviderError('Unexpected subscription model catalog. Expected models[].');
    }
    const models = body.models
      .map(toRecord)
      .filter(
        model =>
          model.visibility === 'list' && typeof model.slug === 'string' && typeof model.display_name === 'string',
      )
      .map(model => {
        const contextBudget = readContextBudget(model);
        return { slug: String(model.slug), name: String(model.display_name), ...(contextBudget && { contextBudget }) };
      });
    if (models.length === 0) throw new ProviderError('No selectable models are available to this ChatGPT account.');
    return models;
  }
}

function parseCatalog(text: unknown): Record<string, unknown> {
  if (typeof text !== 'string') throw new ProviderError('Model discovery returned an invalid response body.');
  try {
    return toRecord(JSON.parse(text) as unknown);
  } catch (error) {
    throw new ProviderError('Model discovery returned invalid JSON.', { cause: error });
  }
}

function readContextBudget(model: Record<string, unknown>): OpenAIContextBudget | undefined {
  const maximum = positiveInteger(model.max_context_window);
  const configured = positiveInteger(model.context_window) ?? maximum;
  if (configured === undefined) return undefined;
  const window = Math.min(configured, maximum ?? configured);
  // The OpenAI catalog's effective window percentage defaults to 95% for input headroom.
  const suppliedPercent = positiveInteger(model.effective_context_window_percent);
  const percent = suppliedPercent !== undefined && suppliedPercent <= 100 ? suppliedPercent : 95;
  const inputLimit = Number((BigInt(window) * BigInt(percent)) / 100n);
  if (inputLimit === 0) return undefined;
  const compactAt = positiveInteger(model.auto_compact_token_limit);
  return { inputLimit, ...(compactAt === undefined ? {} : { compactAt }) };
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}
