import type { AgentModeID } from '#src/chat/AgentMode.js';
/** Host-owned provenance supplied to tools independently of any model provider protocol. */
export interface ToolExecutionContext {
  /** Host-generated logical turn identity shared by every tool round in one response. */
  readonly turnId?: string;
  /** Keep root guards through the turn. Reauthorize a pending file location at the first handoff and on retries. */
  readonly retainResultAccess?: (
    check: () => void,
    beforeFirstDelivery?: (signal: AbortSignal) => Promise<() => void>,
  ) => void;
  /** Restricts the advertised and executable tools for a host-scoped run. */
  readonly canUseTool?: (tool: { readonly namespace: string; readonly name: string }) => boolean;
  /** Parent review queue for a delegated run. The child remains the tool caller. */
  readonly reviewChatId?: string;
  /** Model call identity associated with the tool activity in this turn. */
  readonly callId?: string;
  /** Controls whether a shell process may remain active after a tool result returns. */
  readonly allowBackgroundShell?: boolean;
  readonly executionId?: string;
  readonly mode?: AgentModeID;
  /** Only the approved mode-switch tool invokes this host-owned transition. */
  readonly onModeChanged?: (mode: AgentModeID) => void;
  readonly chat?: {
    readonly id: string;
    readonly accountProvider: string;
    readonly accountId: string;
  };
}
