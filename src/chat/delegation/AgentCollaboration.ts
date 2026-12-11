import { DEFAULT_SUBAGENT_LIMIT, isSubagentLimit } from '#src/chat/SubagentLimit.js';
import type { AgentMessageDelivery, AgentDelegation } from './AgentDelegation.ts';

const liveStatuses = new Set<AgentDelegation['status']>(['starting', 'running', 'stopping']);
export const isLiveDelegation = (delegation: AgentDelegation): boolean => liveStatuses.has(delegation.status);

export interface CollaborationStorage {
  saveDelegation(delegation: AgentDelegation): void;
  saveMessage(message: AgentMessageDelivery): void;
  dispose(): void;
}

/** Owns delegation identity, conversation routing, and revocable chat grants for one workspace runtime. */
export class AgentCollaboration {
  private readonly runs = new Map<string, AgentDelegation>();
  private readonly children = new Map<string, string>();
  private readonly deliveries = new Map<string, AgentMessageDelivery>();
  private readonly grants = new Map<string, ReadonlySet<string>>();

  constructor(
    private readonly storage?: CollaborationStorage,
    delegations: readonly AgentDelegation[] = [],
    messages: readonly AgentMessageDelivery[] = [],
    private readonly readSubagentLimit: () => number = () => DEFAULT_SUBAGENT_LIMIT,
  ) {
    for (const delegation of delegations) {
      if (isLiveDelegation(delegation)) {
        this.update({ ...delegation, status: 'interrupted', settledAt: new Date().toISOString() });
      } else {
        this.runs.set(delegation.id, delegation);
        this.children.set(delegation.childChatId, delegation.id);
      }
    }
    for (const message of messages) {
      if (message.status === 'queued') this.record({ ...message, status: 'undelivered' });
      else this.deliveries.set(message.id, message);
    }
  }

  get delegations(): readonly AgentDelegation[] {
    return [...this.runs.values()];
  }

  get messages(): readonly AgentMessageDelivery[] {
    return [...this.deliveries.values()];
  }

  get(id: string): AgentDelegation | undefined {
    return this.runs.get(id);
  }

  child(chatId: string): AgentDelegation | undefined {
    const id = this.children.get(chatId);
    return id === undefined ? undefined : this.runs.get(id);
  }

  reserve(delegation: AgentDelegation): void {
    if (this.runs.has(delegation.id) || this.children.has(delegation.childChatId))
      throw new Error('This delegation ID is already in use.');
    if (this.children.has(delegation.parentChatId)) throw new Error('Only a parent conversation can delegate.');
    this.assertCapacity();
    this.update(delegation);
  }

  /** Check capacity before preparatory work. Reservation checks again before committing. */
  assertCapacity(): void {
    const configured = this.readSubagentLimit();
    const limit = isSubagentLimit(configured) ? configured : DEFAULT_SUBAGENT_LIMIT;
    if (limit === 0) throw new Error('Sub-agents are disabled in Glyph Settings.');
    if (this.delegations.filter(isLiveDelegation).length >= limit)
      throw new Error(
        `This workspace has reached its limit of ${limit} live sub-agents. Let one finish or stop one before delegating again.`,
      );
  }

  update(delegation: AgentDelegation): void {
    this.storage?.saveDelegation(delegation);
    this.runs.set(delegation.id, delegation);
    this.children.set(delegation.childChatId, delegation.id);
  }

  record(message: AgentMessageDelivery): void {
    this.storage?.saveMessage(message);
    this.deliveries.set(message.id, message);
  }

  message(id: string): AgentMessageDelivery | undefined {
    return this.deliveries.get(id);
  }

  /** One human-selected chat can exchange messages with its selected peers. */
  setGrant(chatId: string, peers: readonly string[]): void {
    if (peers.length === 0) this.grants.delete(chatId);
    else this.grants.set(chatId, new Set(peers));
  }

  selectedPeers(chatId: string): readonly string[] {
    return [...(this.grants.get(chatId) ?? [])];
  }

  peers(chatId: string): readonly string[] {
    const peers = new Set(this.selectedPeers(chatId));
    for (const [sender, recipients] of this.grants) if (recipients.has(chatId)) peers.add(sender);
    return [...peers];
  }

  /** Resolve current routes without granting child-to-child or transitive peer access. */
  canExchange(fromChatId: string, toChatId: string): boolean {
    const from = this.child(fromChatId);
    const to = this.child(toChatId);
    if (to) return to.parentChatId === fromChatId && to.status === 'running';
    if (from) return from.parentChatId === toChatId && (from.status === 'running' || from.status === 'completed');
    return this.grants.get(fromChatId)?.has(toChatId) === true || this.grants.get(toChatId)?.has(fromChatId) === true;
  }

  revoke(): void {
    this.grants.clear();
  }

  dispose(): void {
    this.revoke();
    this.storage?.dispose();
  }
}
