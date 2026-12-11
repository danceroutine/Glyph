import type { ProviderSubagentModelPreference } from '#src/chat/SubagentModelPreference.js';
import type { GlyphSkillDraft, GlyphSkillSource } from './events/GlyphSkillManagement.ts';
import type { AgentReviewInput, AgentReviewModel } from '#src/reviewing/AgentReview.js';
import { AgentModeID } from '#src/chat/AgentMode.js';
import type { GlyphModeSwapPolicy } from './events/GlyphModeSwap.ts';
import type { GlyphPlanRecord } from './events/GlyphPlanRecord.ts';
import type { GlyphTurnOptions } from './events/GlyphAnnotation.ts';
import type { GlyphApprovalDecision } from './GlyphApprovalDecision.ts';
import type { GlyphWorkspaceRoot } from './connection/GlyphWorkspaceRoot.ts';
import type { GlyphAttachmentResource, GlyphContextAttachment } from './connection/GlyphContextAttachment.ts';

/** Discriminants for commands sent from the workbench to the utility host. */
export enum GlyphWorkbenchCommandType {
  ATTACH_WORKSPACE = 'attach_workspace',
  UPDATE_SUBAGENT_PREFERENCES = 'update_subagent_preferences',
  LIST_CHATS = 'list_chats',
  CREATE_CHAT = 'create_chat',
  OPEN_CHAT = 'open_chat',
  BRANCH_CHAT = 'branch_chat',
  RESTORE_CHECKPOINT = 'restore_checkpoint',
  SELECT_ACCOUNT = 'select_account',
  LIST_ACCOUNT_MODELS = 'list_account_models',
  SIGN_IN_ACCOUNT = 'sign_in_account',
  SIGN_OUT_ACCOUNT = 'sign_out_account',
  CANCEL_ACCOUNT_SIGN_IN = 'cancel_account_sign_in',
  SELECT_MODEL = 'select_model',
  START_AGENT_REVIEW = 'start_agent_review',
  CANCEL_AGENT_REVIEW = 'cancel_agent_review',
  DISMISS_AGENT_REVIEW_FINDING = 'dismiss_agent_review_finding',
  PREVIEW_SKILL = 'preview_skill',
  APPLY_SKILL = 'apply_skill',
  DISCARD_SKILL_PREVIEW = 'discard_skill_preview',
  SET_SKILL_ENABLED = 'set_skill_enabled',
  CREATE_USER_RULE = 'create_user_rule',
  SET_USER_RULE_ENABLED = 'set_user_rule_enabled',
  DELETE_USER_RULE = 'delete_user_rule',
  SEND = 'send',
  STEER = 'steer',
  UPDATE_PLAN = 'update_plan',
  LINK_PLAN = 'link_plan',
  SET_PLAN_TODO = 'set_plan_todo',
  STOP_PLAN_BUILD = 'stop_plan_build',
  SET_CHAT_MODE = 'set_chat_mode',
  CREATE_GOAL = 'create_goal',
  PAUSE_GOAL = 'pause_goal',
  RESUME_GOAL = 'resume_goal',
  CLEAR_GOAL = 'clear_goal',
  CONTINUE_GOAL = 'continue_goal',
  CANCEL_RUN = 'cancel_run',
  STOP_DELEGATION = 'stop_delegation',
  AUTHORIZE_CHAT_PEERS = 'authorize_chat_peers',
  ANSWER_QUESTION = 'answer_question',
  DECIDE_APPROVAL = 'decide_approval',
  READ_PROPOSAL_FILE = 'read_proposal_file',
  ACCEPT_PROPOSAL_ITEM = 'accept_proposal_item',
  REJECT_PROPOSAL_ITEM = 'reject_proposal_item',
  WRITE_SHELL_INPUT = 'write_shell_input',
  STOP_SHELL_SESSION = 'stop_shell_session',
  RESOLVE_SKILL_REFERENCE = 'resolve_skill_reference',
  RESOLVE_ATTACHMENT_RESOURCE = 'resolve_attachment_resource',
  RESOLVE_RULE_REFERENCE = 'resolve_rule_reference',
  REFRESH_CONTEXT_CATALOGS = 'refresh_context_catalogs',
  REQUEST_SNAPSHOT = 'request_snapshot',
  DETACH = 'detach',
}

/**
 * Closed command union. Each member remains plain data so it can be transferred
 * through MessagePort without coupling either process to the other's classes.
 */
