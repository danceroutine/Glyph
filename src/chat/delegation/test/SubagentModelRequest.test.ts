import { describe, expect, it } from 'vitest';
import { SubagentModelRequest } from '#src/chat/delegation/SubagentModelRequest.js';

describe(SubagentModelRequest, () => {
  it.each(['Use 6.2 Astra.', 'Please use “6.2 Astra” for the child.', 'Use `6.2 Astra` for this sub-agent.'])(
    'accepts a direct instruction in %s',
    input => {
      const model = { slug: 'gpt-6.2-astra', name: 'GPT-6.2-Astra' };
      expect(new SubagentModelRequest('6.2 Astra').resolveAgainst([model], input)).toEqual({
        matches: [model],
        directMatch: model,
      });
    },
  );

  it.each([
    'Why did 6.2 Astra show up?',
    'Do not use 6.2 Astra.',
    'Explain the example: “Use 6.2 Astra.”',
    '> Use 6.2 Astra.',
    '```\nUse 6.2 Astra.\n```',
    'Use any model except 6.2 Astra.',
    'Use 6.2 Astra?',
    'Use /6.2 Astra.',
    'Use @6.2 Astra.',
    'Use 6.2 Astra for the parent only; keep the child on its default.',
    'Use 6.2 Astra. Actually, use the parent model instead.',
  ])('does not automatically authorize %s', input => {
    const catalog = [{ slug: 'gpt-6.2-astra', name: 'GPT-6.2-Astra' }];
    expect(new SubagentModelRequest('6.2 Astra').resolveAgainst(catalog, input).directMatch).toBeUndefined();
  });

  it('allows ordinary phrasing to be confirmed without treating it as a direct command', () => {
    const input = 'Spawn a 6.2 Astra sub-agent to review the changes.';
    const catalog = [{ slug: 'gpt-6.2-astra', name: 'GPT-6.2-Astra' }];
    const request = new SubagentModelRequest('6.2 Astra');
    expect(request.isMentionedIn(input)).toBe(true);
    expect(request.resolveAgainst(catalog, input).directMatch).toBeUndefined();
  });

  it('finds no catalog matches for a phrase without model words', () => {
    const request = new SubagentModelRequest('...');
    expect(request.resolveAgainst([{ slug: 'review', name: 'Review' }])).toEqual({ matches: [] });
  });

  it('uses an exact slug even when punctuation aliases would be ambiguous', () => {
    const first = { slug: 'astra-1.2', name: 'Astra 1.2' };
    const second = { slug: 'astra-1-2', name: 'Astra 1-2' };
    const request = new SubagentModelRequest('astra-1.2');
    expect(request.resolveAgainst([first, second]).matches).toEqual([first]);
    expect(request.resolveAgainst([first, second], 'Use astra-1-2.').directMatch).toBeUndefined();
  });
});
