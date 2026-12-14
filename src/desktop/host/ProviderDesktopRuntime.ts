import { toGlyphPlanBuildLead } from '#src/desktop/workbench/GlyphPlanPrompt.js';
import type { SubagentModelPreference } from '#src/chat/SubagentModelPreference.js';
import { randomUUID } from 'node:crypto';
import { AgentCollaboration, isLiveDelegation } from '#src/chat/delegation/AgentCollaboration.js';
import { SubagentModelRequest } from '#src/chat/delegation/SubagentModelRequest.js';
import type { CollaborationActions, DelegationRequest } from '#src/chat/delegation/DelegationTools.js';
import type { ToolExecutionContext } from '#src/tools/ToolExecutionContext.js';
import type { GlyphAgentMessageDelivery, GlyphDelegation } from '#src/desktop/protocol/events/GlyphDelegation.js';
import { rebindFolderAttachmentText } from '#src/desktop/workbench/formatFolderContextOutline.js';
import { contentRevision } from '#src/desktop/workspace/EditorWorkspaceTextStore.js';
import { WorkspaceDisclosure } from '#src/workspace/WorkspaceDisclosure.js';
import { z } from 'zod';
import { SkillPackageDraft } from '#src/skills/SkillPackageDraft.js';
import { skillPackageSourceSchema, type SkillPackageSourceReader } from '#src/skills/SkillPackageSource.js';
import type { SkillPackageManager } from '#src/skills/SkillPackageManager.js';
import type { SkillPreview } from '#src/skills/SkillLifecycle.js';
import { matchesSkillManifest } from '#src/skills/matchesSkillManifest.js';
import type { TurnContextSnapshot } from '#src/context/turns/TurnContextEnvelope.js';
import type { SkillCatalog } from '#src/skills/SkillCatalog.js';
import { Deferred } from '#src/shared/Deferred.js';
import { resolveInstructionId } from '#src/instructions/resolveInstructionId.js';
import { isReviewItemPending } from '#src/editing/reviews/isReviewItemPending.js';
import type { AgentReviewService } from '#src/reviewing/AgentReviewService.js';
import type { ShellWakeEvent } from '#src/shell/ShellWakeEvent.js';
import type { ShellSessionSnapshot } from '#src/shell/ShellSessionSnapshot.js';
import type { ChatContextEvent } from '#src/chat/ChatContextEvent.js';
import type { DesktopAttachmentAccess } from './DesktopAttachmentAccess.ts';
import type { GlyphContextAttachment } from '#src/desktop/protocol/connection/GlyphContextAttachment.js';
import type { ContextAttachment } from '#src/context/attachments/ContextAttachment.js';
import { ChatSteeringQueue } from '#src/chat/ChatSteeringQueue.js';
import { AgentModeID } from '#src/chat/AgentMode.js';
import type { GlyphModeSwap } from '#src/desktop/protocol/events/GlyphModeSwap.js';
import { toToolActivityPreview } from '#src/chat/toToolActivityPreview.js';
import { QuestionAnswerType } from '#src/interaction/questions/QuestionAnswerType.js';
import { GlyphContextAttachmentKind } from '#src/desktop/protocol/connection/GlyphContextAttachment.js';
import type { ChatTurnOptions } from '#src/chat/ChatTurnOptions.js';
import { chatTurnOptionsSchema } from '#src/chat/ChatTurnOptionsSchema.js';
import type { ShellCommandSummary } from '#src/shell/ShellCommandSummary.js';
import { toShellCommandSummary } from '#src/shell/toShellCommandSummary.js';
import { ShellSessionStatus } from '#src/shell/ShellSessionStatus.js';
import type { GlyphService } from '#src/application/GlyphService.js';
import type { ChatAccount } from '#src/chat/ChatAccount.js';
import type { Model } from '#src/chat/Model.js';
import type { ChatResponsePart } from '#src/chat/ChatResponsePart.js';
import { ChatResponsePartType } from '#src/chat/ChatResponsePartType.js';
import type { ChatAuthorizationRequest } from '#src/chat/ChatAuthorizationRequest.js';
import { ToolActivityPhase } from '#src/chat/ToolActivityPhase.js';
import type { ChatSession } from '#src/chat/sessions/ChatSession.js';
import type { ShellSessionManager } from '#src/shell/ShellSessionManager.js';
import { ProtocolError } from '#src/errors/ProtocolError.js';
import { toGlyphProposalFilePreview } from './toGlyphProposalFilePreview.ts';
import { EditOperation } from '#src/editing/proposals/EditOperation.js';
import type { EditProposal } from '#src/editing/proposals/EditProposal.js';
import type { DesktopInteractionBroker } from './DesktopInteractionBroker.ts';
import type {
  GlyphDesktopWorkspaceRuntime,
  GlyphRuntimeCommand,
  GlyphRuntimeSnapshot,
} from './GlyphDesktopWorkspaceRuntime.ts';
import { GlyphWorkbenchCommandType } from '#src/desktop/protocol/GlyphWorkbenchCommand.js';
import { GlyphDesktopCommandError, GlyphDesktopErrorCode } from '#src/desktop/protocol/GlyphDesktopError.js';
import { GlyphHostEventType, type GlyphHostEvent } from '#src/desktop/protocol/events/GlyphHostEvent.js';
import { GlyphRunStatus, type GlyphRunProjection } from '#src/desktop/protocol/events/GlyphRunProjection.js';
import { GlyphResponseDeltaKind } from '#src/desktop/protocol/events/GlyphResponseDelta.js';
import { GlyphToolActivityStatus } from '#src/desktop/protocol/events/GlyphToolActivity.js';
import { GlyphProposalApplicability } from '#src/desktop/protocol/events/GlyphProposalFileSummary.js';
import type { GlyphProposalSummary } from '#src/desktop/protocol/events/GlyphProposalSummary.js';
import type { GlyphUsage } from '#src/desktop/protocol/events/GlyphUsage.js';
import { isEnumValue } from '#src/shared/validators/isEnumValue.js';
import { questionAnswersSchema } from '#src/interaction/questions/questionAnswersSchema.js';
import type { ChatGoal } from '#src/goals/ChatGoal.js';
import { GoalError } from '#src/goals/GoalError.js';
import { GoalPauseReason } from '#src/goals/GoalPauseReason.js';
import { GoalStatus } from '#src/goals/GoalStatus.js';
import type { GoalToolStatus } from '#src/goals/GoalToolRuntime.js';
import { Goal } from '#src/goals/Goal.js';
import type { AgentInstructionCatalog } from '#src/instructions/AgentInstructionCatalog.js';
import { AgentInstructionSourceKind, type AgentInstructionSource } from '#src/instructions/AgentInstructionSource.js';
import type { UserAgentRuleManager } from '#src/instructions/rules/UserAgentRuleManager.js';
import type { GlyphInstructionSource } from '#src/desktop/protocol/events/GlyphInstructionSource.js';

const AGENT_MESSAGE_RUN_PREFIX = 'agent-message:';
const DELEGATION_RESULT_RUN_PREFIX = 'delegation-result:';
const CHILD_TOOL_NAMESPACES = new Set(['project', 'rules', 'skills', 'interaction', 'todo', 'shell']);
const CHILD_FORBIDDEN_TOOLS = new Set([
  'interaction.request_mode_switch',
  'skills.propose_change',
  'skills.run_script',
]);
const CHILD_COMMANDS = new Set<GlyphWorkbenchCommandType>([
  GlyphWorkbenchCommandType.OPEN_CHAT,
  GlyphWorkbenchCommandType.ANSWER_QUESTION,
  GlyphWorkbenchCommandType.DECIDE_APPROVAL,
]);

const GOAL_CONTINUATION_TEXT = 'Continue working toward the active goal.';
const GOAL_CONTINUATION_RUN_PREFIX = 'goal-continuation:';

type DesktopRunProjection = GlyphRunProjection & { readonly userText: string };

type RunOutcome = 'completed' | 'cancelled' | 'failed';
type GoalChat = Parameters<GlyphService['createGoal']>[0];

const TOOL_ACTIVITY_PHASE_TO_GLYPH_TOOL_ACTIVITY_STATUS = {
  [ToolActivityPhase.STARTED]: GlyphToolActivityStatus.STARTED,
  [ToolActivityPhase.COMPLETED]: GlyphToolActivityStatus.COMPLETED,
  [ToolActivityPhase.FAILED]: GlyphToolActivityStatus.FAILED,
  [ToolActivityPhase.INTERRUPTED]: GlyphToolActivityStatus.INTERRUPTED,
} as const satisfies Record<ToolActivityPhase, GlyphToolActivityStatus>;

interface HostTurnContext {
  readonly context: ChatContextEvent;
  readonly delivery?: GlyphAgentMessageDelivery;
}

interface PendingHostEvent extends HostTurnContext {
  readonly chatId: string;
  readonly label: string;
}

interface ActiveRun {
  readonly userPrompt?: string;
  readonly admission?: Promise<void>;
  readonly steering: ChatSteeringQueue;
  readonly controller: AbortController;
  readonly completion: Promise<void>;
  readonly runId: string;
}

/** Adapts the existing application service to desktop commands without moving provider logic into Electron. */
export class ProviderDesktopRuntime implements GlyphDesktopWorkspaceRuntime {
  private readonly unsubscribeSkills: (() => void) | undefined;
  private skillPreviewRevision = 0;
  private skillManagementMessage: string | undefined;
  private skillPreview: SkillPreview | undefined;
  private connected = true;
  private readonly unsubscribeAgentReviews: (() => void) | undefined;
  private readonly collaboration: AgentCollaboration;
  private readonly pendingHostEvents = new Map<string, PendingHostEvent>();
  /** Failed checkpoints may retry on an owner command, never in the completion drain. */
  private readonly deferredHostEvents = new Set<string>();
  private readonly previousShells = new Map<string, ShellSessionSnapshot>();
  private readonly stoppingShells = new Set<string>();
  private readonly unsubscribeWakes: () => void;
  private readonly shellCalls = new Map<string, { readonly runId: string; readonly toolId: string }>();
  private readonly runs = new Map<string, DesktopRunProjection>();
  private readonly active = new Map<string, ActiveRun>();
  private readonly historyChanges = new Set<string>();
  private accountSignIn: AbortController | undefined;
  private readonly deferredGoals = new Map<string, string>();
  private readonly sessions = new Map<string, ChatSession>();
  private readonly proposals = new Map<string, GlyphProposalSummary>();
  private readonly usageByChat: Record<string, GlyphUsage> = {};
  private selectedAccount: ChatAccount | undefined;
  private models: readonly Model[] = [];
  private selectedModel: Model | undefined;
  private disposed = false;
  private disposal: Promise<void> | undefined;
  private discovery = new AbortController();
  private accountSelectionRevisionNumber = 0;
  private readonly commands = new Set<Promise<void>>();
  private readonly unsubscribeShells: () => void;
  private readonly unsubscribe: (() => void) | undefined;
  private readonly unsubscribeInstructions: (() => void) | undefined;
  private readonly unsubscribeAccounts: (() => void) | undefined;

  /** Model tools provide only task inputs. The active host turn supplies the sender and account. */
  readonly collaborationActions: CollaborationActions = {
    delegate: (context, input, signal) => this.delegate(context, input, signal),
    send: (context, chatId, text, signal) => this.sendAgentMessage(context, chatId, text, signal),
    discover: (context, signal) => this.discoverChats(context, signal),
    search: (context, input, signal) => this.searchSubagentTranscripts(context, input, signal),
  };

