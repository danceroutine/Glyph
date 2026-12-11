/** Workspace default used when the active profile has no saved limit. */
export const DEFAULT_SUBAGENT_LIMIT = 30;

export function isSubagentLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
