import type { ChatRequest } from './ChatRequest.ts';
import type { GlyphSteeringMessage } from '#src/desktop/protocol/events/GlyphSteeringMessage.js';
import { ProviderError } from '#src/errors/ProviderError.js';

/** Run-owned mailbox, drained only between model steps after tool outcomes settle. */
export class ChatSteeringQueue {
  private pending: ChatRequest[] = [];
  private readonly context = new Map<ChatRequest, (accepted: boolean) => void>();
  private closed = false;
  private accepted: GlyphSteeringMessage[] = [];
  private readonly admittedIds = new Set<string>();
  private readonly messageIds = new WeakMap<ChatRequest, string>();
  private readonly nonHumanMessages = new WeakSet<ChatRequest>();
  /** Closing an empty final boundary synchronously prevents late input from being silently lost. */
  take = (finishing: boolean): readonly ChatRequest[] => {
    const requests = this.pending;
    this.pending = [];
    if (finishing && requests.length === 0) this.close();
    return requests;
  };
  get messages(): readonly GlyphSteeringMessage[] {
    return this.accepted;
  }
  /** Only instructions that reached the model boundary may guide a tool already in progress. */
  get admittedMessages(): readonly GlyphSteeringMessage[] {
    return this.accepted.filter(message => this.admittedIds.has(message.id));
  }

  admit(request: ChatRequest): void {
    const id = this.messageIds.get(request);
    if (id !== undefined && !this.nonHumanMessages.has(request)) this.admittedIds.add(id);
    this.settleContext(request, true);
  }

  add(request: ChatRequest, message: GlyphSteeringMessage, humanAuthored = true): void {
    if (this.closed) throw new ProviderError('This response has finished. Send the instruction as a new message.');
    if (this.accepted.some(value => value.id === message.id)) return;
    this.pending.push(request);
    this.messageIds.set(request, message.id);
    if (!humanAuthored) this.nonHumanMessages.add(request);
    this.accepted = [...this.accepted, message];
  }
  addContext(request: ChatRequest, settle: (accepted: boolean) => void): boolean {
    if (this.closed) return false;
    this.context.set(request, settle);
    this.pending.push(request);
    return true;
  }
  settleContext(request: ChatRequest, accepted: boolean): void {
    const settle = this.context.get(request);
    this.context.delete(request);
    settle?.(accepted);
  }
  /** Records failed admission against the original user message for live and restored transcripts. */
  reject(request: ChatRequest, message: string): void {
    this.settleContext(request, false);
    const id = this.messageIds.get(request);
    if (id !== undefined) this.admittedIds.delete(id);
    this.accepted = this.accepted.map(value => (value.id === id ? { ...value, rejection: message } : value));
  }
  close(): void {
    this.closed = true;
    for (const settle of this.context.values()) settle(false);
    this.context.clear();
  }
}