  constructor(
    private readonly options: {
      readonly glyph: GlyphService;
      readonly readSubagentModel?: (provider: string) => SubagentModelPreference | undefined;
      readonly authorizeAccount?: (request: ChatAuthorizationRequest, signal: AbortSignal) => Promise<void>;
      readonly onAccountsChanged?: (listener: (account: ChatAccount) => void) => () => void;
      readonly notifyAccountChanged?: (account: ChatAccount) => void;
      readonly releaseWorkspace?: () => void;
      readonly attachmentAccess: Pick<DesktopAttachmentAccess, 'admit' | 'resolve'>;
      readonly agentReviews?: AgentReviewService;
      readonly collaboration?: AgentCollaboration;
      readonly interactions: DesktopInteractionBroker;
      readonly shellSessions: Pick<
        ShellSessionManager,
        | 'close'
        | 'dispose'
        | 'writeInput'
        | 'allSessions'
        | 'onDidChange'
        | 'onDidWake'
        | 'takePendingWake'
        | 'peekPendingWake'
      >;
      readonly skills?: SkillCatalog;
      readonly refreshCatalogs?: (signal: AbortSignal) => Promise<void>;
      readonly restoreAttachmentPath?: (path: string, uri?: string) => string;
      readonly referenceResources?: (path: string) => NonNullable<GlyphInstructionSource['referenceResources']>;
      readonly instructionWatchRoots?: readonly string[];
      readonly skillManager?: SkillPackageManager;
      readonly skillSources?: SkillPackageSourceReader;
      readonly instructionCatalog?: Pick<AgentInstructionCatalog, 'sources' | 'refresh' | 'onDidChange'> &
        Partial<Pick<AgentInstructionCatalog, 'paths'>>;
      readonly userRules?: UserAgentRuleManager;
      readonly emit: (event: GlyphHostEvent) => void;
      readonly ownerWindowId: string;
      /** Restricted windows can read ordinary history without restoring privileged instruction or tool payloads. */
      readonly trusted?: boolean;
    },
  ) {
    this.collaboration = options.collaboration ?? new AgentCollaboration();
    if (options.trusted !== false) {
      for (const task of this.collaboration.delegations)
        if (task.mode === 'background' && task.settledAt && !task.resultDeliveredAt) this.queueDelegationResult(task);
    }
    this.unsubscribeAccounts = options.onAccountsChanged?.(account => {
      if (this.disposed) return;
      const selected = this.selectedAccount;
      if (
        selected?.provider === account.provider &&
        selected.id === account.id &&
        (!account.connected || !account.inferenceAccess)
      ) {
        this.accountSelectionRevisionNumber++;
        this.selectedAccount = undefined;
        this.models = [];
        this.selectedModel = undefined;
      }
      const { provider, id, label, connected, inferenceAccess } = account;
      this.publish({
        type: GlyphHostEventType.ACCOUNT_CHANGED,
        account: { provider, id, label, connected, inferenceAccess },
      });
    });
    this.unsubscribeSkills = options.skills?.onDidChange(() => {
      this.publish({ type: GlyphHostEventType.SKILLS_CHANGED, skills: options.skills!.skills });
    });
    this.unsubscribeAgentReviews = options.agentReviews?.onDidChange(review => {
      this.publish({ type: GlyphHostEventType.AGENT_REVIEW_CHANGED, review });
    });
    this.unsubscribeWakes = options.shellSessions.onDidWake(wake => {
      this.queueShellWake(wake);
    });
    this.unsubscribeShells = options.shellSessions.onDidChange(() => {
      this.syncShells();
    });
    this.unsubscribe = options.glyph.proposalReviews?.onDidChange(change => {
      for (const id of change.proposalIds) {
        const proposal = options.glyph.proposalReviews?.retainedReviews.find(review => review.id === id);
        const previous = this.proposals.get(id);
        const summary = this.proposalSummary(proposal, previous);
        if (!summary) continue;
        this.proposals.set(id, summary);
        this.publish({ type: GlyphHostEventType.PROPOSAL_CHANGED, chatId: summary.chatId ?? '', proposal: summary });
      }
    });
    this.unsubscribeInstructions = options.instructionCatalog?.onDidChange(sources => {
      this.publish({
        type: GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED,
        sources: toInstructionSources(sources, false, options.referenceResources, options.instructionCatalog?.paths),
      });
    });
  }

  resolveRuleReference(id: string): string | undefined {
    return resolveInstructionId(this.options.instructionCatalog?.sources ?? [], id)?.id;
  }

  resolveSkillReference(id: string, manifestUri?: string): string | undefined {
    const skill = this.options.skills?.resolveReference(id);
    if (manifestUri !== undefined && (!skill || !matchesSkillManifest(skill, manifestUri))) return undefined;
    return skill?.id;
  }

  /** Rebuild reconnect state from live reviews so missed notifications cannot leave stale decisions. */
  async snapshot(): Promise<GlyphRuntimeSnapshot> {
    const instructionSources = this.options.instructionCatalog
      ? await this.options.instructionCatalog.refresh()
      : undefined;
    const skills = this.options.skills ? await this.options.skills.refresh() : undefined;
    for (const proposal of this.options.glyph.proposalReviews?.retainedReviews ?? [])
      this.proposals.set(proposal.id, toProposal(proposal));
    const provider = this.options.glyph.providerPresentation;
    return {
      providers: [{ id: provider.id, name: provider.name }],
      ...(this.options.instructionWatchRoots ? { instructionWatchRoots: this.options.instructionWatchRoots } : {}),
      ...(skills ? { skills } : {}),
      ...(this.options.skillManager ? { skillTargets: this.options.skillManager.targets } : {}),
      ...(this.skillPreview && this.options.skillManager?.hasPreview(this.skillPreview.id)
        ? { skillPreview: this.skillPreview }
        : {}),
      ...(this.skillManagementMessage ? { skillManagementMessage: this.skillManagementMessage } : {}),
      agentReviews: this.options.agentReviews?.reviews ?? [],
      ...(this.options.instructionWatchRoots ? { instructionWatchRoots: this.options.instructionWatchRoots } : {}),
      ...(instructionSources
        ? {
            instructionSources: toInstructionSources(
              instructionSources,
              false,
              this.options.referenceResources,
              this.options.instructionCatalog?.paths,
            ),
          }
        : {}),
      ...(this.options.userRules?.directoryUri ? { userRulesDirectoryUri: this.options.userRules.directoryUri } : {}),
      accounts: this.options.glyph.accounts,
      models: this.models,
      chats: this.options.glyph.listChats(),
      delegations: this.collaboration.delegations,
      agentMessages: this.options.trusted === false ? [] : this.collaboration.messages,
      authorizedChatPeers: Object.fromEntries(
        this.options.glyph.listChats().map(chat => [chat.id, this.collaboration.selectedPeers(chat.id)]),
      ),
      runs: [...this.runs.values()],
      proposals: [...this.proposals.values()],
      shells: this.shellProjection(),
      usageByChat: { ...this.usageByChat },
      ...(this.selectedAccount
        ? { selectedAccount: { provider: this.selectedAccount.provider, id: this.selectedAccount.id } }
        : {}),
      ...(this.selectedModel ? { selectedModel: this.selectedModel.slug } : {}),
    };
  }