export type GlyphWorkbenchCommand =
  | (GlyphSubagentPreferences & { readonly type: GlyphWorkbenchCommandType.UPDATE_SUBAGENT_PREFERENCES })
  | {
      readonly type: GlyphWorkbenchCommandType.LIST_ACCOUNT_MODELS;
      readonly lookupId: string;
      readonly accountProvider: string;
      readonly accountId: string;
    }
  | {
      readonly type: GlyphWorkbenchCommandType.STOP_DELEGATION;
      readonly chatId: string;
      readonly delegationId: string;
    }
  | {
      readonly type: GlyphWorkbenchCommandType.AUTHORIZE_CHAT_PEERS;
      readonly chatId: string;
      readonly peerIds: readonly string[];
    }
  | {
      readonly type: GlyphWorkbenchCommandType.RESOLVE_SKILL_REFERENCE;
      readonly lookupId: string;
      readonly skillId: string;
      readonly manifestUri?: string;
    }
  | {
      readonly type: GlyphWorkbenchCommandType.RESOLVE_ATTACHMENT_RESOURCE;
      readonly lookupId: string;
      readonly resource: GlyphAttachmentResource;
    }
  | {
      readonly type: GlyphWorkbenchCommandType.RESOLVE_RULE_REFERENCE;
      readonly lookupId: string;
      readonly ruleId: string;
    }
  | { readonly type: GlyphWorkbenchCommandType.REFRESH_CONTEXT_CATALOGS }
  | {
      readonly type: GlyphWorkbenchCommandType.SIGN_IN_ACCOUNT;
      readonly account?: { readonly provider: string; readonly id: string };
    }
  | {
      readonly type: GlyphWorkbenchCommandType.SIGN_OUT_ACCOUNT;
      readonly account: { readonly provider: string; readonly id: string };
      /** Retry issuer revocation of captured credentials only. */
      readonly retry?: true;
    }
  | { readonly type: GlyphWorkbenchCommandType.CANCEL_ACCOUNT_SIGN_IN }
  | {
      readonly type: GlyphWorkbenchCommandType.PREVIEW_SKILL;
      readonly targetId: string;
      readonly replaceId?: string;
      readonly draft?: GlyphSkillDraft;
      readonly source?: GlyphSkillSource;
      readonly removeId?: string;
    }
  | {
      readonly type: GlyphWorkbenchCommandType.APPLY_SKILL | GlyphWorkbenchCommandType.DISCARD_SKILL_PREVIEW;
      readonly previewId: string;
    }
  | { readonly type: GlyphWorkbenchCommandType.SET_SKILL_ENABLED; readonly skillId: string; readonly enabled: boolean }
  | {
      readonly type: GlyphWorkbenchCommandType.CREATE_USER_RULE;
      readonly name: string;
      readonly activation: 'always' | 'file_pattern' | 'model' | 'manual';
      readonly condition?: string;
    }
  | {
      readonly type: GlyphWorkbenchCommandType.SET_USER_RULE_ENABLED;
      readonly path: string;
      readonly expectedRevision: string;
      readonly enabled: boolean;
    }
  | {
      readonly type: GlyphWorkbenchCommandType.DELETE_USER_RULE;
      readonly path: string;
      readonly expectedRevision: string;
    }
  | {
      readonly type: GlyphWorkbenchCommandType.START_AGENT_REVIEW;
      readonly review: AgentReviewInput;
      readonly model: AgentReviewModel;
    }
  | { readonly type: GlyphWorkbenchCommandType.CANCEL_AGENT_REVIEW; readonly reviewId: string }
  | {
      readonly type: GlyphWorkbenchCommandType.DISMISS_AGENT_REVIEW_FINDING;
      readonly reviewId: string;
      readonly findingId: string;
    }
  | BranchChatCommand
  | RestoreCheckpointCommand
  | SetChatModeCommand
  | CreateGoalCommand
  | GoalCommand
  | AttachWorkspaceCommand
  | ListChatsCommand
  | CreateChatCommand
  | LinkPlanCommand
  | UpdatePlanCommand
  | SetPlanTodoCommand
  | StopPlanBuildCommand
  | OpenChatCommand
  | SelectAccountCommand
  | SelectModelCommand
  | SteerCommand
  | SendCommand
  | CancelRunCommand
  | AnswerQuestionCommand
  | DecideApprovalCommand
  | ReadProposalFileCommand
  | AcceptProposalItemCommand
  | RejectProposalItemCommand
  | StopShellSessionCommand
  | WriteShellInputCommand
  | RequestSnapshotCommand
  | DetachCommand;

type BranchChatCommand = {
  readonly type: GlyphWorkbenchCommandType.BRANCH_CHAT;
  readonly chatId: string;
  readonly turnId: string;
  readonly creationId: string;
};

type RestoreCheckpointCommand = {
  readonly type: GlyphWorkbenchCommandType.RESTORE_CHECKPOINT;
  readonly chatId: string;
  readonly turnId: string;
};

type SetChatModeCommand = {
  readonly type: GlyphWorkbenchCommandType.SET_CHAT_MODE;
  readonly chatId: string;
  readonly mode: AgentModeID;
};

type CreateGoalCommand = {
  readonly type: GlyphWorkbenchCommandType.CREATE_GOAL;
  readonly chatId: string;
  readonly objective: string;
};

type GoalCommand = {
  readonly type:
    | GlyphWorkbenchCommandType.PAUSE_GOAL
    | GlyphWorkbenchCommandType.RESUME_GOAL
    | GlyphWorkbenchCommandType.CLEAR_GOAL
    | GlyphWorkbenchCommandType.CONTINUE_GOAL;
  readonly chatId: string;
  readonly goalId: string;
};

