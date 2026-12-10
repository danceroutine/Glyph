import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '#src/http/HttpClient.js';
import type { OpenAIConfiguration } from '#src/providers/openai/OpenAIConfiguration.js';
import { HttpError } from '#src/errors/HttpError.js';
import { FetchHttpClient } from '#src/http/FetchHttpClient.js';
import { NullLogger } from '#src/observability/NullLogger.js';
import { OpenAIModelCatalog, OpenAIModelCatalogUnavailableError } from '#src/providers/openai/OpenAIModelCatalog.js';

const configuration: OpenAIConfiguration = {
  issuer: 'https://auth.example.test',
  resource: 'https://api.example.test/v1',
  scopes: 'openid plan',
  planScope: 'plan',
  requestTimeoutMs: 30_000,
};

function responseJson(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: new Headers(), body: JSON.stringify(body) };
}

describe(OpenAIModelCatalog, () => {
  describe(OpenAIModelCatalog.prototype.list, () => {
    it('does not start an HTTP request after its discovery signal was already cancelled', async () => {
      const get = vi.fn<HttpClient['get']>();
      const catalog = new OpenAIModelCatalog(configuration, { get, post: vi.fn() });
      const cancellation = new AbortController();
      cancellation.abort(new Error('Discovery cancelled.'));
      await expect(catalog.list('oauth-token', cancellation.signal)).rejects.toThrow('Discovery cancelled.');
      expect(get).not.toHaveBeenCalled();
    });

    it('does not publish a catalog response that completes after cancellation', async () => {
      let release!: () => void;
      const get = vi.fn<HttpClient['get']>(
        () =>
          new Promise(resolve => {
            release = () => {
              resolve(responseJson({ models: [{ slug: 'late', display_name: 'Late', visibility: 'list' }] }));
            };
          }),
      );
      const catalog = new OpenAIModelCatalog(configuration, { get, post: vi.fn() });
      const cancellation = new AbortController();
      const pending = catalog.list('oauth-token', cancellation.signal);
      cancellation.abort(new Error('Discovery cancelled.'));
      release();
      await expect(pending).rejects.toThrow('Discovery cancelled.');
      expect(get.mock.calls[0]?.[1]?.signal).toBe(cancellation.signal);
    });

    it('uses an OAuth token and preserves visible model ordering', async () => {
      const get = vi.fn<HttpClient['get']>(async () =>
        responseJson({
          models: [
            { slug: 'a', display_name: 'A', visibility: 'list' },
            { slug: 'hidden', display_name: 'Hidden', visibility: 'hide' },
            { slug: 'b', display_name: 'B', visibility: 'list' },
          ],
        }),
      );
      const http = { get, post: vi.fn<HttpClient['post']>() } satisfies HttpClient;
      const catalog = new OpenAIModelCatalog(configuration, http);

      expect((await catalog.list('oauth-token')).map(model => model.slug)).toEqual(['a', 'b']);
      expect(get).toHaveBeenCalledWith(
        `${configuration.resource}/models`,
        expect.objectContaining({
          headers: { Authorization: 'Bearer oauth-token' },
        }),
      );
    });

    it.each([
      [
        'the default window and input headroom',
        { context_window: 500_000, max_context_window: 872_000, auto_compact_token_limit: null },
        { inputLimit: 475_000 },
      ],
      [
        'an explicit headroom percentage and compaction threshold',
        { context_window: 272_000, effective_context_window_percent: 90, auto_compact_token_limit: 190_000 },
        { inputLimit: 244_800, compactAt: 190_000 },
      ],
      ['the maximum when the default is absent', { max_context_window: 500_000 }, { inputLimit: 475_000 }],
      ['no limits when the supplied context would round down to zero', { context_window: 1 }, undefined],
      [
        'the lower maximum when fields disagree',
        { context_window: 900_000, max_context_window: 500_000, effective_context_window_percent: 101 },
        { inputLimit: 475_000 },
      ],
      [
        'no limits when the fields are invalid',
        { context_window: '500000', max_context_window: -1, auto_compact_token_limit: 0 },
        undefined,
      ],
    ])('maps %s into a model budget', async (_case, fields, expected) => {
      const catalog = new OpenAIModelCatalog(configuration, {
        get: vi.fn(async () =>
          responseJson({ models: [{ slug: 'new-model', display_name: 'New model', visibility: 'list', ...fields }] }),
        ),
        post: vi.fn(),
      });
      await expect(catalog.list('oauth-token')).resolves.toEqual([
        { slug: 'new-model', name: 'New model', ...(expected && { contextBudget: expected }) },
      ]);
    });

    it('reports unsuccessful discovery responses', async () => {
      const catalog = new OpenAIModelCatalog(configuration, {
        get: vi.fn(async () => responseJson({}, 403)),
        post: vi.fn(),
      });

      await expect(catalog.list('oauth-token')).rejects.toThrow(
        'Model discovery returned HTTP 403. Check ChatGPT plan permissions or try again later. No API-key fallback is available.',
      );
    });

    it.each([408, 429])('reports temporary HTTP %i catalog failures as retryable', async status => {
      const catalog = new OpenAIModelCatalog(configuration, {
        get: vi.fn(async () => responseJson({}, status)),
        post: vi.fn(),
      });

      await expect(catalog.list('oauth-token')).rejects.toBeInstanceOf(OpenAIModelCatalogUnavailableError);
    });

    it('allows unexpected transport exceptions to reach the caller unchanged', async () => {
      const failure = new TypeError('Catalog transport is not configured.');
      const catalog = new OpenAIModelCatalog(configuration, {
        get: vi.fn().mockRejectedValue(failure),
        post: vi.fn(),
      });

      await expect(catalog.list('oauth-token')).rejects.toBe(failure);
    });

    it('rejects a response without a text body', async () => {
      const catalog = new OpenAIModelCatalog(configuration, {
        get: vi.fn(async () => ({ ...responseJson({}), body: null })),
        post: vi.fn(),
      });

      await expect(catalog.list('oauth-token')).rejects.toThrow('invalid response body');
    });

    it('distinguishes transient discovery errors, denied access, and invalid JSON', async () => {
      const transport = vi
        .fn<typeof fetch>()
        .mockRejectedValueOnce(new HttpError('Connection failed'))
        .mockResolvedValueOnce(new Response('Unavailable', { status: 503 }))
        .mockResolvedValueOnce(new Response('Denied', { status: 403 }))
        .mockResolvedValueOnce(new Response('Invalid JSON', { status: 200 }));
      const catalog = new OpenAIModelCatalog(configuration, new FetchHttpClient(new NullLogger(), transport));
      await expect(catalog.list('oauth-token')).rejects.toBeInstanceOf(OpenAIModelCatalogUnavailableError);
      await expect(catalog.list('oauth-token')).rejects.toBeInstanceOf(OpenAIModelCatalogUnavailableError);
      await expect(catalog.list('oauth-token')).rejects.toThrow('HTTP 403');
      await expect(catalog.list('oauth-token')).rejects.toThrow('invalid JSON');
    });

    it('rejects catalogs without a model list', async () => {
      const catalog = new OpenAIModelCatalog(configuration, {
        get: vi.fn(async () => responseJson({ data: [] })),
        post: vi.fn(),
      });

      await expect(catalog.list('oauth-token')).rejects.toThrow(
        'Unexpected subscription model catalog. Expected models[].',
      );
    });

    it('rejects catalogs without selectable models', async () => {
      const catalog = new OpenAIModelCatalog(configuration, {
        get: vi.fn(async () =>
          responseJson({
            models: [
              { slug: 'hidden', display_name: 'Hidden', visibility: 'hide' },
              { slug: 7, display_name: 'Numeric', visibility: 'list' },
              { slug: 'unnamed', visibility: 'list' },
            ],
          }),
        ),
        post: vi.fn(),
      });

      await expect(catalog.list('oauth-token')).rejects.toThrow(
        'No selectable models are available to this ChatGPT account.',
      );
    });
  });
});
