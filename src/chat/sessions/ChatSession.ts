import type { ToolExecutionContext } from '#src/tools/ToolExecutionContext.js';
import type { ChatSteeringQueue } from '#src/chat/ChatSteeringQueue.js';
import { AgentMode, type AgentModeID } from '#src/chat/AgentMode.js';
import type { GlyphModeSwap } from '#src/desktop/protocol/events/GlyphModeSwap.js';
import { toToolActivityPreview } from '#src/chat/toToolActivityPreview.js';
import type { GlyphQuestionResponse } from '#src/desktop/protocol/events/GlyphQuestionResponse.js';
import { ChatHistoryError } from './ChatHistoryError.ts';
import { toShellCommandSummary } from '#src/shell/toShellCommandSummary.js';
import type { ChatConversation } from '#src/chat/ChatConversation.js';
import type { ChatRequestInput } from '#src/chat/ChatRequest.js';
import { toChatRequest } from '#src/chat/ChatRequest.js';
import type { ChatResponseStream } from '#src/chat/ChatResponseStream.js';
import { ChatResponsePartType } from '#src/chat/ChatResponsePartType.js';
import type { ChatTurnResult } from '#src/chat/ChatTurnResult.js';
import type { ChatContextEvent } from '#src/chat/ChatContextEvent.js';
import type {
  ChatHistoryCheckpoint,
  ChatSessionRecord,
  ChatSessionSummary,
  ChatTranscriptTurn,
  ChatToolSummary,
} from './ChatSessionRecord.ts';
import { toChatUsage, type ChatUsage } from './ChatUsage.ts';

type Checkpoint = (
  providerState: ReturnType<ChatConversation['exportState']>,
  turn?: ChatTranscriptTurn,
  preserveTranscript?: boolean,
  signal?: AbortSignal,
) => Promise<void>;

