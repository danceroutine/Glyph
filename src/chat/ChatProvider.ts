import type { ChatTurnHost } from './ChatTurnHost.ts';
import type { TurnResult } from './TurnResult.ts';
import type { ChatRequestInput } from './ChatRequest.ts';
import type { ChatProviderState } from './ChatProviderState.ts';
import type { ChatContextEvent } from './ChatContextEvent.ts';

/** Low-level model/agent adapter. Hosts consume GlyphService instead. */
export interface ChatProvider {
  readonly model: string;
  /** Commits host context immediately and ignores event IDs already present. */
  recordContext(events: readonly ChatContextEvent[]): void;
  exportState(): ChatProviderState;
  restoreState(state: ChatProviderState): void;
  reset(): void;
  /** Call the host's admission callback once after preparing and accepting the turn, before streaming its response. */
  send(request: ChatRequestInput, host: ChatTurnHost): Promise<TurnResult>;
}
