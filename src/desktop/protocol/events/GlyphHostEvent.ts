import type { GlyphModelSummary } from './GlyphModelSummary.ts';
import type { GlyphAgentMessageDelivery, GlyphDelegation } from './GlyphDelegation.ts';
import type { GlyphSkillPreview, GlyphSkillTarget } from './GlyphSkillManagement.ts';
import type { GlyphSkill } from './GlyphSkill.ts';
import type { AgentReview } from '#src/reviewing/AgentReview.js';
import type { GlyphBackgroundShell } from './GlyphBackgroundShell.ts';
import type {
  GlyphContextAttachment,
  GlyphFolderListing,
} from '#src/desktop/protocol/connection/GlyphContextAttachment.js';
import type { GlyphTurnOptions } from './GlyphAnnotation.ts';
import type { GlyphProposalFilePreview } from './GlyphProposalFilePreview.ts';
import type { GlyphHostStatus } from './GlyphHostStatus.ts';
import type { GlyphCommandResultHostEvent } from './GlyphCommandResultHostEvent.ts';
import type { GlyphErrorHostEvent } from './GlyphErrorHostEvent.ts';
import type { GlyphDesktopSnapshot } from './GlyphDesktopSnapshot.ts';
import type { GlyphAccountSummary } from './GlyphAccountSummary.ts';
import type { GlyphChatSummary } from './GlyphChatSummary.ts';
import type { GlyphResponseDelta } from './GlyphResponseDelta.ts';
import type { GlyphToolActivity } from './GlyphToolActivity.ts';
import type { GlyphProposalSummary } from './GlyphProposalSummary.ts';
import type { GlyphQuestionRequest } from './GlyphQuestionRequest.ts';
import type { GlyphApprovalRequest } from './GlyphApprovalRequest.ts';
import type { GlyphUsage } from './GlyphUsage.ts';
import type { GlyphRunProjection } from './GlyphRunProjection.ts';
import type { GlyphInstructionSource } from './GlyphInstructionSource.ts';

/** Discriminants for host events projected into a workbench window. */
export enum GlyphHostEventType {
  DELEGATION_CHANGED = 'delegation_changed',
  AGENT_MESSAGE_CHANGED = 'agent_message_changed',
  CHAT_PEERS_CHANGED = 'chat_peers_changed',
  SKILL_MANAGEMENT_CHANGED = 'skill_management_changed',
  COMMAND_RESULT = 'command_result',
  INITIAL_STATE = 'initial_state',
  ACCOUNT_CHANGED = 'account_changed',
  ACCOUNT_MODELS = 'account_models',
  CHAT_UPDATED = 'chat_updated',
  RESPONSE_DELTA = 'response_delta',
  TOOL_ACTIVITY = 'tool_activity',
  SHELL_SESSIONS = 'shell_sessions',
  PROPOSAL_PREVIEW = 'proposal_preview',
  PROPOSAL_CHANGED = 'proposal_changed',
  QUESTION = 'question',
  APPROVAL = 'approval',
  USAGE = 'usage',
  AGENT_REVIEW_CHANGED = 'agent_review_changed',
  RUN_STATE = 'run_state',
  CHAT_RESTORED = 'chat_restored',
  HOST_STATUS = 'host_status',
  SKILL_REFERENCE_RESOLVED = 'skill_reference_resolved',
  SKILLS_CHANGED = 'skills_changed',
  ATTACHMENT_RESOURCE_RESOLVED = 'attachment_resource_resolved',
  RULE_REFERENCE_RESOLVED = 'rule_reference_resolved',
  INSTRUCTION_SOURCES_CHANGED = 'instruction_sources_changed',
  ERROR = 'error',
}