/** A resumable conversation whose completed turns are checkpointed atomically. */
export class ChatSession {
  private unpersistedProviderState: ReturnType<ChatConversation['exportState']> | undefined;
  private operationQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly record: () => ChatSessionRecord,
    private readonly conversation: ChatConversation,
    private readonly checkpoint: Checkpoint,
    private readonly replaceHistory?: (
      snapshot: ChatHistoryCheckpoint,
      turns: readonly ChatTranscriptTurn[],
    ) => Promise<void>,
  ) {}

  get id(): string {
    return this.record().id;
  }

  get model(): string {
    return this.conversation.model;
  }

  get isTraceEnabled(): boolean {
    return this.conversation.isTraceEnabled;
  }

  get summary(): ReturnType<typeof toSummary> {
    return toSummary(this.record());
  }

  get transcript(): readonly ChatTranscriptTurn[] {
    return this.record().transcript;
  }

  get usage(): ChatUsage {
    return toChatUsage(this.transcript);
  }

  /** Serialize history changes with sends and durable tool receipts. */
  historyAt(turnId: string): Promise<{ record: ChatSessionRecord; index: number; turn: ChatTranscriptTurn }> {
    return this.enqueue(async () => {
      await this.persistOutstandingToolState();
      return this.findHistory(turnId);
    });
  }

  restoreCheckpoint(turnId: string): Promise<void> {
    return this.enqueue(async () => {
      await this.persistOutstandingToolState();
      const { record, index, turn } = this.findHistory(turnId);
      if (!turn.checkpoints || !this.replaceHistory)
        throw new ChatHistoryError('This message has no saved checkpoint.');
      const previous = this.conversation.exportState();
      this.conversation.restoreState(turn.checkpoints.before.providerState);
      try {
        await this.replaceHistory(turn.checkpoints.before, record.transcript.slice(0, index));
      } catch (error) {
        this.conversation.restoreState(previous);
        throw error;
      }
    });
  }

  async reset(): Promise<void> {
    return this.enqueue(() => this.resetNow());
  }

  async recordContext(events: readonly ChatContextEvent[], signal?: AbortSignal): Promise<void> {
    if (events.length === 0) return;
    return this.enqueue(() => this.recordContextNow(events, signal));
  }

  setTraceEnabled(enabled: boolean): void {
    this.conversation.setTraceEnabled(enabled);
  }

  async send(
    requestInput: ChatRequestInput,
    response: ChatResponseStream,
    signal: AbortSignal,
    questionResponses?: () => readonly GlyphQuestionResponse[],
    modeSwaps?: () => readonly GlyphModeSwap[],
    steering?: ChatSteeringQueue,
    toolScope?: Pick<ToolExecutionContext, 'canUseTool' | 'reviewChatId' | 'allowBackgroundShell'>,
  ): Promise<ChatTurnResult> {
    return this.enqueue(() =>
      this.sendNow(requestInput, response, signal, questionResponses, modeSwaps, steering, toolScope),
    );
  }

  private findHistory(turnId: string) {
    const record = this.record();
    const index = record.transcript.findIndex(
      (turn, position) => (turn.options?.turnId ?? `${record.id}:history:${position}`) === turnId,
    );
    const turn = record.transcript[index];
    if (!turn) throw new ChatHistoryError('This message is no longer in the conversation.');
    return { record, index, turn };
  }

  private historySnapshot(): ChatHistoryCheckpoint {
    const record = this.record();
    return structuredClone({
      providerState: this.conversation.exportState(),
      plans: record.plans ?? [],
      todos: record.todos ?? [],
      mode: record.mode ?? AgentMode.default.id,
    });
  }

  private async resetNow(): Promise<void> {
    await this.persistOutstandingToolState();
    const previousState = this.conversation.exportState();
    this.conversation.reset();
    try {
      await this.checkpoint(this.conversation.exportState());
    } catch (error) {
      this.conversation.restoreState(previousState);
      throw error;
    }
  }

  private async recordContextNow(events: readonly ChatContextEvent[], signal?: AbortSignal): Promise<void> {
    await this.persistOutstandingToolState();
    const previousState = this.conversation.exportState();
    signal?.throwIfAborted();
    this.conversation.recordContext(events);
    try {
      await this.checkpoint(this.conversation.exportState(), undefined, true, signal);
    } catch (error) {
      this.conversation.restoreState(previousState);
      throw error;
    }
  }

  private async sendNow(
    requestInput: ChatRequestInput,
    response: ChatResponseStream,
    signal: AbortSignal,
    questionResponses?: () => readonly GlyphQuestionResponse[],
    modeSwaps?: () => readonly GlyphModeSwap[],
    steering?: ChatSteeringQueue,
    toolScope?: Pick<ToolExecutionContext, 'canUseTool' | 'reviewChatId' | 'allowBackgroundShell'>,
  ): Promise<ChatTurnResult> {
    await this.persistOutstandingToolState();
    const request = toChatRequest(requestInput);
    let before = this.historySnapshot();
    const previousState = this.conversation.exportState();
    let durableState = previousState;
    let assistantText = '';
    let reasoningSummary = '';
    const tools = new Map<string, ChatToolSummary>();
    const recordingResponse: ChatResponseStream = {
      ...(response.onTurnAdmitted ? { onTurnAdmitted: response.onTurnAdmitted } : {}),
      ...(response.onCompactionChange ? { onCompactionChange: response.onCompactionChange } : {}),
      push: part => {
        switch (part.type) {
          case ChatResponsePartType.TEXT:
            assistantText += part.value;
            break;
          case ChatResponsePartType.REASONING_SUMMARY:
            reasoningSummary += part.value;
            break;
          case ChatResponsePartType.TOOL: {
            const { callId, name, phase } = part.activity;
            const shell = toShellCommandSummary(part.activity);
            tools.set(callId, {
              callId,
              name,
              phase,
              arguments: toToolActivityPreview(part.activity.arguments),
              ...(part.activity.output !== undefined && part.activity.output !== ''
                ? { output: toToolActivityPreview(part.activity.output) }
                : {}),
              textOffset: tools.get(callId)?.textOffset ?? assistantText.length,
              ...(shell ? { shell } : {}),
            });
            break;
          }
          case ChatResponsePartType.DIAGNOSTIC:
            break;
        }
        response.push(part);
      },
    };
    const currentRecord = this.record();
    let result: ChatTurnResult;
    try {
      result = await this.conversation.send(request, recordingResponse, signal, {
        ...(steering
          ? {
              takeSteering: steering.take,
              onSteeringAccepted: admittedRequest => {
                steering.admit(admittedRequest);
              },
              onSteeringRejected: (steeringRequest, message) => {
                steering.reject(steeringRequest, message);
              },
            }
          : {}),
        onStateCheckpoint: async (state, kind) => {
          if (kind === 'compaction') {
            signal.throwIfAborted();
            await this.checkpoint(state, undefined, true, signal);
            durableState = state;
            before = { ...before, providerState: state };
            return;
          }
          this.unpersistedProviderState = state;
          await this.checkpoint(state, undefined, true);
          durableState = state;
          this.unpersistedProviderState = undefined;
        },
        toolContext: {
          ...toolScope,
          chat: {
            id: currentRecord.id,
            accountProvider: currentRecord.accountProvider,
            accountId: currentRecord.accountId,
          },
        },
      });
    } catch (error) {
      this.conversation.restoreState(this.unpersistedProviderState ?? durableState);
      throw error;
    }
    try {
      await this.checkpoint(this.conversation.exportState(), {
        checkpoints: { before, after: this.historySnapshot() },
        ...(questionResponses ? { questionResponses: questionResponses() } : {}),
        ...(modeSwaps ? { modeSwaps: modeSwaps() } : {}),
        ...(steering !== undefined && steering.messages.length > 0 ? { steering: steering.messages } : {}),
        userText: request.text,
        options: {
          ...(request.attachmentSpans ? { attachmentSpans: request.attachmentSpans } : {}),
          ...(request.turnId !== undefined && request.turnId !== '' ? { turnId: request.turnId } : {}),
          ...(request.agentReviewId !== undefined && request.agentReviewId !== ''
            ? { agentReviewId: request.agentReviewId }
            : {}),
          ...(request.mode !== undefined ? { mode: request.mode } : {}),
          ...(request.annotations ? { annotations: request.annotations } : {}),
          ...(request.planBuild ? { planBuild: request.planBuild } : {}),
          ...(request.planProgress ? { planProgress: request.planProgress } : {}),
          ...(request.referenceSpans ? { referenceSpans: request.referenceSpans } : {}),
          ...(request.manualRuleIds ? { manualRuleIds: request.manualRuleIds } : {}),
          ...(request.skillIds ? { skillIds: request.skillIds } : {}),
        },
        attachmentPaths: request.attachments.map(attachment => attachment.path),
        ...(request.attachments.length > 0 ? { attachments: request.attachments } : {}),
        assistantText,
        reasoningSummary,
        ...(result.usage ? { usage: result.usage } : {}),
        ...(result.context ? { context: result.context } : {}),
        tools: [...tools.values()],
        createdAt: new Date().toISOString(),
      });
      return result;
    } catch (error) {
      this.conversation.restoreState(durableState);
      throw error;
    }
  }

  private async persistOutstandingToolState(): Promise<void> {
    const state = this.unpersistedProviderState;
    if (!state) return;
    await this.checkpoint(state, undefined, true);
    this.unpersistedProviderState = undefined;
    this.conversation.restoreState(state);
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationQueue.then(operation, operation);
    this.operationQueue = result.then(
      () => {},
      () => {},
    );
    return result;
  }
}

export function toSummary(record: ChatSessionRecord): ChatSessionSummary & { readonly mode: AgentModeID } {
  const { providerState: _, transcript, ...summary } = record;
  return {
    ...summary,
    mode: record.mode ?? transcript.at(-1)?.options?.mode ?? AgentMode.default.id,
    turnCount: transcript.length,
  };
}
