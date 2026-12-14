/** A profile's model choice for new sub-agents spawned by one provider's chats. */
export type SubagentModelPreference =
  { readonly kind: 'inherit' | 'disabled' } | { readonly kind: 'model'; readonly slug: string };

export interface ProviderSubagentModelPreference {
  readonly provider: string;
  readonly model: SubagentModelPreference;
}

/** Validates the profile payload before it crosses the renderer or storage boundary. */
export function isProviderSubagentModelPreferences(
  value: unknown,
): value is readonly ProviderSubagentModelPreference[] {
  if (!Array.isArray(value)) return false;
  const providers = new Set<string>();
  for (const entry of value as unknown[]) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      !('provider' in entry) ||
      !('model' in entry) ||
      typeof entry.provider !== 'string' ||
      !entry.provider.trim() ||
      providers.has(entry.provider)
    )
      return false;
    if (!isSubagentModelPreference(entry.model)) return false;
    providers.add(entry.provider);
  }
  return true;
}

export function isSubagentModelPreference(value: unknown): value is SubagentModelPreference {
  if (!value || typeof value !== 'object' || !('kind' in value)) return false;
  return (
    value.kind === 'inherit' ||
    value.kind === 'disabled' ||
    (value.kind === 'model' && 'slug' in value && typeof value.slug === 'string' && value.slug.trim() !== '')
  );
}