  /** Dispatch commands without holding the request acknowledgement open for an entire model turn. */
  handle(
    command: GlyphRuntimeCommand,
    context?: {
      readonly windowId?: string;
      readonly signal: AbortSignal;
      readonly emit?: (event: GlyphHostEvent) => void;
    },
  ): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('The workspace runtime has stopped.'));
    const ownerCommand =
      context?.windowId === undefined || context?.windowId === '' || context.windowId === this.options.ownerWindowId;
    if (ownerCommand) this.connected = true;
    const ownerSignal = this.discovery.signal;
    const signal = context ? AbortSignal.any([context.signal, ownerSignal]) : ownerSignal;
    const pending = this.dispatch(command, signal, context?.emit);
    this.commands.add(pending);
    void pending.then(
      () => {
        this.commands.delete(pending);
        this.drainHostEvents(ownerCommand);
      },
      () => {
        this.commands.delete(pending);
        this.drainHostEvents(ownerCommand);
      },
    );
    return pending;
  }

  /** Pending prompts are cancelled when their owning renderer disappears. */
  async connectionLost(windowId: string): Promise<void> {
    if (windowId !== this.options.ownerWindowId) return;
    this.connected = false;
    this.collaboration.revoke();
    for (const message of this.collaboration.messages)
      if (message.status === 'queued') this.setDelivery({ ...message, status: 'undelivered' });
    for (const [id, event] of this.pendingHostEvents)
      if (event.context.type === 'agent_message') this.pendingHostEvents.delete(id);
    const discovery = this.discovery;
    // A renderer reload can reuse this runtime. New commands get a fresh
    // discovery scope while in-flight requests retain the cancelled one.
    this.discovery = new AbortController();
    discovery.abort(new Error('Model discovery cancelled because the owning window disconnected.'));
    for (const run of this.active.values()) run.controller.abort(new Error('The owning window disconnected.'));
    await Promise.allSettled([...this.active.values()].map(run => run.completion));
  }

  /** Settle active operations before closing their shell and persistence dependencies. */
  dispose(): Promise<void> {
    return (this.disposal ??= this.stop().finally(this.options.releaseWorkspace));
  }

  /** Record pending decisions before delivery so reconnect snapshots cannot lose a waiting prompt. */
  publish(event: GlyphHostEvent): void {
    if (event.type === GlyphHostEventType.QUESTION || event.type === GlyphHostEventType.APPROVAL) {
      const run = this.runs.get(event.runId);
      if (run)
        this.runs.set(
          event.runId,
          event.type === GlyphHostEventType.QUESTION
            ? { ...run, question: event.question, status: GlyphRunStatus.WAITING_FOR_QUESTION }
            : {
                ...run,
                approval: event.approval,
                status: GlyphRunStatus.WAITING_FOR_APPROVAL,
                ...(event.approval.modeSwap ? { modeSwaps: [...(run.modeSwaps ?? []), event.approval.modeSwap] } : {}),
              },
        );
    }
    this.options.emit(event);
  }

  finishModeSwap(chatId: string, id: string, status: GlyphModeSwap['status']): void {
    const run = [...this.runs.values()].find(
      run => run.chatId === chatId && run.modeSwaps?.some(swap => swap.id === id) === true,
    );
    if (!run) return;
    const updated = { ...run, modeSwaps: run.modeSwaps!.map(swap => (swap.id === id ? { ...swap, status } : swap)) };
    if (updated.approval?.id === id) {
      const { approval: _approval, ...rest } = updated;
      this.setRun({ ...rest, status: GlyphRunStatus.STREAMING });
    } else this.setRun(updated);
  }

  async proposeGoal(chat: GoalChat, objective: string, signal: AbortSignal): Promise<ChatGoal | undefined> {
    const session = this.session(chat.id);
    const current = session.summary.goal;
    if (current && Goal.from(current).isOpen)
      throw new GoalError('This chat already has a goal. Ask the human to clear it before proposing another.');
    if (!(await this.options.interactions.presentGoalProposal(objective, signal))) return undefined;
    signal.throwIfAborted();
    const summary = await this.options.glyph.createGoal(chat, objective, signal);
    this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: summary });
    return summary.goal;
  }

  async updateGoalFromTool(chat: GoalChat, status: GoalToolStatus, signal?: AbortSignal): Promise<ChatGoal> {
    const runId = this.active.get(chat.id)?.runId ?? '';
    const now = new Date();
    const summary = await this.options.glyph.updateGoal(
      chat,
      goal => {
        if (status === GoalStatus.COMPLETE) return goal.complete(now);
        if (runId.startsWith(GOAL_CONTINUATION_RUN_PREFIX) || runId.startsWith('shell-event:'))
          throw new GoalError('Only the human can resume a paused goal. Ask them before resuming it.');
        return goal.resume(now);
      },
      signal,
    );
    this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: summary });
    return summary.goal!;
  }

  get attachmentAccess() {
    return this.options.attachmentAccess;
  }

  private restoredAttachment(attachment: ContextAttachment) {
    const path = this.options.restoreAttachmentPath?.(attachment.path, attachment.source?.uri) ?? attachment.path;
    const text =
      attachment.source?.kind === GlyphContextAttachmentKind.FOLDER
        ? rebindFolderAttachmentText(attachment.text, attachment.path, path)
        : attachment.text;
    return {
      kind:
        Object.values(GlyphContextAttachmentKind).find(kind => kind === attachment.source?.kind) ??
        (attachment.source?.range ? GlyphContextAttachmentKind.SELECTION : GlyphContextAttachmentKind.FILE),
      uri:
        attachment.source?.uri && attachment.source.uri !== attachment.path
          ? attachment.source.uri
          : (this.options.referenceResources?.(path).at(-1)?.uri ?? path),
      path,
      ...(path !== attachment.path && { previousPath: attachment.path }),
      text,
      contentRevision: text === attachment.text ? attachment.revision : contentRevision(text, false),
      sourceRevision: attachment.source?.revision ?? attachment.revision,
      sourceVersion: attachment.source?.version ?? 0,
      ...(attachment.source?.range ? { range: attachment.source.range } : {}),
      ...(attachment.source?.folderListing && { folderListing: attachment.source.folderListing }),
      ...(attachment.source?.projectFile && { projectFile: attachment.source.projectFile }),
      ...(attachment.source?.side ? { side: attachment.source.side } : {}),
    };
  }

  private restoredRuleOptions(options: ChatTurnOptions): ChatTurnOptions {
    if (!options.manualRuleIds?.length) return options;
    const ids = new Map(options.manualRuleIds.map(id => [id, this.resolveRuleReference(id) ?? id]));
    return {
      ...options,
      manualRuleIds: [...new Set(ids.values())],
      ...(options.referenceSpans
        ? {
            referenceSpans: options.referenceSpans.map(span =>
              span.kind === 'rule' && ids.has(span.sourceId) ? { ...span, sourceId: ids.get(span.sourceId)! } : span,
            ),
          }
        : {}),
    };
  }

  private restoredOptions(options: ChatTurnOptions): ChatTurnOptions {
    if (!options.skillIds?.length) return options;
    const ids = new Map(options.skillIds.map(id => [id, this.resolveSkillReference(id) ?? id]));
    return {
      ...options,
      skillIds: [...new Set(ids.values())],
      ...(options.referenceSpans
        ? {
            referenceSpans: options.referenceSpans.map(span =>
              span.kind === 'skill' && ids.has(span.sourceId) ? { ...span, sourceId: ids.get(span.sourceId)! } : span,
            ),
          }
        : {}),
    };
  }

  private async dispatch(
    command: GlyphRuntimeCommand,
    commandSignal: AbortSignal,
    reply?: (event: GlyphHostEvent) => void,
  ): Promise<void> {
    commandSignal.throwIfAborted();
    if (this.disposed) throw new Error('The workspace runtime has stopped.');
    const glyph = this.options.glyph;
    if ('chatId' in command && this.collaboration.child(command.chatId) && !CHILD_COMMANDS.has(command.type))
      throw new ProtocolError('Sub-agent transcripts are read-only. Manage the task from its parent.');
    switch (command.type) {
      case GlyphWorkbenchCommandType.AUTHORIZE_CHAT_PEERS:
        this.authorizeChatPeers(command.chatId, command.peerIds);
        return;
      case GlyphWorkbenchCommandType.STOP_DELEGATION: {
        const delegation = this.collaboration.get(command.delegationId);
        if (!delegation || delegation.parentChatId !== command.chatId)
          throw new ProtocolError('This task does not belong to the selected chat.');
        if (isLiveDelegation(delegation)) {
          this.setDelegation({ ...delegation, status: 'stopping' });
          this.active.get(delegation.childChatId)?.controller.abort(new Error('Sub-agent stopped.'));
        }
        return;
      }
      case GlyphWorkbenchCommandType.REFRESH_CONTEXT_CATALOGS:
        await this.options.refreshCatalogs?.(commandSignal);
        return;
      case GlyphWorkbenchCommandType.PREVIEW_SKILL: {
        const manager = this.options.skillManager;
        if (!manager) throw new Error('Skill management requires a trusted workspace.');
        const revision = ++this.skillPreviewRevision;
        const previous = this.skillPreview;
        let preview: SkillPreview;
        this.skillManagementMessage = undefined;
        if (command.removeId) preview = await manager.prepareRemoval(command.removeId, commandSignal);
        else {
          const draft = command.draft
            ? new SkillPackageDraft(command.draft)
            : command.source && this.options.skillSources
              ? await this.options.skillSources.read(skillPackageSourceSchema.parse(command.source), commandSignal)
              : undefined;
          if (!draft) throw new Error('Choose a skill package or draft.');
          commandSignal.throwIfAborted();
          preview = await manager.prepare(command.targetId, draft, command.replaceId, commandSignal);
        }
        if (commandSignal.aborted || this.disposed || revision !== this.skillPreviewRevision) {
          manager.discard(preview.id);
          commandSignal.throwIfAborted();
          throw new Error('A newer skill preview replaced this request.');
        }
        if (previous) manager.discard(previous.id);
        this.skillPreview = preview;
        this.publish({
          type: GlyphHostEventType.SKILL_MANAGEMENT_CHANGED,
          targets: manager.targets,
          preview: this.skillPreview,
        });
        return;
      }
      case GlyphWorkbenchCommandType.APPLY_SKILL:
      case GlyphWorkbenchCommandType.DISCARD_SKILL_PREVIEW: {
        const manager = this.options.skillManager;
        if (!manager || this.skillPreview?.id !== command.previewId) throw new Error('Skill preview expired.');
        let message: string | undefined;
        try {
          if (command.type === GlyphWorkbenchCommandType.APPLY_SKILL)
            message = (await manager.apply(command.previewId, commandSignal)).refreshError;
          manager.discard(command.previewId);
        } catch (error) {
          message = error instanceof Error ? error.message : 'Skill change failed. Preview the change again.';
          throw error;
        } finally {
          // Completion belongs to this token; an overlapping preview can already own the Settings panel.
          if (this.skillPreview?.id === command.previewId && !manager.hasPreview(command.previewId)) {
            this.skillPreview = undefined;
            this.skillManagementMessage = message;
            this.publish({
              type: GlyphHostEventType.SKILL_MANAGEMENT_CHANGED,
              targets: manager.targets,
              ...(message ? { message } : {}),
            });
          }
        }
        return;
      }
      case GlyphWorkbenchCommandType.SET_SKILL_ENABLED:
        if (!this.options.skillManager) throw new Error('Skill management requires a trusted workspace.');
        await this.options.skillManager.setEnabled(command.skillId, z.boolean().parse(command.enabled), commandSignal);
        return;

      case GlyphWorkbenchCommandType.CREATE_USER_RULE:
        if (!this.options.userRules) throw new Error('User rules are unavailable.');
        await this.options.userRules.create(commandSignal, command.name, command.activation, command.condition);
        return;
      case GlyphWorkbenchCommandType.SET_USER_RULE_ENABLED:
        if (!this.options.userRules) throw new Error('User rules are unavailable.');
        await this.options.userRules.setEnabled(commandSignal, command.path, command.expectedRevision, command.enabled);
        return;
      case GlyphWorkbenchCommandType.DELETE_USER_RULE:
        if (!this.options.userRules) throw new Error('User rules are unavailable.');
        await this.options.userRules.remove(commandSignal, command.path, command.expectedRevision);
        return;
      case GlyphWorkbenchCommandType.START_AGENT_REVIEW: {
        if (!this.options.agentReviews) throw new Error('Agent review is unavailable.');
        const account = this.account(command.model.accountProvider, command.model.accountId);
        if (!glyph.hasInferenceAccess(account)) throw new Error('The selected account cannot run reviews.');
        const models = await glyph.listModels(account, commandSignal);
        if (!models.some(model => model.slug === command.model.model))
          throw new Error('The selected review model is unavailable.');
        const disclosure = new WorkspaceDisclosure();
        await this.options.attachmentAccess.admit(
          command.review.files.map(file => ({
            kind: GlyphContextAttachmentKind.DIFF,
            uri: file.uri,
            path: file.path,
            text: file.contextText,
            contentRevision: file.revision,
            projectFile: true,
          })),
          commandSignal,
          disclosure,
        );
        commandSignal.throwIfAborted();
        await this.options.agentReviews.start(command.review, command.model, commandSignal, disclosure);
        return;
      }
      case GlyphWorkbenchCommandType.CANCEL_AGENT_REVIEW:
        if (!this.options.agentReviews) throw new Error('Agent review is unavailable.');
        await this.options.agentReviews.cancel(command.reviewId);
        return;
      case GlyphWorkbenchCommandType.DISMISS_AGENT_REVIEW_FINDING:
        if (!this.options.agentReviews) throw new Error('Agent review is unavailable.');
        await this.options.agentReviews.dismiss(command.reviewId, command.findingId);
        return;

      case GlyphWorkbenchCommandType.SIGN_IN_ACCOUNT: {
        const existing = command.account === undefined ? undefined : this.savedAccount(command.account);
        await this.signInAccount(existing, commandSignal);
        return;
      }
      case GlyphWorkbenchCommandType.SIGN_OUT_ACCOUNT: {
        const account = this.savedAccount(command.account);
        commandSignal.throwIfAborted();
        if (command.retry === true) {
          try {
            if (await glyph.retryRevocation(account)) return;
            throw new Error('The provider could not confirm revocation of the previous session.');
          } catch (error) {
            if (glyph.hasPendingRevocation(account)) throw this.accountRevocationError(error);
            throw error;
          }
        }
        if (this.accountSignIn) throw new Error('Finish signing in before signing out an account.');
        if (!account.connected && !glyph.hasPendingRevocation(account)) return;
        this.accountSelectionRevisionNumber++;
        if (this.selectedAccount?.provider === account.provider && this.selectedAccount.id === account.id) {
          this.selectedAccount = undefined;
          this.models = [];
          this.selectedModel = undefined;
        }
        const wasConnected = account.connected;
        try {
          if (!(await glyph.logout(account)))
            throw new Error('The provider could not confirm revocation of the previous session.');
        } catch (error) {
          if (glyph.hasPendingRevocation(account)) throw this.accountRevocationError(error);
          throw error;
        } finally {
          if (wasConnected) {
            const signedOut = glyph.accounts.find(
              candidate => candidate.provider === account.provider && candidate.id === account.id,
            );
            if (signedOut?.connected === false) this.options.notifyAccountChanged?.(signedOut);
          }
        }
        return;
      }
      case GlyphWorkbenchCommandType.CANCEL_ACCOUNT_SIGN_IN:
        this.accountSignIn?.abort(new Error('Sign-in cancelled.'));
        return;
      case GlyphWorkbenchCommandType.LIST_ACCOUNT_MODELS: {
        const account = this.account(command.accountProvider, command.accountId);
        const models = await glyph.listModels(account, commandSignal);
        commandSignal.throwIfAborted();
        this.account(account.provider, account.id);
        reply?.({ type: GlyphHostEventType.ACCOUNT_MODELS, lookupId: command.lookupId, models });
        return;
      }
      case GlyphWorkbenchCommandType.SELECT_ACCOUNT: {
        const selection = ++this.accountSelectionRevisionNumber;
        const account = this.account(command.accountProvider, command.accountId);
        const signal = commandSignal;
        const models = await glyph.listModels(account, signal);
        signal.throwIfAborted();
        // During the await, the user may have selected again, so we need to check the revision number again
        if (selection !== this.accountSelectionRevisionNumber) return;
        this.selectedAccount = account;
        this.models = models;
        this.selectedModel = models[0];
        return;
      }
      case GlyphWorkbenchCommandType.SELECT_MODEL: {
        const model = this.models.find(model => model.slug === command.model);
        if (!model) throw new Error('Select an available model for the current account.');
        this.selectedModel = model;
        return;
      }
      case GlyphWorkbenchCommandType.LIST_CHATS: {
        const account =
          command.accountProvider !== undefined &&
          command.accountProvider !== '' &&
          command.accountId !== undefined &&
          command.accountId !== ''
            ? this.account(command.accountProvider, command.accountId)
            : undefined;
        for (const chat of glyph.listChats(account)) this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat });
        return;
      }
      case GlyphWorkbenchCommandType.CREATE_CHAT: {
        const account = this.account(command.accountProvider, command.accountId);
        const signal = this.discovery.signal;
        const models = await glyph.listModels(account, signal);
        signal.throwIfAborted();
        const model = models.find(value => value.slug === command.model);
        if (!model) throw new Error('The selected model is unavailable.');
        this.selectedAccount = account;
        this.models = models;
        this.selectedModel = model;
        const session = await glyph.createChat(account, model);
        // An admitted checkpoint must settle, but its departed renderer should
        // not receive a late chat-selection event from the completed command.
        signal.throwIfAborted();
        this.sessions.set(session.id, session);
        this.publish({
          type: GlyphHostEventType.CHAT_UPDATED,
          chat: session.summary,
          ...(command.creationId !== undefined && command.creationId !== '' ? { creationId: command.creationId } : {}),
        });
        return;
      }
      case GlyphWorkbenchCommandType.BRANCH_CHAT:
      case GlyphWorkbenchCommandType.RESTORE_CHECKPOINT: {
        const source = this.session(command.chatId);
        if (this.active.has(source.id) || this.historyChanges.has(source.id))
          throw new ProtocolError('Wait for this chat to finish before changing its history.');
        this.historyChanges.add(source.id);
        try {
          if (command.type === GlyphWorkbenchCommandType.BRANCH_CHAT) {
            const account = this.account(source.summary.accountProvider, source.summary.accountId);
            const fork = await glyph.branchChat(source.id, command.turnId, account);
            this.sessions.set(fork.id, fork);
            this.seedHistory(fork);
            this.publishUsage(fork);
            this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: fork.summary, creationId: command.creationId });
          } else {
            const { turn } = await source.historyAt(command.turnId);
            await source.restoreCheckpoint(command.turnId);
            for (const [id, run] of this.runs) if (run.chatId === source.id) this.runs.delete(id);
            this.seedHistory(source);
            this.publish({
              type: GlyphHostEventType.CHAT_RESTORED,
              chatId: source.id,
              runs: [...this.runs.values()].filter(run => run.chatId === source.id),
              draft: {
                text: turn.userText,
                ...(turn.options ? { options: this.restoredOptions(this.restoredRuleOptions(turn.options)) } : {}),
                attachments: (turn.attachments ?? []).map(attachment => this.restoredAttachment(attachment)),
              },
            });
            this.publishUsage(source);
            this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: source.summary });
          }
        } finally {
          this.historyChanges.delete(source.id);
        }
        return;
      }
      case GlyphWorkbenchCommandType.OPEN_CHAT: {
        const session = this.session(command.chatId);
        this.publishUsage(session);
        // Durable history seeds an empty projection only; replay must not duplicate live turns.
        if (!this.active.has(session.id) && ![...this.runs.values()].some(run => run.chatId === session.id)) {
          this.seedHistory(session);
        }
        this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: session.summary });
        return;
      }
      case GlyphWorkbenchCommandType.SET_CHAT_MODE: {
        this.session(command.chatId);
        const chat = await glyph.setChatMode(command.chatId, command.mode);
        this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat });
        return;
      }
      case GlyphWorkbenchCommandType.LINK_PLAN: {
        const source = this.session(command.chatId);
        if (this.collaboration.child(command.targetChatId))
          throw new ProtocolError('Select an independent build chat.');
        const target = this.session(command.targetChatId);
        const plan = source.summary.plans?.findLast(value => value.id === command.planId);
        if (!plan) throw new ProtocolError('The plan is unavailable.');
        const summary = await glyph.linkPlan(command.chatId, command.planId, command.targetChatId, command.role);
        this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: summary });
        if (command.role === 'Reviewer')
          this.publish({
            type: GlyphHostEventType.CHAT_UPDATED,
            chat: await glyph.setChatMode(target.id, AgentModeID.PLAN),
          });
        await target.recordContext([
          {
            schemaVersion: 1,
            id: `plan:${plan.id}:${plan.revision}:${command.role}`,
            type: 'plan_reference',
            payload: { plan, role: command.role, authorization: 'Context only. The human must request execution.' },
          },
        ]);
        return;
      }
      case GlyphWorkbenchCommandType.UPDATE_PLAN: {
        if (this.active.has(command.chatId))
          throw new ProtocolError('Wait for the active turn before editing the plan.');
        const session = this.session(command.chatId);
        const plan = command.plan;
        const summary = await glyph.updatePlan(session.summary, {
          id: plan.id,
          expectedRevision: plan.revision,
          title: plan.title,
          summary: plan.summary,
          markdown: plan.markdown,
          todos: [...plan.todos],
        });
        this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: summary });
        return;
      }
      case GlyphWorkbenchCommandType.SET_PLAN_TODO: {
        this.session(command.chatId);
        for (const chat of await glyph.setPlanTodo(command.chatId, command.planId, command.todoId, command.completed))
          this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat });
        return;
      }
      case GlyphWorkbenchCommandType.STOP_PLAN_BUILD: {
        this.session(command.chatId);
        this.publish({
          type: GlyphHostEventType.CHAT_UPDATED,
          chat: await glyph.stopPlanBuild(command.chatId, command.planId),
        });
        return;
      }
      case GlyphWorkbenchCommandType.SEND: {
        chatTurnOptionsSchema.parse(command.options ?? {});
        if (isCollaborationRun(command.runId) || command.runId.startsWith('delegated:'))
          throw new ProtocolError('This run ID is reserved for collaboration.');
        const disclosure = new WorkspaceDisclosure();
        if (command.attachments.length > 0)
          await this.options.attachmentAccess.admit(command.attachments, commandSignal, disclosure);
        commandSignal.throwIfAborted();
        if (this.active.has(command.chatId) || this.historyChanges.has(command.chatId))
          throw new ProtocolError('This chat already has an active run or history change.');
        if (this.runs.has(command.runId)) throw new Error('This run id has already been used.');
        const session = this.session(command.chatId);
        const controller = new AbortController();
        const steering = new ChatSteeringQueue();
        const admission = new Deferred<void>();
        // Defer execution one microtask so cancellation can always find its controller.
        const completion = Promise.resolve().then(() =>
          this.send(
            {
              ...command,
              disclosure,
              options: {
                ...command.options,
                mode: command.options?.mode ?? session.summary.mode,
              },
            },
            session,
            AbortSignal.any([controller.signal, commandSignal]),
            steering,
            undefined,
            admission,
          ),
        );
        this.active.set(command.chatId, {
          controller,
          completion,
          runId: command.runId,
          steering,
          admission: admission.promise,
          ...(!command.promptOrigin && {
            userPrompt: modelRequestProse(
              command.options?.planBuild ? toGlyphPlanBuildLead(command.text, command.options.planBuild) : command.text,
              command.options,
            ),
          }),
        });
        void completion
          .finally(() => {
            this.finishRun(command.chatId, steering);
          })
          .then(async () => {
            if (!command.options?.planBuild) return;
            for (const chat of await glyph.finishPlanBuildRun(command.chatId, command.runId))
              this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat });
          });
        return admission.promise;
      }
      case GlyphWorkbenchCommandType.CREATE_GOAL: {
        const session = this.session(command.chatId);
        const chat = await glyph.createGoal(goalOwner(session), command.objective);
        this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat });
        return;
      }
      case GlyphWorkbenchCommandType.PAUSE_GOAL:
      case GlyphWorkbenchCommandType.RESUME_GOAL:
      case GlyphWorkbenchCommandType.CLEAR_GOAL: {
        const session = this.session(command.chatId);
        if (session.summary.goal?.id !== command.goalId) throw new ProtocolError('This goal is no longer current.');
        const now = new Date();
        const chat =
          command.type === GlyphWorkbenchCommandType.CLEAR_GOAL
            ? await glyph.clearGoal(goalOwner(session))
            : await glyph.updateGoal(goalOwner(session), goal => {
                if (goal.id !== command.goalId) throw new ProtocolError('This goal is no longer current.');
                return command.type === GlyphWorkbenchCommandType.PAUSE_GOAL
                  ? goal.pause(GoalPauseReason.USER, now)
                  : goal.resume(now);
              });
        this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat });
        return;
      }
      case GlyphWorkbenchCommandType.CONTINUE_GOAL:
        this.continueGoal(command.chatId, command.goalId);
        return;
      case GlyphWorkbenchCommandType.STEER: {
        const options = chatTurnOptionsSchema.parse(command.options ?? {});
        if (!command.text.trim()) throw new ProtocolError('Steering instructions cannot be empty.');
        const attachments = command.attachments;
        const active = this.active.get(command.chatId);
        if (active?.runId === command.runId && active.admission) await active.admission;
        const disclosure = new WorkspaceDisclosure();
        if (attachments.length > 0) await this.options.attachmentAccess.admit(attachments, commandSignal, disclosure);
        commandSignal.throwIfAborted();
        const run = this.runs.get(command.runId);
        if (
          !active ||
          this.active.get(command.chatId) !== active ||
          active.runId !== command.runId ||
          active.controller.signal.aborted ||
          !run
        )
          throw new ProtocolError('There is no active response to steer.');
        active.steering.add(
          {
            text: command.text,
            ...options,
            attachments: toRequestAttachments(attachments),
            ...(disclosure.hasSources && { disclosure }),
          },
          {
            id: command.messageId,
            text: command.text,
            createdAt: new Date().toISOString(),
            options,
            attachments: attachments.map(attachment => ({
              uri: attachment.uri,
              path: attachment.path,
              text: attachment.text,
              revision: attachment.contentRevision,
              ...(attachment.range ? { range: attachment.range } : {}),
              ...(attachment.side ? { side: attachment.side } : {}),
            })),
          },
          !command.promptOrigin,
        );
        this.setRun({ ...run, steering: active.steering.messages });
        return;
      }
      case GlyphWorkbenchCommandType.CANCEL_RUN: {
        const active = this.active.get(command.chatId);
        if (active?.runId === command.runId) active.controller.abort(new Error('Response cancelled.'));
        return;
      }
      case GlyphWorkbenchCommandType.ANSWER_QUESTION: {
        this.options.interactions.answer({
          ...command,
          id: command.questionId,
          kind: 'question',
          value: command.answer,
        });
        // The broker validated ownership, completeness, and choice IDs synchronously.
        const run = this.runs.get(command.runId)!;
        const request = run.question!;
        const result = questionAnswersSchema.parse(command.answer);
        const response = {
          id: request.id,
          answers: request.questions!.map(question => {
            const answer = result.answers.find(value => value.questionId === question.id)!;
            return {
              question: question.prompt,
              answer:
                answer.type === QuestionAnswerType.OTHER
                  ? answer.text.trim()
                  : question.options
                      .filter(option => answer.optionIds.includes(option.id))
                      .map(option => option.label)
                      .join(', '),
            };
          }),
        };
        this.runs.set(command.runId, { ...run, questionResponses: [...(run.questionResponses ?? []), response] });
        // Only a broker-validated decision may clear the waiting state.
        this.resumeRun(command.runId);
        return;
      }
      case GlyphWorkbenchCommandType.DECIDE_APPROVAL: {
        this.options.interactions.answer({
          ...command,
          id: command.approvalId,
          kind: 'approval',
          value: command.decision,
        });
        this.resumeRun(command.runId);
        return;
      }
      case GlyphWorkbenchCommandType.WRITE_SHELL_INPUT: {
        this.session(command.chatId);
        if (command.input.length > 64 * 1024) throw new Error('Shell input exceeds 64 KiB.');
        await this.options.shellSessions.writeInput({
          terminalId: command.sessionId,
          input: command.input,
          appendNewline: command.appendNewline,
          ownerChatId: command.chatId,
          signal: this.discovery.signal,
        });
        return;
      }
      case GlyphWorkbenchCommandType.STOP_SHELL_SESSION: {
        this.session(command.chatId);
        this.stoppingShells.add(command.sessionId);
        try {
          await this.options.shellSessions.close(command.sessionId, command.chatId);
        } finally {
          this.stoppingShells.delete(command.sessionId);
        }
        return;
      }
      case GlyphWorkbenchCommandType.READ_PROPOSAL_FILE: {
        const session = this.session(command.chatId);
        const proposal = this.options.glyph.proposalReviews?.retainedReviews.find(
          review => review.id === command.proposalId,
        );
        if (
          !proposal ||
          proposal.origin?.chatId !== session.id ||
          proposal.origin.accountId !== session.summary.accountId ||
          proposal.origin.accountProvider !== session.summary.accountProvider
        )
          throw new ProtocolError('This proposal does not belong to that chat.');
        const file = proposal.files.find(file => file.id === command.fileId);
        if (!file) throw new ProtocolError('This proposal file is no longer available.');
        this.publish({
          type: GlyphHostEventType.PROPOSAL_PREVIEW,
          preview: toGlyphProposalFilePreview(proposal.id, file),
        });
        return;
      }
      case GlyphWorkbenchCommandType.ACCEPT_PROPOSAL_ITEM:
      case GlyphWorkbenchCommandType.REJECT_PROPOSAL_ITEM:
        return this.decideProposal(command);
    }
  }

  /** Check the originating chat and account before a renderer-supplied id can mutate a review. */
  private async decideProposal(
    command: Extract<
      GlyphRuntimeCommand,
      {
        type: GlyphWorkbenchCommandType.ACCEPT_PROPOSAL_ITEM | GlyphWorkbenchCommandType.REJECT_PROPOSAL_ITEM;
      }
    >,
  ): Promise<void> {
    const glyph = this.options.glyph;
    const reviews = glyph.proposalReviews;
    const review = reviews?.get(command.proposalId);
    const session = this.session(command.chatId);
    if (
      !reviews ||
      !review ||
      review.origin?.chatId !== command.chatId ||
      review.origin.accountId !== session.summary.accountId ||
      review.origin.accountProvider !== session.summary.accountProvider
    ) {
      throw new ProtocolError('This proposal does not belong to that chat.');
    }
    if (command.type === GlyphWorkbenchCommandType.ACCEPT_PROPOSAL_ITEM)
      await reviews.acceptInReview(command.proposalId, command.itemId);
    else await reviews.rejectInReview(command.proposalId, command.itemId, command.comment);
    await glyph.commitReviewResults(session, { currentChatOnly: true });
  }

  private async stop(): Promise<void> {
    this.disposed = true;
    if (this.skillPreview) this.options.skillManager?.discard(this.skillPreview.id);
    this.skillPreview = undefined;
    // Revoke all workspace execution together. A provider or pending decision
    // must not keep background shells or agent review alive while it drains.
    const stopped = await Promise.allSettled([
      this.connectionLost(this.options.ownerWindowId),
      this.options.agentReviews?.dispose(),
      this.options.shellSessions.dispose(),
    ]);
    // Proposal decisions checkpoint after their editor side effect. Closing
    // persistence before those admitted commands settle would lose the outcome.
    await Promise.allSettled(this.commands);
    this.unsubscribeAgentReviews?.();
    this.unsubscribe?.();
    this.unsubscribeInstructions?.();
    this.unsubscribeAccounts?.();
    this.unsubscribeSkills?.();
    this.options.skillManager?.dispose();
    this.options.skills?.dispose();
    this.collaboration.dispose();
    this.unsubscribeShells();
    this.unsubscribeWakes();
    await this.options.glyph.dispose();
    const failure = stopped.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  }

  /** Recheck inference access at use time rather than trusting a previously selected account. */
  private seedHistory(session: ChatSession): void {
    session.transcript.forEach((turn, index) => {
      this.setRun({
        chatId: session.id,
        runId: `${session.id}:history:${index}`,
        userText: isCollaborationRun(turn.options?.turnId) ? '' : turn.userText,
        ...(turn.steering ? { steering: turn.steering } : {}),
        createdAt: turn.createdAt,
        ...(turn.modeSwaps ? { modeSwaps: turn.modeSwaps } : {}),
        ...(turn.questionResponses ? { questionResponses: turn.questionResponses } : {}),
        ...(turn.checkpoints ? { checkpointTurnId: turn.options?.turnId ?? `${session.id}:history:${index}` } : {}),
        ...(turn.usage ? { usage: { ...turn.usage, unreportedTurns: turn.usage.incomplete === true ? 1 : 0 } } : {}),
        ...(turn.options ? { options: turn.options } : {}),
        ...(turn.attachments
          ? {
              attachments: turn.attachments.map(attachment => ({
                path: attachment.path,
                ...(attachment.source?.uri !== undefined && attachment.source?.uri !== ''
                  ? { uri: attachment.source.uri }
                  : {}),
                text: attachment.text,
                revision: attachment.revision,
                ...(attachment.source?.range ? { range: attachment.source.range } : {}),
                ...(attachment.source?.side ? { side: attachment.source.side } : {}),
              })),
            }
          : {}),
        text: turn.assistantText,
        reasoning: turn.reasoningSummary,
        ...(turn.context && this.options.trusted !== false ? { context: toTurnContext(turn.context) } : {}),
        tools: (turn.tools ?? []).map(tool => ({
          id: tool.callId,
          name: tool.name,
          status: TOOL_ACTIVITY_PHASE_TO_GLYPH_TOOL_ACTIVITY_STATUS[tool.phase],
          ...(tool.arguments === undefined || this.options.trusted === false
            ? {}
            : { arguments: this.options.glyph.redact(tool.arguments) }),
          ...(tool.output === undefined || this.options.trusted === false
            ? {}
            : { summary: this.options.glyph.redact(tool.output) }),
          ...(tool.textOffset === undefined ? {} : { textOffset: tool.textOffset }),
          ...(tool.shell && this.options.trusted !== false
            ? { shell: { ...this.redactShell(tool.shell), live: false, running: false } }
            : {}),
        })),
        status: GlyphRunStatus.COMPLETED,
      });
    });
  }

  /** Reuses the backend's browser and credential flow under the issuing window's attachment. */
  private async signInAccount(existing: ChatAccount | undefined, commandSignal: AbortSignal): Promise<void> {
    const authorize = this.options.authorizeAccount;
    if (!authorize) throw new Error('Account sign-in is unavailable in this window.');
    if (this.accountSignIn) throw new Error('An account sign-in is already in progress.');
    const controller = new AbortController();
    this.accountSignIn = controller;
    const signal = AbortSignal.any([controller.signal, commandSignal]);
    try {
      const account = await this.options.glyph.signIn(existing, true, request => authorize(request, signal), signal);
      this.options.notifyAccountChanged?.(account);
      signal.throwIfAborted();
      if (!account.inferenceAccess) throw new Error('Grant access to use models with this account.');
      this.accountSelectionRevisionNumber++;
      this.selectedAccount = account;
      this.models = [];
      this.selectedModel = undefined;
    } catch (error) {
      if (!controller.signal.aborted)
        throw new Error(this.options.glyph.redact(error instanceof Error ? error.message : 'Sign-in failed.'), {
          cause: error,
        });
    } finally {
      this.accountSignIn = undefined;
    }
  }

  private account(provider: string, id: string): ChatAccount {
    const account = this.options.glyph.accounts.find(value => value.provider === provider && value.id === id);
    if (account?.connected !== true || !account.inferenceAccess)
      throw new Error('Connect an account with inference access first.');
    return account;
  }

  private accountRevocationError(cause?: unknown): GlyphDesktopCommandError {
    const message =
      cause instanceof Error
        ? this.options.glyph.redact(cause.message)
        : 'The provider could not confirm revocation of the previous session.';
    return new GlyphDesktopCommandError(GlyphDesktopErrorCode.ACCOUNT_REVOCATION_UNCONFIRMED, message, { cause });
  }

  private savedAccount(identity: unknown): ChatAccount {
    const { provider, id } = z
      .object({ provider: z.string().min(1).max(128), id: z.string().min(1).max(4096) })
      .strict()
      .parse(identity);
    const account = this.options.glyph.accounts.find(
      candidate => candidate.provider === provider && candidate.id === id,
    );
    if (!account) throw new Error('This saved account is no longer available.');
    return account;
  }

  /** Resolve through this workspace’s chat catalog to reject ids belonging to another workspace. */
  private session(id: string): ChatSession {
    const summary = this.options.glyph.listChats().find(chat => chat.id === id);
    if (!summary) throw new Error('Unknown chat in this workspace.');
    const account = this.account(summary.accountProvider, summary.accountId);
    const session = this.sessions.get(id) ?? this.options.glyph.openChat(id, account);
    this.sessions.set(id, session);
    return session;
  }

  private async delegate(
    context: ToolExecutionContext,
    input: DelegationRequest,
    signal: AbortSignal,
  ): Promise<unknown> {
    const { session: parent, turnId } = this.collaborationSender(context, signal);
    if (this.collaboration.child(parent.id) || isCollaborationRun(turnId))
      throw new ProtocolError('Only an interactive parent turn can start a sub-agent.');
    const account = this.account(parent.summary.accountProvider, parent.summary.accountId);
    const lifecycle = this.discovery.signal;
    const preference = this.options.readSubagentModel?.(account.provider);
    const requested = input.model ? new SubagentModelRequest(input.model) : undefined;
    if (requested) this.userSubagentModelInput(parent.id, requested);
    else if (preference?.kind === 'disabled')
      throw new ProtocolError('Sub-agents are disabled for this provider in Glyph Settings.');
    let model: Model = { slug: parent.summary.modelSlug, name: parent.summary.modelName };
    if (requested || preference?.kind === 'model') {
      this.collaboration.assertCapacity();
      const selectionSignal = AbortSignal.any([signal, lifecycle]);
      const catalog = await this.options.glyph.listModels(account, selectionSignal);
      this.collaborationSender(context, selectionSignal);
      this.account(account.provider, account.id);
      if (requested) {
        const humanInput = this.userSubagentModelInput(parent.id, requested);
        const { matches, directMatch } = requested.resolveAgainst(catalog, humanInput);
        if (!matches[0])
          throw new ProtocolError('The requested sub-agent model is unavailable for this chat’s account.');
        model =
          directMatch ??
          (await this.chooseSubagentModel(matches, this.options.glyph.redact(input.title), selectionSignal));
        this.collaborationSender(context, selectionSignal);
        this.account(account.provider, account.id);
        if (this.userSubagentModelInput(parent.id, requested) !== humanInput)
          throw new ProtocolError('The user’s model request changed. Try delegating again.');
      } else {
        const current = this.options.readSubagentModel?.(account.provider);
        if (preference?.kind !== 'model' || current?.kind !== 'model' || current.slug !== preference.slug)
          throw new ProtocolError('The sub-agent model preference changed. Try delegating again.');
        const selected = catalog.find(candidate => candidate.slug === preference.slug);
        if (!selected)
          throw new ProtocolError('The sub-agent model set in Glyph Settings is unavailable for this chat’s account.');
        model = selected;
      }
    }
    const id = randomUUID();
    const childChatId = randomUUID();
    const controller = new AbortController();
    const childSignal = AbortSignal.any(
      input.mode === 'blocking' ? [signal, lifecycle, controller.signal] : [lifecycle, controller.signal],
    );
    const delegation: GlyphDelegation = {
      id,
      parentChatId: parent.id,
      parentRunId: turnId,
      ...(context.callId ? { parentToolCallId: context.callId } : {}),
      childChatId,
      title: this.options.glyph.redact(input.title),
      instruction: this.options.glyph.redact(input.instruction),
      model: model.name,
      mode: input.mode,
      status: 'starting',
      createdAt: new Date().toISOString(),
    };
    this.collaboration.reserve(delegation);
    this.publish({ type: GlyphHostEventType.DELEGATION_CHANGED, delegation });
    const steering = new ChatSteeringQueue();
    const runId = `delegated:${id}`;
    const completion = Promise.resolve().then(async () => {
      let outcome: RunOutcome = 'failed';
      let result: string | undefined;
      try {
        childSignal.throwIfAborted();
        const child = await this.options.glyph.createChat(account, model, { id: childChatId, title: delegation.title });
        this.sessions.set(child.id, child);
        this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: child.summary });
        childSignal.throwIfAborted();
        this.setDelegation({ ...delegation, status: 'running' });
        outcome = await this.runTurn(
          {
            type: GlyphWorkbenchCommandType.SEND,
            chatId: child.id,
            runId,
            text: delegation.instruction,
            attachments: [],
            options: { mode: context.mode ?? parent.summary.mode },
          },
          child,
          childSignal,
          steering,
        );
        const run = this.runs.get(runId);
        result = outcome === 'completed' ? run?.text : run?.terminalMessage;
      } catch (error) {
        result = this.options.glyph.redact(error instanceof Error ? error.message : 'Sub-agent could not start.');
      }
      const status = childSignal.aborted ? 'stopped' : outcome === 'completed' ? 'completed' : 'failed';
      const settled: GlyphDelegation = {
        ...delegation,
        status,
        settledAt: new Date().toISOString(),
        ...(result ? { result: result.slice(0, 16_000) } : {}),
      };
      try {
        await Promise.allSettled(
          this.options.shellSessions.allSessions
            .filter(shell => shell.ownerChatId === childChatId)
            .map(shell => this.options.shellSessions.close(shell.id, childChatId)),
        );
        this.setDelegation(settled);
        if (input.mode === 'background' && !this.disposed) this.queueDelegationResult(settled);
      } finally {
        this.finishRun(childChatId, steering);
      }
    });
    this.active.set(childChatId, { controller, steering, completion, runId });
    if (input.mode === 'background') {
      void completion.catch(() => {});
      return {
        id,
        chat_id: childChatId,
        title: delegation.title,
        href: `glyph-subagent:${childChatId}`,
        status: delegation.status,
      };
    }
    await completion;
    const finished = this.collaboration.get(id);
    return {
      id,
      chat_id: childChatId,
      title: delegation.title,
      href: `glyph-subagent:${childChatId}`,
      status: finished?.status,
      result: finished?.result,
    };
  }

  private setDelegation(delegation: GlyphDelegation): void {
    this.collaboration.update(delegation);
    this.publish({ type: GlyphHostEventType.DELEGATION_CHANGED, delegation });
  }

  private queueDelegationResult(delegation: GlyphDelegation): void {
    const context: ChatContextEvent = {
      schemaVersion: 1,
      id: `result:${delegation.id}`,
      type: 'delegation_result',
      payload: {
        chatId: delegation.childChatId,
        title: delegation.title,
        status: delegation.status,
        result: delegation.result,
      },
    };
    this.pendingHostEvents.set(context.id, {
      chatId: delegation.parentChatId,
      label: 'Report the outcome of the delegated task to the user.',
      context,
    });
  }

  private userSubagentModelInput(chatId: string, requested: SubagentModelRequest): string {
    const run = this.active.get(chatId);
    const latest = run?.steering.admittedMessages.at(-1);
    const input = latest ? modelRequestProse(latest.text, latest.options) : run?.userPrompt;
    if (!input || !requested.isMentionedIn(input))
      throw new ProtocolError('Name the sub-agent model in the latest user instruction, such as “Use 6.2 Astra.”');
    return input;
  }

  private async chooseSubagentModel(models: readonly Model[], title: string, signal: AbortSignal): Promise<Model> {
    const result = await this.options.interactions.present(
      {
        title: 'Choose a sub-agent model',
        questions: [
          {
            id: 'model',
            prompt: models.length === 1 ? `Use this model for “${title}”?` : `Which model should “${title}” use?`,
            options: [
              ...models.map((model, index) => ({ id: String(index), label: `${model.name} (${model.slug})` })),
              { id: 'skip', label: 'Skip delegation' },
            ],
            allowMultiple: false,
          },
        ],
      },
      signal,
    );
    signal.throwIfAborted();
    const answer = result.answers[0]!;
    if (answer.type === QuestionAnswerType.SELECTION) {
      const id = answer.optionIds[0];
      if (id === 'skip') throw new ProtocolError('The user skipped this delegation.');
      return models[Number(id)]!;
    }
    const { matches } = new SubagentModelRequest(answer.text).resolveAgainst(models);
    if (matches.length === 1) return matches[0]!;
    throw new ProtocolError('Choose one of the listed sub-agent models by its full name or slug.');
  }

  private collaborationSender(
    context: ToolExecutionContext,
    signal: AbortSignal,
  ): { readonly session: ChatSession; readonly turnId: string } {
    signal.throwIfAborted();
    const { chat, turnId } = context;
    if (
      !this.connected ||
      this.options.trusted === false ||
      !chat ||
      !turnId ||
      this.active.get(chat.id)?.runId !== turnId
    )
      throw new ProtocolError('Chat collaboration requires an active trusted turn.');
    const sender = this.session(chat.id);
    if (sender.summary.accountId !== chat.accountId || sender.summary.accountProvider !== chat.accountProvider)
      throw new ProtocolError('The chat account has changed.');
    return { session: sender, turnId };
  }

  private authorizeChatPeers(chatId: string, peerIds: readonly string[]): void {
    if (!this.connected || this.options.trusted === false || this.collaboration.child(chatId))
      throw new ProtocolError('Link chats from a trusted parent conversation.');
    const source = this.session(chatId).summary;
    if (!Array.isArray(peerIds) || peerIds.length > 16) throw new ProtocolError('Select up to 16 other chats.');
    for (const id of peerIds) {
      if (typeof id !== 'string' || id === chatId || this.collaboration.child(id))
        throw new ProtocolError('Choose an independent conversation.');
      const peer = this.session(id).summary;
      if (source.accountProvider !== peer.accountProvider || source.accountId !== peer.accountId)
        throw new ProtocolError('Linked chats must use the same account.');
    }
    const selected = [...new Set(peerIds)];
    this.collaboration.setGrant(chatId, selected);
    for (const message of this.collaboration.messages) {
      if (message.status !== 'queued' || (message.fromChatId !== chatId && message.toChatId !== chatId)) continue;
      if (!this.messageCanArrive(message)) this.setDelivery({ ...message, status: 'undelivered' });
    }
    this.publish({ type: GlyphHostEventType.CHAT_PEERS_CHANGED, chatId, peerIds: selected });
  }

  private discoverChats(context: ToolExecutionContext, signal: AbortSignal): unknown {
    const { session: source } = this.collaborationSender(context, signal);
    const child = this.collaboration.child(source.id);
    const children = this.collaboration.delegations
      .filter(delegation => delegation.parentChatId === source.id && isLiveDelegation(delegation))
      .map(delegation => ({ chat_id: delegation.childChatId, title: delegation.title, kind: 'sub-agent' }));
    const peers = new Set(this.collaboration.peers(source.id));
    if (child) peers.add(child.parentChatId);
    return [
      ...children,
      ...this.options.glyph
        .listChats()
        .flatMap(chat =>
          peers.has(chat.id) &&
          chat.accountId === source.summary.accountId &&
          chat.accountProvider === source.summary.accountProvider
            ? [{ chat_id: chat.id, title: chat.title, kind: child ? 'parent' : 'linked chat' }]
            : [],
        ),
    ];
  }

  private searchSubagentTranscripts(
    context: ToolExecutionContext,
    input: { query: string; chat_id?: string | undefined },
    signal: AbortSignal,
  ): unknown {
    const { session: sender } = this.collaborationSender(context, signal);
    const query = input.query.toLowerCase();
    const matches = [];
    const available = new Set(this.options.glyph.listChats().map(chat => chat.id));
    for (const task of this.collaboration.delegations.toReversed()) {
      if (task.parentChatId !== sender.id || !available.has(task.childChatId)) continue;
      if (input.chat_id && task.childChatId !== input.chat_id) continue;
      const child = this.session(task.childChatId);
      if (
        child.summary.accountProvider !== sender.summary.accountProvider ||
        child.summary.accountId !== sender.summary.accountId
      )
        continue;
      const active = this.active.get(task.childChatId);
      const run = active && this.runs.get(active.runId);
      const messages = [
        ...(run
          ? [
              { role: 'assistant', text: run.text },
              { role: 'task', text: run.userText },
            ]
          : []),
        ...child.transcript.toReversed().flatMap(turn => [
          { role: 'assistant', text: turn.assistantText },
          { role: 'task', text: turn.userText },
        ]),
        ...this.collaboration.messages.flatMap(message =>
          message.toChatId === task.childChatId && message.status === 'sent'
            ? [{ role: 'follow-up', text: message.text }]
            : [],
        ),
      ];
      for (const message of messages) {
        signal.throwIfAborted();
        const at = message.text.toLowerCase().indexOf(query);
        if (at < 0) continue;
        matches.push({
          chat_id: task.childChatId,
          title: task.title,
          href: `glyph-subagent:${task.childChatId}`,
          role: message.role,
          excerpt: this.options.glyph.redact(message.text.slice(Math.max(0, at - 100), at + query.length + 160)),
        });
        if (matches.length === 12) return { matches, limit_reached: true };
      }
    }
    return { matches, limit_reached: false };
  }

  private messageCanArrive(message: GlyphAgentMessageDelivery): boolean {
    return (
      this.connected &&
      this.options.trusted !== false &&
      this.collaboration.message(message.id)?.status !== 'undelivered' &&
      this.collaboration.canExchange(message.fromChatId, message.toChatId)
    );
  }

  private sendAgentMessage(
    context: ToolExecutionContext,
    targetChatId: string,
    text: string,
    signal: AbortSignal,
  ): unknown {
    const { session: source, turnId } = this.collaborationSender(context, signal);
    const incoming = turnId.startsWith(AGENT_MESSAGE_RUN_PREFIX)
      ? this.collaboration.message(turnId.slice(AGENT_MESSAGE_RUN_PREFIX.length))
      : undefined;
    if (
      incoming &&
      (incoming.fromChatId !== targetChatId ||
        incoming.replyToMessageId ||
        this.collaboration.messages.some(message => message.replyToMessageId === incoming.id))
    )
      throw new ProtocolError('This turn can only reply to the chat that sent the message.');
    const delivery: GlyphAgentMessageDelivery = {
      id: randomUUID(),
      fromChatId: source.id,
      fromRunId: turnId,
      ...(incoming ? { replyToMessageId: incoming.id } : {}),
      toChatId: targetChatId,
      text: this.options.glyph.redact(text),
      createdAt: new Date().toISOString(),
      status: 'queued',
    };
    if (!this.messageCanArrive(delivery))
      throw new ProtocolError('The destination chat is unavailable or has not been linked.');
    const target = this.session(targetChatId);
    if (
      target.summary.accountId !== source.summary.accountId ||
      target.summary.accountProvider !== source.summary.accountProvider
    )
      throw new ProtocolError('The destination uses a different account.');
    this.setDelivery(delivery);
    const event: ChatContextEvent = {
      schemaVersion: 1,
      id: delivery.id,
      type: 'agent_message',
      payload: { fromChatId: source.id, fromTitle: source.summary.title, text: delivery.text },
    };
    const active = this.active.get(targetChatId);
    const queuedInTurn = active?.steering.addContext(
      {
        text: 'Message from a linked agent',
        attachments: [],
        contextEvent: event,
        disclosure: this.messageDisclosure(delivery),
      },
      accepted => {
        if (this.collaboration.message(delivery.id)?.status !== 'queued') return;
        if (accepted) this.setDelivery({ ...delivery, status: 'sent', toRunId: active.runId });
        else this.queueAgentDelivery(delivery, event);
      },
    );
    if (!queuedInTurn) {
      this.queueAgentDelivery(delivery, event);
      this.drainHostEvents();
    }
    return { id: delivery.id, status: this.collaboration.message(delivery.id)?.status };
  }

  private messageDisclosure(delivery: GlyphAgentMessageDelivery): WorkspaceDisclosure {
    const disclosure = new WorkspaceDisclosure();
    disclosure.retain(() => {
      if (!this.messageCanArrive(delivery)) throw new ProtocolError('Chat messaging permission expired.');
    });
    return disclosure;
  }

  private queueAgentDelivery(delivery: GlyphAgentMessageDelivery, context: ChatContextEvent): void {
    if (this.collaboration.child(delivery.toChatId) || !this.messageCanArrive(delivery)) {
      this.setDelivery({ ...delivery, status: 'undelivered' });
      return;
    }
    this.pendingHostEvents.set(context.id, {
      chatId: delivery.toChatId,
      label: 'Consider the attributed message from the linked conversation and respond as appropriate.',
      context,
      delivery,
    });
  }

  private setDelivery(message: GlyphAgentMessageDelivery): void {
    const projection = message.status === 'queued' ? message : { ...message, settledAt: new Date().toISOString() };
    this.collaboration.record(projection);
    this.publish({ type: GlyphHostEventType.AGENT_MESSAGE_CHANGED, message: projection });
  }

  private toolScope(
    chatId: string,
    runId: string,
  ): Pick<ToolExecutionContext, 'canUseTool' | 'reviewChatId' | 'allowBackgroundShell'> | undefined {
    const delegation = this.collaboration.child(chatId);
    if (delegation) {
      return {
        reviewChatId: delegation.parentChatId,
        allowBackgroundShell: false,
        canUseTool: tool =>
          this.connected &&
          this.collaboration.child(chatId)?.status === 'running' &&
          ((CHILD_TOOL_NAMESPACES.has(tool.namespace) &&
            !CHILD_FORBIDDEN_TOOLS.has(`${tool.namespace}.${tool.name}`)) ||
            (tool.namespace === 'collaboration' && (tool.name === 'discover_chats' || tool.name === 'send_message'))),
      };
    }
    // An idle chat can discuss an inbound message. Workspace actions require an interactive turn.
    if (runId.startsWith(AGENT_MESSAGE_RUN_PREFIX)) {
      const incoming = this.collaboration.message(runId.slice(AGENT_MESSAGE_RUN_PREFIX.length));
      return {
        canUseTool: tool =>
          Boolean(incoming && !incoming.replyToMessageId) &&
          tool.namespace === 'collaboration' &&
          tool.name === 'send_message',
      };
    }
    if (runId.startsWith(DELEGATION_RESULT_RUN_PREFIX)) return { canUseTool: () => false };
    return undefined;
  }

  /** Keep provider streaming behind the application service while retaining a recoverable desktop projection. */
  private async send(
    command: Extract<GlyphRuntimeCommand, { type: GlyphWorkbenchCommandType.SEND }> & {
      readonly disclosure?: WorkspaceDisclosure;
    },
    session: ChatSession,
    signal: AbortSignal,
    steering: ChatSteeringQueue,
    hostEvent?: HostTurnContext,
    admission?: Deferred<void>,
  ): Promise<void> {
    const outcome = await this.runTurn(command, session, signal, steering, hostEvent, admission);
    if (!isCollaborationRun(command.runId)) await this.settleGoal(session, command.runId, outcome);
  }

  private async runTurn(
    command: Extract<GlyphRuntimeCommand, { type: GlyphWorkbenchCommandType.SEND }> & {
      readonly disclosure?: WorkspaceDisclosure;
    },
    session: ChatSession,
    signal: AbortSignal,
    steering: ChatSteeringQueue,
    hostEvent?: HostTurnContext,
    admission?: Deferred<void>,
  ): Promise<RunOutcome> {
    const delivery = hostEvent?.delivery;
    const disclosure = delivery ? this.messageDisclosure(delivery) : command.disclosure;
    let admitted = false;
    this.setRun({
      chatId: command.chatId,
      runId: command.runId,
      userText: isCollaborationRun(command.runId) ? '' : command.text,
      createdAt: new Date().toISOString(),
      options: { ...command.options, turnId: command.runId },
      attachments: command.attachments.map(attachment => ({
        uri: attachment.uri,
        path: attachment.path,
        text: attachment.text,
        revision: attachment.contentRevision,
        ...(attachment.range ? { range: attachment.range } : {}),
        ...(attachment.side ? { side: attachment.side } : {}),
      })),
      text: '',
      reasoning: '',
      tools: [],
      status: GlyphRunStatus.STREAMING,
    });
    try {
      if (hostEvent && !delivery) {
        signal.throwIfAborted();
        await session.recordContext([hostEvent.context]);
        // Persistence precedes acknowledgement and the single continuation attempt.
        signal.throwIfAborted();
        if (
          hostEvent.context.type === 'shell_wake' &&
          !this.options.shellSessions.takePendingWake(hostEvent.context.id)
        )
          throw new Error('The shell wake was revoked because its terminal closed.');
        this.pendingHostEvents.delete(hostEvent.context.id);
        if (hostEvent.context.type === 'delegation_result') {
          const task = this.collaboration.get(hostEvent.context.id.slice('result:'.length))!;
          this.setDelegation({ ...task, resultDeliveredAt: new Date().toISOString() });
        }
      }
      // Review decisions must enter provider history before the next turn can reason about the files.
      await this.options.glyph.commitReviewResults(session, { currentChatOnly: true, signal });
      signal.throwIfAborted();
      const build = command.options?.planBuild;
      if (build) {
        for (const chat of await this.options.glyph.startPlanBuild(
          build.sourceChatId,
          build.planId,
          command.chatId,
          command.runId,
        ))
          this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat });
        signal.throwIfAborted();
      }
      (await disclosure?.authorize(signal))?.();
      signal.throwIfAborted();
      // Bind tool prompts to this exact run so another chat cannot answer them.
      await this.options.interactions.run(command, () =>
        session.send(
          {
            text: command.text,
            ...command.options,
            turnId: command.runId,
            attachments: toRequestAttachments(command.attachments),
            ...(disclosure?.hasSources && { disclosure }),
            ...(delivery ? { contextEvent: hostEvent.context } : {}),
          },
          {
            onTurnAdmitted: () => {
              admitted = true;
              if (delivery) {
                this.setDelivery({ ...delivery, status: 'sent', toRunId: command.runId });
                this.pendingHostEvents.delete(delivery.id);
              }
              admission?.resolve();
            },
            onCompactionChange: active => {
              const run = this.runs.get(command.runId)!;
              const { compactingContext, ...rest } = run;
              if (active !== Boolean(compactingContext))
                this.setRun(active ? { ...rest, compactingContext: true } : rest);
            },
            push: part => {
              this.response(command.runId, part);
              if (part.type === ChatResponsePartType.DIAGNOSTIC) {
                const current = this.runs.get(command.runId)!;
                this.setRun({ ...current, steering: steering.messages });
              }
            },
          },
          signal,
          () => this.runs.get(command.runId)?.questionResponses ?? [],
          () => this.runs.get(command.runId)?.modeSwaps ?? [],
          steering,
          this.toolScope(command.chatId, command.runId),
        ),
      );
      // The turn keeps its frozen instruction snapshot, while Settings and the next turn
      // should observe rule files that this turn may have created, renamed, or removed.
      await this.options.instructionCatalog?.refresh().catch(() => {});
      const run = this.runs.get(command.runId)!;
      const turn = session.transcript.at(-1);
      this.setRun({
        ...run,
        status: signal.aborted ? GlyphRunStatus.CANCELLED : GlyphRunStatus.COMPLETED,
        ...(turn?.options?.turnId === command.runId
          ? { createdAt: turn.createdAt, ...(turn.checkpoints ? { checkpointTurnId: command.runId } : {}) }
          : {}),
        ...(!signal.aborted && turn?.options?.turnId === command.runId && turn.usage
          ? { usage: { ...turn.usage, unreportedTurns: turn.usage.incomplete === true ? 1 : 0 } }
          : {}),
        ...(!signal.aborted && turn?.options?.turnId === command.runId && turn.context
          ? { context: toTurnContext(turn.context) }
          : {}),
      });
      this.publishUsage(session);
      this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: session.summary });
      return signal.aborted ? 'cancelled' : 'completed';
    } catch (error) {
      const message = this.options.glyph.redact(error instanceof Error ? error.message : String(error));
      admission?.reject(new Error(message));
      if (delivery && !this.messageCanArrive(delivery)) {
        this.pendingHostEvents.delete(delivery.id);
        if (this.collaboration.message(delivery.id)?.status === 'queued')
          this.setDelivery({ ...delivery, status: 'undelivered' });
      } else if (hostEvent && this.pendingHostEvents.has(hostEvent.context.id)) {
        this.deferredHostEvents.add(hostEvent.context.id);
      }
      const run = this.runs.get(command.runId)!;
      // A failed or cancelled turn must not leave an actionable approval behind.
      const { question: _question, approval: _approval, ...settled } = run;
      this.setRun({
        ...settled,
        ...(admission && !admitted ? { admissionFailed: true } : {}),
        status: signal.aborted ? GlyphRunStatus.CANCELLED : GlyphRunStatus.FAILED,
        terminalMessage: message,
      });
      return signal.aborted ? 'cancelled' : 'failed';
    }
  }

  private async settleGoal(session: ChatSession, runId: string, outcome: RunOutcome): Promise<void> {
    const goal = session.summary.goal;
    if (goal?.status !== GoalStatus.ACTIVE) return;
    const continuation = runId.startsWith(`${GOAL_CONTINUATION_RUN_PREFIX}${goal.id}:`);
    if (outcome === 'completed' && !continuation) return;
    const turn = session.transcript.at(-1);
    const usedTools = turn?.options?.turnId === runId && (turn.tools?.length ?? 0) > 0;
    const now = new Date();
    try {
      const chat = await this.options.glyph.updateGoal(goalOwner(session), value => {
        if (value.id !== goal.id || value.status !== GoalStatus.ACTIVE) return value;
        if (outcome === 'completed') return value.recordContinuation(goal.id, usedTools, now);
        return value.pause(outcome === 'cancelled' ? GoalPauseReason.USER : GoalPauseReason.FAILED, now);
      });
      this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat });
    } catch {
      // A concurrently replaced or cleared goal no longer needs settling.
    }
  }

  private continueGoal(chatId: string, goalId: string): void {
    if (this.active.has(chatId)) {
      this.deferredGoals.set(chatId, goalId);
      return;
    }
    if (this.historyChanges.has(chatId)) return;
    if ([...this.pendingHostEvents.values()].some(event => event.chatId === chatId)) return;
    const session = this.session(chatId);
    const goal = session.summary.goal;
    if (goal?.id !== goalId || goal.status !== GoalStatus.ACTIVE) return;
    const runId = `${GOAL_CONTINUATION_RUN_PREFIX}${goal.id}:${goal.continuationCount + 1}`;
    if (this.runs.has(runId)) return;
    const controller = new AbortController();
    const steering = new ChatSteeringQueue();
    const completion = Promise.resolve().then(async () => {
      let started: ChatGoal;
      try {
        const summary = await this.options.glyph.updateGoal(
          goalOwner(session),
          value => value.beginContinuation(goalId),
          controller.signal,
        );
        this.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: summary });
        started = summary.goal!;
      } catch {
        return;
      }
      await this.send(
        {
          type: GlyphWorkbenchCommandType.SEND,
          chatId,
          runId,
          text: GOAL_CONTINUATION_TEXT,
          attachments: [],
          options: { mode: session.summary.mode },
        },
        session,
        controller.signal,
        steering,
        {
          context: {
            schemaVersion: 1,
            id: runId,
            type: 'goal_continuation',
            payload: { goalId, objective: started.objective, continuation: started.continuationCount },
          },
        },
      );
    });
    this.active.set(chatId, { controller, steering, completion, runId });
    void completion.finally(() => {
      this.finishRun(chatId, steering);
    });
  }

  private finishRun(chatId: string, steering: ChatSteeringQueue): void {
    steering.close();
    this.active.delete(chatId);
    this.drainHostEvents();
    const goalId = this.deferredGoals.get(chatId);
    this.deferredGoals.delete(chatId);
    if (goalId === undefined || this.disposed || !this.connected) return;
    try {
      this.continueGoal(chatId, goalId);
    } catch {
      // The queued continuation may have been invalidated while the run settled.
    }
  }

  /** Update replayable state before publishing deltas; tool ids replace activity rather than duplicating it. */
  private response(runId: string, part: ChatResponsePart): void {
    const run = this.runs.get(runId)!;
    if (part.type === ChatResponsePartType.TOOL) {
      const previous = run.tools.find(tool => tool.id === part.activity.callId);
      const parsed = toShellCommandSummary(part.activity);
      const summary = parsed ? this.redactShell(parsed) : undefined;
      if (summary && part.activity.executionId !== undefined && part.activity.executionId !== '')
        this.shellCalls.set(part.activity.executionId, { runId, toolId: part.activity.callId });
      const shell = summary
        ? {
            ...summary,
            ...previous?.shell,
            ...(part.activity.phase === ToolActivityPhase.STARTED ? {} : summary),
            output:
              (summary.background || (summary.error !== undefined && summary.error !== '' && !summary.output)) &&
              previous?.shell
                ? previous.shell.output
                : summary.output,
            live: previous?.shell?.live ?? false,
            running:
              part.activity.phase === ToolActivityPhase.STARTED || summary.background
                ? (previous?.shell?.running ?? false)
                : false,
          }
        : undefined;
      const activity = {
        id: part.activity.callId,
        name: part.activity.name,
        status:
          shell?.error !== undefined && shell?.error !== '' && part.activity.phase === ToolActivityPhase.COMPLETED
            ? GlyphToolActivityStatus.FAILED
            : TOOL_ACTIVITY_PHASE_TO_GLYPH_TOOL_ACTIVITY_STATUS[part.activity.phase],
        arguments: this.options.glyph.redact(toToolActivityPreview(part.activity.arguments)),
        textOffset: previous?.textOffset ?? run.text.length,
        ...(part.activity.output !== undefined && part.activity.output !== ''
          ? { summary: this.options.glyph.redact(toToolActivityPreview(part.activity.output)) }
          : {}),
        ...(shell ? { shell } : {}),
      };
      const tools = run.tools.some(tool => tool.id === activity.id)
        ? run.tools.map(tool => (tool.id === activity.id ? activity : tool))
        : [...run.tools, activity];
      this.runs.set(runId, { ...run, tools });
      this.publish({ type: GlyphHostEventType.TOOL_ACTIVITY, chatId: run.chatId, runId, activity });
      return;
    }
    const kind = this.deltaKind(part.type);
    const value = part.type === ChatResponsePartType.DIAGNOSTIC ? part.message : part.value;
    this.runs.set(runId, {
      ...run,
      text: run.text + (kind === GlyphResponseDeltaKind.TEXT ? value : ''),
      reasoning: run.reasoning + (kind === GlyphResponseDeltaKind.REASONING ? value : ''),
    });
    this.publish({ type: GlyphHostEventType.RESPONSE_DELTA, chatId: run.chatId, runId, delta: { kind, value } });
  }

  private redactShell(summary: ShellCommandSummary): ShellCommandSummary {
    return {
      ...summary,
      command: this.options.glyph.redact(summary.command),
      output: this.options.glyph.redact(summary.output),
      ...(summary.error !== undefined && summary.error !== ''
        ? { error: this.options.glyph.redact(summary.error) }
        : {}),
    };
  }

  /** Correlate process updates by host-supplied execution id, never by command text. */
  private syncShells(): void {
    const sessions = this.options.shellSessions.allSessions;
    this.publish({ type: GlyphHostEventType.SHELL_SESSIONS, shells: this.shellProjection() });
    for (const previous of this.previousShells.values()) {
      const current = sessions.find(value => value.id === previous.id);
      if (
        previous.background &&
        previous.ownerChatId !== undefined &&
        previous.ownerChatId !== '' &&
        previous.status === ShellSessionStatus.RUNNING &&
        current?.status !== ShellSessionStatus.RUNNING
      ) {
        const final = current ?? previous;
        const stopped = final.stopRequested === true || this.stoppingShells.has(previous.id) || !current;
        const label = `${stopped ? 'Stopped' : final.error !== undefined && final.error !== '' ? 'Failed' : final.exitCode === 0 ? 'Finished' : 'Exited'} ${final.command}`;
        const id = `shell-exit:${previous.executionId ?? previous.id}:${previous.startedAt}`;
        this.pendingHostEvents.set(id, {
          chatId: previous.ownerChatId,
          label: this.options.glyph.redact(label),
          context: {
            schemaVersion: 1,
            id,
            type: 'shell_exit',
            payload: { ...final, reason: stopped ? 'stopped' : 'exited' },
          },
        });
      }
    }
    this.previousShells.clear();
    for (const session of sessions) this.previousShells.set(session.id, session);
    for (const [runId, run] of this.runs) {
      for (const tool of run.tools) {
        if (!tool.shell) continue;
        const session = sessions.find(value => {
          const owner =
            value.executionId !== undefined && value.executionId !== ''
              ? this.shellCalls.get(value.executionId)
              : undefined;
          return value.ownerChatId === run.chatId && owner?.runId === runId && owner.toolId === tool.id;
        });
        if (!session && !tool.shell.live && !tool.shell.running) continue;
        const { wakePattern: _wakePattern, ...previousShell } = tool.shell;
        const shell = session
          ? {
              ...previousShell,
              ...(session.error !== undefined && session.error !== ''
                ? { error: this.options.glyph.redact(session.error) }
                : {}),
              ...(session.wakePattern !== undefined && session.wakePattern !== ''
                ? { wakePattern: this.options.glyph.redact(session.wakePattern) }
                : {}),
              command: this.options.glyph.redact(session.command),
              workingDirectory: session.workingDirectory,
              sessionId: session.id,
              output: this.options.glyph.redact(session.outputTail),
              background: session.background,
              live: session.background,
              running: session.status === ShellSessionStatus.RUNNING,
              ...(session.exitCode === undefined ? {} : { exitCode: session.exitCode }),
            }
          : {
              ...this.redactShell(tool.shell),
              live: false,
              running: false,
            };
        const activity = {
          ...tool,
          shell,
          status:
            (shell.error !== undefined && shell.error !== '') || (shell.exitCode !== undefined && shell.exitCode !== 0)
              ? GlyphToolActivityStatus.FAILED
              : tool.status,
        };
        const current = this.runs.get(runId)!;
        this.runs.set(runId, {
          ...current,
          tools: current.tools.map(value => (value.id === tool.id ? activity : value)),
        });
        this.publish({ type: GlyphHostEventType.TOOL_ACTIVITY, chatId: run.chatId, runId, activity });
      }
    }
    this.drainHostEvents();
  }

  private shellProjection() {
    return this.options.shellSessions.allSessions
      .filter(shell => shell.background && shell.ownerChatId !== undefined && shell.ownerChatId !== '')
      .map(shell => ({
        id: shell.id,
        chatId: shell.ownerChatId!,
        command: this.options.glyph.redact(shell.command),
        workingDirectory: shell.workingDirectory,
        output: this.options.glyph.redact(shell.outputTail),
        running: shell.status === ShellSessionStatus.RUNNING,
        ...(shell.error === undefined ? {} : { error: this.options.glyph.redact(shell.error) }),
        ...(shell.exitCode === undefined ? {} : { exitCode: shell.exitCode }),
        ...(shell.wakePattern === undefined ? {} : { wakePattern: this.options.glyph.redact(shell.wakePattern) }),
      }));
  }

  private queueShellWake(wake: ShellWakeEvent): void {
    if (wake.ownerChatId === undefined || wake.ownerChatId === '') return;
    this.pendingHostEvents.set(wake.id, {
      chatId: wake.ownerChatId,
      label: this.options.glyph.redact(`Wake condition matched: ${wake.pattern}`),
      context: { schemaVersion: 1, id: wake.id, type: 'shell_wake', payload: wake },
    });
    this.drainHostEvents();
  }

  /** Reserve the same per-chat turn lock before any asynchronous context persistence. */
  private drainHostEvents(retryDeferred = false): void {
    if (this.disposed || !this.connected) return;
    for (const [id, event] of this.pendingHostEvents) {
      if (event.context.type === 'shell_wake' && !this.options.shellSessions.peekPendingWake(wake => wake.id === id)) {
        this.pendingHostEvents.delete(id);
        this.deferredHostEvents.delete(id);
        continue;
      }
      const runId =
        event.context.type === 'agent_message'
          ? `${AGENT_MESSAGE_RUN_PREFIX}${id}`
          : event.context.type === 'delegation_result'
            ? `${DELEGATION_RESULT_RUN_PREFIX}${id}`
            : `shell-event:${id}`;
      if (
        this.active.has(event.chatId) ||
        this.historyChanges.has(event.chatId) ||
        (this.runs.has(runId) && !(retryDeferred && this.deferredHostEvents.has(id)))
      )
        continue;
      let session: ChatSession;
      try {
        session = this.session(event.chatId);
      } catch {
        continue;
      }
      const delivery = this.collaboration.message(id);
      if (delivery && !this.messageCanArrive(delivery)) {
        this.pendingHostEvents.delete(id);
        if (delivery.status === 'queued') this.setDelivery({ ...delivery, status: 'undelivered' });
        continue;
      }
      const controller = new AbortController();
      const steering = new ChatSteeringQueue();
      this.deferredHostEvents.delete(id);
      const completion = Promise.resolve().then(() =>
        this.send(
          {
            type: GlyphWorkbenchCommandType.SEND,
            chatId: event.chatId,
            runId,
            text: event.label,
            attachments: [],
            options: { mode: session.summary.mode },
          },
          session,
          controller.signal,
          steering,
          event,
        ),
      );
      this.active.set(event.chatId, { controller, steering, completion, runId });
      void completion.finally(() => {
        this.finishRun(event.chatId, steering);
      });
    }
  }

  /** Keep provider response categories out of the browser-only protocol. */
  private deltaKind(type: Exclude<ChatResponsePartType, ChatResponsePartType.TOOL>): GlyphResponseDeltaKind {
    switch (type) {
      case ChatResponsePartType.TEXT:
        return GlyphResponseDeltaKind.TEXT;
      case ChatResponsePartType.REASONING_SUMMARY:
        return GlyphResponseDeltaKind.REASONING;
      case ChatResponsePartType.DIAGNOSTIC:
        return GlyphResponseDeltaKind.DIAGNOSTIC;
    }
  }

  private publishUsage(session: ChatSession): void {
    const usage = session.usage;
    this.usageByChat[session.id] = usage;
    this.publish({ type: GlyphHostEventType.USAGE, chatId: session.id, usage });
  }

  /** A removed review still needs a final projection that retires its pending buttons. */
  private proposalSummary(
    proposal: EditProposal | undefined,
    previous: GlyphProposalSummary | undefined,
  ): GlyphProposalSummary | undefined {
    if (proposal) return toProposal(proposal);
    if (!previous) return undefined;
    return { ...previous, files: previous.files.map(file => ({ ...file, pendingItemIds: [] })) };
  }

  /** Drop answered forms so later snapshots cannot offer the same decision twice. */
  private resumeRun(runId: string): void {
    const run = this.runs.get(runId);
    if (!run) return;
    const { question: _question, approval: _approval, ...rest } = run;
    this.setRun({ ...rest, status: GlyphRunStatus.STREAMING });
  }

  /** Store before emitting so observers and snapshots see the same transition. */
  private setRun(run: DesktopRunProjection): void {
    this.runs.set(run.runId, run);
    this.publish({ type: GlyphHostEventType.RUN_STATE, run });
  }
}

