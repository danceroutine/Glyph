import type { Model } from './Model.ts';

/** Provider-internal model discovery port parameterized by its credential representation. */
export interface ModelCatalog<TCredential, TModel extends Model = Model> {
  list(credential: TCredential, signal?: AbortSignal): Promise<TModel[]>;
}
