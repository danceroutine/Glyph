import type { ToolExecutionContext } from '#src/tools/ToolExecutionContext.js';
import type { ChatProviderState } from './ChatProviderState.ts';
import type { ChatRequest } from './ChatRequest.ts';
import type { ChatResponseStream } from './ChatResponseStream.ts';
import type { ProviderTraceEntry } from './ProviderTraceEntry.ts';
import type { ToolActivity } from './ToolActivity.ts';

/** Response output and diagnostics that the caller can forward to its presentation and tracing ports. */
interface ChatTurnOutput extends Pick<ChatResponseStream, 'onTurnAdmitted' | 'onCompactionChange'> {
  onText: (delta: string) => void;
  /** Receives provider-authored reasoning summaries intended for display. */
  onReasoningSummary?: (delta: string) => void;
  onToolActivity?: (activity: ToolActivity) => void;
  onTrace?: (entry: ProviderTraceEntry) => void;
}

/** Access to instructions queued by the caller while a turn is running. */
interface ChatTurnSteering {
  /** Drain accepted instructions at a safe boundary. An empty final drain closes acceptance. */
  takeSteering?: (finishing: boolean) => readonly ChatRequest[];
  /** Report a rejected instruction so the caller can update its original message. */
  onSteeringAccepted?: (request: ChatRequest) => void;
  onSteeringRejected?: (request: ChatRequest, error: Error) => void;
}

/** The caller's per-turn interface for a provider's model and tool loop. */
export interface ChatTurnHost extends ChatTurnOutput, ChatTurnSteering {
  signal: AbortSignal;
  /**
   * Save provider state at a recovery boundary. The runtime awaits this operation before
   * continuing. A compaction checkpoint replaces committed history before turn admission.
   */
  onStateCheckpoint?: (state: ChatProviderState, kind?: 'compaction') => void | Promise<void>;
  /** Caller-supplied provenance for tools executed during this turn. */
  toolContext?: ToolExecutionContext;
}
