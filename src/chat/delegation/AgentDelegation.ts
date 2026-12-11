/** The parent turn and the child conversation have different lifetimes. */
export type AgentDelegationMode = 'blocking' | 'background';
export type AgentDelegationStatus =
  'starting' | 'running' | 'stopping' | 'completed' | 'failed' | 'stopped' | 'interrupted';

export interface AgentDelegation {
  readonly id: string;
  readonly parentChatId: string;
  readonly parentRunId: string;
  readonly parentToolCallId?: string;
  readonly childChatId: string;
  readonly title: string;
  readonly instruction: string;
  readonly model: string;
  readonly mode: AgentDelegationMode;
  readonly status: AgentDelegationStatus;
  readonly createdAt: string;
  readonly settledAt?: string;
  readonly resultDeliveredAt?: string;
  readonly result?: string;
}

/** One attributed delivery, shown in the sender and recipient transcripts. */
export interface AgentMessageDelivery {
  readonly id: string;
  readonly fromChatId: string;
  readonly fromRunId: string;
  readonly toChatId: string;
  readonly text: string;
  readonly createdAt: string;
  readonly status: 'queued' | 'sent' | 'undelivered';
  readonly settledAt?: string;
  readonly replyToMessageId?: string;
  readonly toRunId?: string;
}
