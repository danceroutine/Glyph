import type { ToolExecutionContext } from '#src/tools/ToolExecutionContext.js';
import type { ModelTurnContext } from '#src/context/turns/TurnContextEnvelope.js';
import type { AgentMode } from '#src/chat/AgentMode.js';
import type { ChatContextEvent } from '#src/chat/ChatContextEvent.js';
import type { ChatProviderState } from '#src/chat/ChatProviderState.js';
import type { ChatRequest } from '#src/chat/ChatRequest.js';
import type { Usage } from '#src/chat/Usage.js';
import type { AgentHistoryProjection } from './AgentHistoryProjection.ts';

export interface AgentToolCall {
  readonly id: string;
  readonly namespace?: string;
  readonly name: string;
  readonly input: string;
  /** Provider-owned information needed to encode the corresponding result. */
  readonly protocolData?: unknown;
}

export interface AgentToolResult {
  readonly call: AgentToolCall;
  /** Live result, including transient host context. Persistence is a separate runtime-owned projection. */
  readonly output: string;
}

export interface AgentTurnStep<TTurn> {
  readonly turn: TTurn;
  readonly responseId: string;
  readonly usage: Usage | null;
  readonly toolCalls: readonly AgentToolCall[];
  readonly hasVisibleOutput: boolean;
}

export interface AgentTurnContext {
  /** Host-generated identity shared by the model turn and every tool round it produces. */
  readonly turnId: string;
  readonly mode: AgentMode;
  readonly signal: AbortSignal;
  readonly round: number;
  /** Provider-neutral instructions prepared by the host for this boundary. */
  readonly instructionContext?: ModelTurnContext;
  readonly canUseTool?: NonNullable<ToolExecutionContext['canUseTool']>;
  readonly onText: (delta: string) => void;
  readonly onReasoningSummary?: (delta: string) => void;
  readonly trace: (kind: string, data: unknown, round?: number) => void;
}

export interface InterruptedToolRecovery {
  readonly state: ChatProviderState;
  readonly recoveredCallCount: number;
}

/** Authorize request material immediately before transport, including retries. */
export type AuthorizeModelRequest = () => Promise<() => void>;

/** Optional on-demand compaction of committed history, separate from generation. */
export interface AgentContextCompaction<TTurn> {
  /** Maximum input with the model's response allowance reserved. */
  readonly inputLimit: number;
  /** Optional earlier point at which to count input and consider compaction. */
  readonly compactAt?: number;
  estimateInputTokens(turn: TTurn, context: AgentTurnContext): number;
  /** Count the assembled request or supply a conservative estimate for inputs the provider cannot count directly. */
  countInputTokens(turn: TTurn, context: AgentTurnContext, authorize: AuthorizeModelRequest): Promise<number>;
  /**
   * Compact a replayable prefix of committed history, retaining any unsummarized messages.
   * Return no result when compaction did not run. A performed pass reports usage
   * even when it could not produce a usable replacement.
   */
  compactHistory(
    state: ChatProviderState,
    context: AgentTurnContext,
    authorize: AuthorizeModelRequest,
  ): Promise<{ readonly history?: ChatProviderState; readonly usage: Usage | null } | undefined>;
  /**
   * Rebase a live turn while preserving its input, tool calls, and results.
   * Decline if the provider cannot replay the combination.
   */
  replaceHistory(turn: TTurn, history: ChatProviderState): TTurn | undefined;
}

/**
 * Provider protocol seam. Implementations translate provider wire state into
 * semantic model steps while AgentRuntime owns the host/tool lifecycle.
 */
export interface AgentModelAdapter<TTurn> {
  readonly model: string;
  /** Resolve the current model's token budget before a turn is admitted. */
  resolveContextCompaction?(signal: AbortSignal): Promise<AgentContextCompaction<TTurn> | undefined>;
  emptyState(): ChatProviderState;
  restoreState(state: ChatProviderState): ChatProviderState;
  /**
   * Apply the supplied runtime projection to host instruction messages, legacy untagged user messages and serialized tool
   * outputs in this provider's state. Preserve other protocol fields and never mutate
   * the source state. Required for both current checkpoints and legacy restoration;
   * adapters must not implement their own instruction-retention policy.
   */
  projectHistory(state: ChatProviderState, projection: AgentHistoryProjection): ChatProviderState;
  /** Apply the projection to host instruction records and tool outputs. Retain typed human input,
   * including human-authored schema examples, and preserve in-flight adapter state. */
  projectTurn(turn: TTurn, projection: AgentHistoryProjection): TTurn;
  /** Settles durable tool intents that have no outcome, such as after process interruption. */
  recoverInterruptedToolCalls(state: ChatProviderState): InterruptedToolRecovery;
  recordContext(state: ChatProviderState, events: readonly ChatContextEvent[]): ChatProviderState;
  beginTurn(state: ChatProviderState, request: ChatRequest, context: AgentTurnContext): Promise<TTurn>;
  /** Apply accepted guidance to the current logical turn, preserving completed output and tool results.
   * Adapters own provider-specific delivery; this operation must not execute or cancel tools.
   */
  steerTurn(turn: TTurn, request: ChatRequest, context: AgentTurnContext): Promise<TTurn>;
  /** Prepare credentials and other asynchronous transport state before the runtime authorizes the
   * model request. The returned sender may trace after the supplied synchronous guard. At every
   * transport attempt, obtain and invoke the fresh guard immediately before dispatch. The first
   * successful transport guard also acknowledges turn admission. */
  prepareStep(
    turn: TTurn,
    context: AgentTurnContext,
  ): Promise<(assertCurrent: () => void, authorize: AuthorizeModelRequest) => Promise<AgentTurnStep<TTurn>>>;
  /** Return a new turn containing the outcomes, preserving the prior turn for recovery projection. */
  appendToolResults(turn: TTurn, results: readonly AgentToolResult[]): TTurn;
  /** Snapshot live wire state. The runtime projects it into durable history before storing or publishing it. */
  snapshot(turn: TTurn): ChatProviderState;
}
