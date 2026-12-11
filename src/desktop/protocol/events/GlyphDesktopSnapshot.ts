import type { GlyphAgentMessageDelivery, GlyphDelegation } from './GlyphDelegation.ts';
import type { GlyphSkillPreview, GlyphSkillTarget } from './GlyphSkillManagement.ts';
import type { GlyphSkill } from './GlyphSkill.ts';
import type { AgentReview } from '#src/reviewing/AgentReview.js';
import type { GlyphBackgroundShell } from './GlyphBackgroundShell.ts';
import type { GlyphAccountSummary } from './GlyphAccountSummary.ts';
import type { GlyphModelSummary } from './GlyphModelSummary.ts';
import type { GlyphChatSummary } from './GlyphChatSummary.ts';
import type { GlyphProposalSummary } from './GlyphProposalSummary.ts';
import type { GlyphRunProjection } from './GlyphRunProjection.ts';
import type { GlyphUsage } from './GlyphUsage.ts';
import type { GlyphInstructionSource } from './GlyphInstructionSource.ts';

/** Full recoverable projection used when replay is unavailable or unsafe. */
export interface GlyphDesktopSnapshot {
  readonly delegations?: readonly GlyphDelegation[];
  readonly agentMessages?: readonly GlyphAgentMessageDelivery[];
  readonly authorizedChatPeers?: Readonly<Record<string, readonly string[]>>;
  /** Host-authorized instruction locations to observe, independent of write capabilities. */
  readonly instructionWatchRoots?: readonly string[];
  readonly userRulesDirectoryUri?: string;
  readonly skillTargets?: readonly GlyphSkillTarget[];
  readonly skillPreview?: GlyphSkillPreview;
  readonly skillManagementMessage?: string;
  readonly skills?: readonly GlyphSkill[];
  readonly instructionSources?: readonly GlyphInstructionSource[];
  readonly agentReviews?: readonly AgentReview[];
  readonly providers?: readonly { readonly id: string; readonly name: string }[];
  readonly accounts: readonly GlyphAccountSummary[];
  readonly models: readonly GlyphModelSummary[];
  readonly chats: readonly GlyphChatSummary[];
  readonly runs: readonly GlyphRunProjection[];
  readonly shells?: readonly GlyphBackgroundShell[];
  readonly proposals: readonly GlyphProposalSummary[];
  readonly ownerWindowId: string;
  readonly readOnly: boolean;
  readonly sequence: number;
  readonly usageByChat?: Readonly<Record<string, GlyphUsage>>;
  readonly selectedAccount?: { readonly provider: string; readonly id: string };
  readonly selectedModel?: string;
}