function toProposal(proposal: EditProposal): GlyphProposalSummary {
  return {
    id: proposal.id,
    ...(proposal.origin ? { chatId: proposal.origin.chatId } : {}),
    ...(proposal.origin?.delegatedChatId ? { delegatedChatId: proposal.origin.delegatedChatId } : {}),
    createdAt: proposal.createdAt,
    files: proposal.files.map(file => ({
      id: file.id,
      path: file.operation === EditOperation.RENAME ? file.targetPath : file.currentPath,
      operation: file.operation,
      sourcePath: file.sourcePath,
      ...(file.automatic
        ? {
            automaticItemId: file.automatic.itemId,
            autoApplied: ['applied', 'reverting'].includes(file.automatic.state),
            beforePreview: (file.automatic.before?.text ?? '')
              .split(/\r\n|\r|\n/u)
              .slice(0, 6)
              .join('\n')
              .slice(0, 4000),
            afterPreview: (file.operation === EditOperation.DELETE ? '' : (file.current?.text ?? file.proposed.text))
              .split(/\r\n|\r|\n/u)
              .slice(0, 6)
              .join('\n')
              .slice(0, 4000),
          }
        : {}),
      proposedUri: `glyph-proposal:/${encodeURIComponent(proposal.id)}/${encodeURIComponent(file.id)}`,
      textOnly: file.operation === EditOperation.UPDATE,
      additions: file.items
        .filter(item => isReviewItemPending(file, item))
        .reduce((sum, item) => sum + changedLines(item.insertedText), 0),
      deletions: file.items
        .filter(item => isReviewItemPending(file, item))
        .reduce((sum, item) => sum + changedLines(item.removedText), 0),
      pendingItemIds: file.items.filter(item => isReviewItemPending(file, item)).map(item => item.id),
      applicability: toProposalApplicability(file.applicability),
    })),
  };
}

