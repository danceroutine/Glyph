import type { Model } from '#src/chat/Model.js';

/** A requested model name, slug, or shorthand for one delegation. */
export class SubagentModelRequest {
  private readonly words: string;

  constructor(private readonly phrase: string) {
    this.words = modelWords(phrase);
  }

  isMentionedIn(text: string): boolean {
    return includesModelWords(text, this.words);
  }

  /** Resolve the phrase and identify a unique match also named by a direct user instruction. */
  resolveAgainst(
    catalog: readonly Model[],
    userInput?: string,
  ): { readonly matches: readonly Model[]; readonly directMatch?: Model } {
    const matches = findModelMatches(catalog, this.phrase);
    const candidate = matches.length === 1 ? matches[0] : undefined;
    if (!candidate || userInput === undefined) return { matches };

    const phrase = directModelPhrase(userInput);
    if (phrase === undefined || modelWords(phrase) !== this.words) return { matches };
    const humanMatches = findModelMatches(catalog, phrase);
    return humanMatches.length === 1 && humanMatches[0]?.slug === candidate.slug
      ? { matches, directMatch: candidate }
      : { matches };
  }
}

function directModelPhrase(text: string): string | undefined {
  const match = /^(?:please\s+)?use\s+([^\r\n]+?)\s*[.!]?$/iu.exec(text.trim());
  if (!match?.[1]) return undefined;
  const named = match[1].replace(/\s+for\s+(?:(?:this|the)\s+)?(?:sub[ -]?agent|child|task)$/iu, '');
  const phrase = named.replace(/^(?:"([^"]+)"|“([^”]+)”|'([^']+)'|`([^`]+)`)$/u, '$1$2$3$4');
  return /^[\p{L}\p{N}][\p{L}\p{N} ._:+/-]*$/u.test(phrase) ? phrase : undefined;
}

function findModelMatches(catalog: readonly Model[], phrase: string): readonly Model[] {
  const slug = phrase.trim().toLowerCase();
  const literal = catalog.filter(model => model.slug.toLowerCase() === slug);
  if (literal.length > 0) return literal;
  const words = modelWords(phrase);
  if (words === '') return [];
  const exact = catalog.filter(model => [model.name, model.slug].some(value => modelWords(value) === words));
  if (exact.length > 0) return exact;
  return catalog.filter(model => [model.name, model.slug].some(value => includesModelWords(value, words)));
}

function includesModelWords(text: string, words: string): boolean {
  return words !== '' && ` ${modelWords(text)} `.includes(` ${words} `);
}

function modelWords(value: string): string {
  return value
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
