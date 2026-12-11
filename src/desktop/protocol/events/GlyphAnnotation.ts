import type { ChatTurnOptions } from '#src/chat/ChatTurnOptions.js';

export type { ChatAnnotation as GlyphAnnotation } from '#src/chat/ChatTurnOptions.js';

export interface GlyphTurnOptions extends ChatTurnOptions {
  /** Retained by generated drafts through editing, queueing, and submission. */
  readonly promptOrigin?: 'workbench_action';
}
