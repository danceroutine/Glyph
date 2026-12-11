import { describe, expect, it } from 'vitest';
import { isProviderSubagentModelPreferences, isSubagentModelPreference } from '#src/chat/SubagentModelPreference.js';

describe(isProviderSubagentModelPreferences, () => {
  it('accepts a distinct preference for each provider', () => {
    expect(
      isProviderSubagentModelPreferences([
        { provider: 'one', model: { kind: 'inherit' } },
        { provider: 'two', model: { kind: 'model', slug: 'review' } },
        { provider: 'three', model: { kind: 'disabled' } },
      ]),
    ).toBe(true);
  });

  it.each(
    [
      null,
      [null],
      [1],
      [{ model: { kind: 'inherit' } }],
      [{ provider: 'one' }],
      [{ provider: 1, model: { kind: 'inherit' } }],
      [{ provider: ' ', model: { kind: 'inherit' } }],
      [{ provider: 'one', model: { kind: 'unsupported' } }],
      [
        { provider: 'one', model: { kind: 'inherit' } },
        { provider: 'one', model: { kind: 'disabled' } },
      ],
    ].map(value => [value] as const),
  )('rejects malformed and duplicate profile entries (%j)', value => {
    expect(isProviderSubagentModelPreferences(value)).toBe(false);
  });
});

describe(isSubagentModelPreference, () => {
  it.each([
    null,
    'inherit',
    {},
    { kind: 'unknown' },
    { kind: 'model' },
    { kind: 'model', slug: 1 },
    { kind: 'model', slug: ' ' },
  ])('rejects invalid model choices (%j)', value => {
    expect(isSubagentModelPreference(value)).toBe(false);
  });
});