/** Closed event union used to keep every host-to-renderer transition exhaustively typed. */
export type GlyphHostEvent =
  | { readonly type: GlyphHostEventType.DELEGATION_CHANGED; readonly delegation: GlyphDelegation }
  | { readonly type: GlyphHostEventType.AGENT_MESSAGE_CHANGED; readonly message: GlyphAgentMessageDelivery }
  | {
      readonly type: GlyphHostEventType.CHAT_PEERS_CHANGED;
      readonly chatId: string;
      readonly peerIds: readonly string[];
    }
  | {
      readonly type: GlyphHostEventType.SKILL_MANAGEMENT_CHANGED;
      readonly targets: readonly GlyphSkillTarget[];
      readonly message?: string;
      readonly preview?: GlyphSkillPreview;
    }
  | { readonly type: GlyphHostEventType.SKILL_REFERENCE_RESOLVED; readonly lookupId: string; readonly skillId?: string }
  | { readonly type: GlyphHostEventType.SKILLS_CHANGED; readonly skills: readonly GlyphSkill[] }
  | {
      readonly type: GlyphHostEventType.ATTACHMENT_RESOURCE_RESOLVED;
      readonly lookupId: string;
      readonly listing?: GlyphFolderListing;
    }
  | { readonly type: GlyphHostEventType.RULE_REFERENCE_RESOLVED; readonly lookupId: string; readonly ruleId?: string }
  | {
      readonly type: GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED;
      readonly sources: readonly GlyphInstructionSource[];
    }
  | { readonly type: GlyphHostEventType.AGENT_REVIEW_CHANGED; readonly review: AgentReview }
  | { readonly type: GlyphHostEventType.SHELL_SESSIONS; readonly shells: readonly GlyphBackgroundShell[] }
  | {
      readonly type: GlyphHostEventType.CHAT_RESTORED;
      readonly chatId: string;
      readonly runs: readonly GlyphRunProjection[];
      readonly draft: {
        readonly text: string;
        /** The original path locates a badge in the saved text when an upgraded root has a new routing ID. */
        readonly attachments: readonly (GlyphContextAttachment & { readonly previousPath?: string })[];
        readonly options?: GlyphTurnOptions;
      };
    }
  | { readonly type: GlyphHostEventType.PROPOSAL_PREVIEW; readonly preview: GlyphProposalFilePreview }
  | GlyphCommandResultHostEvent
  | { readonly type: GlyphHostEventType.INITIAL_STATE; readonly state: GlyphDesktopSnapshot }
  | { readonly type: GlyphHostEventType.ACCOUNT_CHANGED; readonly account: GlyphAccountSummary }
  | {
      readonly type: GlyphHostEventType.ACCOUNT_MODELS;
      readonly lookupId: string;
      readonly models: readonly GlyphModelSummary[];
    }
  | { readonly type: GlyphHostEventType.CHAT_UPDATED; readonly chat: GlyphChatSummary; readonly creationId?: string }
  | {
      readonly type: GlyphHostEventType.RESPONSE_DELTA;
      readonly chatId: string;
      readonly runId: string;
      readonly delta: GlyphResponseDelta;
    }
  | {
      readonly type: GlyphHostEventType.TOOL_ACTIVITY;
      readonly chatId: string;
      readonly runId: string;
      readonly activity: GlyphToolActivity;
    }
  | {
      readonly type: GlyphHostEventType.PROPOSAL_CHANGED;
      readonly chatId: string;
      readonly proposal: GlyphProposalSummary;
    }
  | {
      readonly type: GlyphHostEventType.QUESTION;
      readonly chatId: string;
      readonly runId: string;
      readonly question: GlyphQuestionRequest;
    }
  | {
      readonly type: GlyphHostEventType.APPROVAL;
      readonly chatId: string;
      readonly runId: string;
      readonly approval: GlyphApprovalRequest;
    }
  | { readonly type: GlyphHostEventType.USAGE; readonly chatId: string; readonly usage: GlyphUsage }
  | { readonly type: GlyphHostEventType.RUN_STATE; readonly run: GlyphRunProjection }
  | {
      readonly type: GlyphHostEventType.HOST_STATUS;
      readonly status: GlyphHostStatus;
      readonly message?: string;
    }
  | GlyphErrorHostEvent;
