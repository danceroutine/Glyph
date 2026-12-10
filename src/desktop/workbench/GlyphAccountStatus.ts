import type { GlyphAccountSummary } from '#src/desktop/protocol/events/GlyphAccountSummary.js';

export enum GlyphAccountStatus {
  CONNECTED = 'connected',
  ACCESS_REQUIRED = 'access_required',
  SIGNED_OUT = 'signed_out',
}

/** Interpret the host's account summary consistently across workbench surfaces. */
export function getGlyphAccountStatusForGlyphAccountSummary(account: GlyphAccountSummary): GlyphAccountStatus {
  if (!account.connected) return GlyphAccountStatus.SIGNED_OUT;
  return account.inferenceAccess ? GlyphAccountStatus.CONNECTED : GlyphAccountStatus.ACCESS_REQUIRED;
}
