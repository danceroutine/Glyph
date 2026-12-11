/** The parent turn and the child conversation have different lifetimes. */
export type GlyphDelegationMode = 'blocking' | 'background';
export type GlyphDelegationStatus =
  'starting' | 'running' | 'stopping' | 'completed' | 'failed' | 'stopped' | 'interrupted';

export interface GlyphDelegation {
  readonly id: string;
  readonly parentChatId: string;
  readonly parentRunId: string;
  readonly parentToolCallId?: string;
  readonly childChatId: string;
  readonly title: string;
  readonly instruction: string;
  readonly model: string;
  readonly mode: GlyphDelegationMode;
  readonly status: GlyphDelegationStatus;
  readonly createdAt: string;
  readonly settledAt?: string;
  readonly resultDeliveredAt?: string;
  readonly result?: string;
}

/** One attributed delivery, shown in the sender and recipient transcripts. */
export interface GlyphAgentMessageDelivery {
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