function goalOwner(session: ChatSession): GoalChat {
  const { accountProvider, accountId } = session.summary;
  return { id: session.id, accountProvider, accountId };
}

function changedLines(text: string): number {
  return text ? text.replace(/(?:\r\n|\r|\n)$/u, '').split(/\r\n|\r|\n/u).length : 0;
}

function toRequestAttachments(attachments: readonly GlyphContextAttachment[]): ContextAttachment[] {
  return attachments
    .filter(
      (
        attachment,
      ): attachment is GlyphContextAttachment & {
        readonly kind: Exclude<
          GlyphContextAttachmentKind,
          GlyphContextAttachmentKind.RULE | GlyphContextAttachmentKind.SKILL
        >;
      } => attachment.kind !== GlyphContextAttachmentKind.RULE && attachment.kind !== GlyphContextAttachmentKind.SKILL,
    )
    .map(attachment => ({
      path: attachment.path,
      text: attachment.text,
      revision: attachment.contentRevision,
      source: {
        kind: attachment.kind,
        uri: attachment.uri,
        version: attachment.token?.version ?? attachment.sourceVersion ?? 0,
        revision: attachment.sourceRevision ?? attachment.contentRevision,
        ...(attachment.range ? { range: attachment.range } : {}),
        ...(attachment.side ? { side: attachment.side } : {}),
        ...(attachment.folderListing && { folderListing: attachment.folderListing }),
        ...(attachment.projectFile && { projectFile: attachment.projectFile }),
      },
      byteOrderMark: false,
      byteLength: Buffer.byteLength(attachment.text),
    }));
}

