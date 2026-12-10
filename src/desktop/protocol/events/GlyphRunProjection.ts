import type { GlyphSteeringMessage } from '#src/desktop/protocol/events/GlyphSteeringMessage.js';
import type { GlyphModeSwap } from '#src/desktop/protocol/events/GlyphModeSwap.js';
import type { GlyphQuestionResponse } from '#src/desktop/protocol/events/GlyphQuestionResponse.js';
import type { GlyphUsage } from './GlyphUsage.ts';
import type { GlyphTurnOptions } from '#src/desktop/protocol/events/GlyphAnnotation.js';
import type { GlyphAttachmentPreview } from './GlyphAttachmentPreview.ts';
import type { GlyphToolActivity } from './GlyphToolActivity.ts';
import type { GlyphQuestionRequest } from './GlyphQuestionRequest.ts';
import type { GlyphApprovalRequest } from './GlyphApprovalRequest.ts';
import type { GlyphTurnContext } from './GlyphTurnContext.ts';

/** Workbench-visible lifecycle of a run, including pauses for user input and terminal outcomes. */
export enum GlyphRunStatus {
  /** The run is active and may be preparing context, generating a response, or running tools. */
  STREAMING = 'streaming',
  WAITING_FOR_QUESTION = 'waiting_for_question',
  WAITING_FOR_APPROVAL = 'waiting_for_approval',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
  /** The workbench lost the host while the run was active and retained its partial output. */
  INTERRUPTED = 'interrupted',
  FAILED = 'failed',
}

/**
 * Serializable view of one chat run for the workbench transcript and progress UI.
 * The host publishes it in run updates and snapshots. Restored chats use the same
 * shape so the workbench can render recorded turns alongside live runs.
 */
export interface GlyphRunProjection {
  readonly chatId: string;
  readonly runId: string;
  readonly status: GlyphRunStatus;
  /** Present while the provider is compacting context. The workbench shows this alongside the run status. */
  readonly compactingContext?: true;
  /** The run failed before turn admission. The workbench keeps the unsent draft and can display the diagnostic. */
  readonly admissionFailed?: true;
  /** Assistant response text accumulated so far. */
  readonly text: string;
  readonly options?: GlyphTurnOptions;
  readonly attachments?: readonly GlyphAttachmentPreview[];
  /** User prompt when supplied by the host. The workbench can also display its locally submitted prompt. */
  readonly userText?: string;
  /** Identifies the saved turn checkpoint used by transcript history actions, when available. */
  readonly checkpointTurnId?: string;
  readonly createdAt?: string;
  readonly steering?: readonly GlyphSteeringMessage[];
  readonly modeSwaps?: readonly GlyphModeSwap[];
  readonly questionResponses?: readonly GlyphQuestionResponse[];
  readonly usage?: GlyphUsage;
  /** Reasoning summary text available for display as the run progresses. */
  readonly reasoning: string;
  readonly tools: readonly GlyphToolActivity[];
  /** Pending question for the workbench to present to the user. */
  readonly question?: GlyphQuestionRequest;
  /** Pending approval for the workbench to present to the user. */
  readonly approval?: GlyphApprovalRequest;
  /** User-facing diagnostic associated with the run's terminal outcome, when available. */
  readonly terminalMessage?: string;
  /** Workbench-visible instruction and skill context recorded for the turn. */
  readonly context?: GlyphTurnContext;
}