/** Profile preferences supplied by the owning window. */
export interface GlyphSubagentPreferences {
  readonly maxLiveSubagents?: number;
  readonly subagentModels?: readonly ProviderSubagentModelPreference[];
}

type AttachWorkspaceCommand = GlyphSubagentPreferences & {
  readonly type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE;
  readonly roots: readonly GlyphWorkspaceRoot[];
  readonly trusted: boolean;
  readonly resumeHostGeneration?: string;
  readonly resumeAfterSequence?: number;
};

type ListChatsCommand = {
  readonly type: GlyphWorkbenchCommandType.LIST_CHATS;
  readonly accountProvider?: string;
  readonly accountId?: string;
};

type CreateChatCommand = {
  readonly type: GlyphWorkbenchCommandType.CREATE_CHAT;
  readonly creationId?: string;
  readonly accountProvider: string;
  readonly accountId: string;
  readonly model: string;
};

type LinkPlanCommand = {
  readonly type: GlyphWorkbenchCommandType.LINK_PLAN;
  readonly chatId: string;
  readonly planId: string;
  readonly targetChatId: string;
  readonly role: 'Builder' | 'Reviewer';
};

type UpdatePlanCommand = {
  readonly type: GlyphWorkbenchCommandType.UPDATE_PLAN;
  readonly chatId: string;
  readonly plan: GlyphPlanRecord;
};

type SetPlanTodoCommand = {
  readonly type: GlyphWorkbenchCommandType.SET_PLAN_TODO;
  readonly chatId: string;
  readonly planId: string;
  readonly todoId: string;
  readonly completed: boolean;
};

type StopPlanBuildCommand = {
  readonly type: GlyphWorkbenchCommandType.STOP_PLAN_BUILD;
  readonly chatId: string;
  readonly planId: string;
};

type OpenChatCommand = { readonly type: GlyphWorkbenchCommandType.OPEN_CHAT; readonly chatId: string };

type SelectAccountCommand = {
  readonly type: GlyphWorkbenchCommandType.SELECT_ACCOUNT;
  readonly accountProvider: string;
  readonly accountId: string;
};

type SelectModelCommand = { readonly type: GlyphWorkbenchCommandType.SELECT_MODEL; readonly model: string };

type SendCommand = {
  readonly type: GlyphWorkbenchCommandType.SEND;
  readonly modeSwapPolicy?: GlyphModeSwapPolicy;
  readonly chatId: string;
  readonly runId: string;
  readonly text: string;
  /** Identifies prompts composed by a workbench action rather than written in chat. */
  readonly promptOrigin?: 'workbench_action';
  readonly attachments: readonly GlyphContextAttachment[];
  readonly options?: GlyphTurnOptions;
};

type CancelRunCommand = {
  readonly type: GlyphWorkbenchCommandType.CANCEL_RUN;
  readonly chatId: string;
  readonly runId: string;
};

type AnswerQuestionCommand = {
  readonly type: GlyphWorkbenchCommandType.ANSWER_QUESTION;
  readonly chatId: string;
  readonly runId: string;
  readonly questionId: string;
  readonly answer: unknown;
};

type DecideApprovalCommand = {
  readonly type: GlyphWorkbenchCommandType.DECIDE_APPROVAL;
  readonly chatId: string;
  readonly runId: string;
  readonly approvalId: string;
  readonly decision: GlyphApprovalDecision;
};

type ReadProposalFileCommand = {
  readonly type: GlyphWorkbenchCommandType.READ_PROPOSAL_FILE;
  readonly chatId: string;
  readonly proposalId: string;
  readonly fileId: string;
};

type AcceptProposalItemCommand = {
  readonly type: GlyphWorkbenchCommandType.ACCEPT_PROPOSAL_ITEM;
  readonly chatId: string;
  readonly proposalId: string;
  readonly itemId: string;
};

type RejectProposalItemCommand = {
  readonly type: GlyphWorkbenchCommandType.REJECT_PROPOSAL_ITEM;
  readonly comment?: string;
  readonly chatId: string;
  readonly proposalId: string;
  readonly itemId: string;
};

type StopShellSessionCommand = {
  readonly type: GlyphWorkbenchCommandType.STOP_SHELL_SESSION;
  readonly chatId: string;
  readonly sessionId: string;
};

type WriteShellInputCommand = {
  readonly type: GlyphWorkbenchCommandType.WRITE_SHELL_INPUT;
  readonly chatId: string;
  readonly sessionId: string;
  readonly input: string;
  readonly appendNewline: boolean;
};

type RequestSnapshotCommand = {
  readonly type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT;
  readonly afterSequence: number;
};

type DetachCommand = { readonly type: GlyphWorkbenchCommandType.DETACH };

type SteerCommand = {
  readonly type: GlyphWorkbenchCommandType.STEER;
  readonly chatId: string;
  readonly runId: string;
  readonly messageId: string;
  readonly text: string;
  readonly promptOrigin?: 'workbench_action';
  readonly attachments: readonly GlyphContextAttachment[];
  readonly options?: GlyphTurnOptions;
};