function toInstructionSources(
  sources: readonly AgentInstructionSource[],
  historical = false,
  referenceResources?: (path: string) => NonNullable<GlyphInstructionSource['referenceResources']>,
  paths?: AgentInstructionCatalog['paths'],
): readonly GlyphInstructionSource[] {
  return sources.map(source => ({
    id: source.id,
    kind: source.kind,
    ...(source.legacyIds && source.kind !== AgentInstructionSourceKind.GLYPH_USER_RULE
      ? { legacyIds: source.legacyIds }
      : {}),
    label: source.label,
    path: source.path,
    scope: source.scope,
    status: source.status,
    ...(source.name === undefined ? {} : { name: source.name }),
    ...(source.description === undefined ? {} : { description: source.description }),
    ...(source.activation === undefined ? {} : { activation: source.activation }),
    ...(source.globs === undefined ? {} : { globs: source.globs }),
    ...(source.enabled === undefined ? {} : { enabled: source.enabled }),
    ...(source.references === undefined ? {} : { references: source.references }),
    ...(referenceResources && source.kind !== AgentInstructionSourceKind.GLYPH_USER_RULE && source.references?.length
      ? { referenceResources: source.references.flatMap(path => referenceResources(path)) }
      : {}),
    ...(source.revision === undefined ? {} : { revision: source.revision }),
    ...((historical || source.kind === AgentInstructionSourceKind.GLYPH_USER_RULE) && source.content !== undefined
      ? { content: source.content }
      : {}),
    ...(source.uri === undefined ? {} : { uri: source.uri }),
    ...(paths && source.uri && source.kind !== AgentInstructionSourceKind.GLYPH_USER_RULE
      ? { caseSensitive: paths.caseSensitive(source.path) }
      : {}),
    ...(source.kind === AgentInstructionSourceKind.GLYPH_USER_RULE
      ? {
          managementPath: source.path.replace(/^~\/\.glyph\//u, ''),
          ...(source.sourceRevision === undefined ? {} : { managementRevision: source.sourceRevision }),
        }
      : {}),
    ...(source.message === undefined ? {} : { message: source.message }),
  }));
}

function toTurnContext(context: TurnContextSnapshot) {
  return {
    ...(context.skills?.length ? { skills: context.skills } : {}),
    sources: toInstructionSources(context.sources, true),
    activations: context.activations,
    candidates: context.candidates.map(({ id, name, description }) => ({ id, name, description })),
  };
}

function toProposalApplicability(state: string): GlyphProposalApplicability {
  const normalized = state.toLowerCase();
  return isEnumValue(GlyphProposalApplicability, normalized) ? normalized : GlyphProposalApplicability.STALE;
}

/** Composer chips are serialized as text, but their names do not make model requests. */
function modelRequestProse(text: string, options?: ChatTurnOptions): string {
  const spans = [...(options?.attachmentSpans ?? []), ...(options?.referenceSpans ?? [])];
  let prose = text;
  for (const { from, to } of spans) {
    if (from < text.length) {
      const end = Math.min(to, text.length);
      prose = prose.slice(0, from) + '\n'.repeat(end - from) + prose.slice(end);
    }
  }
  return prose;
}

function isCollaborationRun(runId: string | undefined): boolean {
  return (
    runId?.startsWith(AGENT_MESSAGE_RUN_PREFIX) === true || runId?.startsWith(DELEGATION_RESULT_RUN_PREFIX) === true
  );
}
