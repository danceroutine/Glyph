import { DEFAULT_SUBAGENT_LIMIT } from '#vs/platform/glyph/chat/SubagentLimit.js';
import { GlyphProfileSettings } from './GlyphProfileSettings.js';
import { resolveInstructionId } from '#vs/platform/glyph/instructions/resolveInstructionId.js';
import type { GlyphSkillDraft, GlyphSkillSource } from '#glyph/protocol/events/GlyphSkillManagement.js';
import type { AgentReviewInput } from '#vs/platform/glyph/reviewing/AgentReview.js';
import { GlyphShellTerminals } from './GlyphShellTerminals.js';
import { BrowserViewUri } from '#vs/platform/browserView/common/browserViewUri.js';
import type { GlyphReviewCommand } from '#glyph/workbench/GlyphReviewCommand.js';
import { GlyphFollowUpBehavior } from '#glyph/workbench/GlyphFollowUpBehavior.js';
import { IClipboardService } from '#vs/platform/clipboard/common/clipboardService.js';
import { AgentModeID } from '#glyph/protocol/index.js';
import { IConfigurationService } from '#vs/platform/configuration/common/configuration.js';
import { restoreGlyphDraftReferences, restoreGlyphPrompt } from '#glyph/workbench/restoreGlyphPrompt.js';
import type { GlyphPlanRecord } from '#glyph/protocol/events/GlyphPlanRecord.js';
import type { GlyphPlanProgress } from '#glyph/protocol/events/GlyphPlanProgress.js';
import { GlyphPlanPromptIntent, toGlyphPlanPrompt } from '#glyph/workbench/GlyphPlanPrompt.js';
import { GlyphPlanInput } from './GlyphPlanEditor.js';
import { IEditorService } from '#vs/workbench/services/editor/common/editorService.js';
import { IOpenerService } from '#vs/platform/opener/common/opener.js';
import { URI } from '#vs/base/common/uri.js';
import type { GlyphTurnOptions } from '#glyph/protocol/events/GlyphAnnotation.js';
import { GlyphContextController } from './GlyphContextController.js';
import { GlyphContextError } from './GlyphContextError.js';
import { GlyphProposalReviewError } from './GlyphProposalReviewError.js';
import { GlyphDesktopErrorCode } from '#glyph/protocol/GlyphDesktopError.js';
import type { GlyphApprovalDecision } from '#glyph/protocol/GlyphApprovalDecision.js';
import { IStorageService, StorageScope, StorageTarget } from '#vs/platform/storage/common/storage.js';
import type { GlyphModelSummary } from '#glyph/protocol/events/GlyphModelSummary.js';
import {
  GlyphAccountStatus,
  getGlyphAccountStatusForGlyphAccountSummary,
} from '#glyph/workbench/GlyphAccountStatus.js';
import { Emitter } from '#vs/base/common/event.js';
import { captureGlyphPrompt, GlyphComposerState } from '#glyph/workbench/GlyphComposerState.js';
import { Disposable } from '#vs/base/common/lifecycle.js';
import { generateUuid } from '#vs/base/common/uuid.js';
import { IInstantiationService } from '#vs/platform/instantiation/common/instantiation.js';
import { IWorkspaceContextService } from '#vs/platform/workspace/common/workspace.js';
import { IWorkspaceTrustManagementService } from '#vs/platform/workspace/common/workspaceTrust.js';
import { IUserDataProfileService } from '#vs/workbench/services/userDataProfile/common/userDataProfile.js';
import { GlyphWorkbenchProjection } from '#glyph/workbench/GlyphWorkbenchProjection.js';
import { GlyphHostEventType, type GlyphHostEvent } from '#glyph/protocol/events/GlyphHostEvent.js';
import { GlyphRunStatus } from '#glyph/protocol/events/GlyphRunProjection.js';
import { GlyphHostStatus } from '#glyph/protocol/events/GlyphHostStatus.js';
import { GlyphWorkbenchCommandType, type GlyphWorkbenchCommand } from '#glyph/protocol/GlyphWorkbenchCommand.js';
import type {
  GlyphAttachmentResource,
  GlyphContextAttachment,
  GlyphFolderListing,
} from '#glyph/protocol/connection/GlyphContextAttachment.js';
import type { GlyphWorkspaceRoot } from '#glyph/protocol/connection/GlyphWorkspaceRoot.js';
import { GlyphDesktopClient } from '#vs/workbench/contrib/glyph/electron-browser/GlyphDesktopClient.js';
import { GlyphEditorRequestType } from '#glyph/protocol/editor/GlyphEditorRequest.js';
import { IViewsService } from '#vs/workbench/services/views/common/viewsService.js';
import { GlyphAccountManagement } from './GlyphAccountManagement.js';
import { GlyphProposalEditor } from './GlyphProposalEditor.js';
import { GlyphEditorAdapter } from './GlyphEditorAdapter.js';
import { GlyphTranscriptRole, type GlyphTranscriptEntry } from '#glyph/workbench/GlyphTranscriptEntry.js';
import { GLYPH_VIEW_ID, GlyphWorkbenchService } from '#vs/workbench/contrib/glyph/common/GlyphWorkbenchService.js';
import { GlyphWorkbenchStatus, type GlyphWorkbenchState } from '#glyph/workbench/GlyphWorkbenchState.js';
import { GlyphGoalReconciler, type GlyphGoalReconciliationSnapshot } from '#glyph/workbench/GlyphGoalReconciler.js';
import { GOAL_COMMAND_USAGE, parseGoalCommand } from '#glyph/workbench/parseGoalCommand.js';
import type { GlyphInstructionSource } from '#glyph/protocol/events/GlyphInstructionSource.js';

const SYNTHETIC_RUN_PREFIXES = ['shell-event:', 'goal-continuation:'];

/** Adapts the host's recoverable state and commands to the workbench interaction port. */
export class NativeGlyphWorkbenchService extends Disposable implements GlyphWorkbenchService {
  private readonly composers = new Map<string, GlyphComposerState>();
  private immediatePending = false;
  declare readonly _serviceBrand: undefined;
  private readonly changeEmitter = this._register(new Emitter<GlyphWorkbenchState>());
  readonly onDidChangeState = this.changeEmitter.event;
  private readonly projection = new GlyphWorkbenchProjection();
  readonly context: GlyphContextController;
  readonly accountManagement: GlyphAccountManagement;
  private readonly shellTerminals: GlyphShellTerminals;
  private readonly proposalEditor: GlyphProposalEditor;
  private readonly client: GlyphDesktopClient;
  private readonly profileSettings: GlyphProfileSettings;
  private selectionInitialized = false;
  private selectedChatId: string | undefined;
  private openChatIds: string[] = [];
  private archivedChatIds: string[] = [];
  private pinnedChatIds: string[] = [];
  private newChatDraft:
    | { readonly text: string; readonly createdAt: string; readonly references?: GlyphTurnOptions['referenceSpans'] }
    | undefined;
  private pendingRunId: string | undefined;
  private pendingCreation: string | undefined;
  private draftAccount: { readonly provider: string; readonly id: string } | undefined;
  private draftModel: string | undefined;
  private draftModels: readonly GlyphModelSummary[] = [];
  private catalogPending = false;
  private modelPending = false;
  private modelRevision = 0;
  private modelOperation: Promise<void> | undefined;
  private catalogOperation: Promise<void> | undefined;
  private catalogRevision = 0;
  private navigationRevision = 0;
  private navigationPending = false;
  private navigationError: string | undefined;
  private sending = false;
  private decidingProposal = false;
  private sessionChanged = false;
  private invalidationMessage = 'Workspace changed. Reload the window to reconnect Glyph.';
  private readonly profileId: string;
  private workspaceBinding: string;
  private readonly editor: GlyphEditorAdapter;
  private workspaceRefresh: Promise<void> | undefined;
  private workspaceBlocked = false;
  private workspaceRevision = 0;
  private attachmentRevision = 0;
  private catalogsAwaitingTrustSync = false;
  private workspaceMessage: string | undefined;
  private readonly prompts = new Map<string, string>();
  private readonly errors: GlyphTranscriptEntry[] = [];
  private catalogDirty = false;
  private catalogRefresh: Promise<void> | undefined;
  private readonly goals = new GlyphGoalReconciler({
    snapshot: chatId => this.goalSnapshot(chatId),
    continueGoal: (chatId, goalId) => this.request({ type: GlyphWorkbenchCommandType.CONTINUE_GOAL, chatId, goalId }),
    onError: error => {
      this.report(error);
    },
  });
  constructor(
    @IStorageService private readonly storageService: IStorageService,
    @IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
    @IWorkspaceTrustManagementService private readonly workspaceTrustService: IWorkspaceTrustManagementService,
    @IInstantiationService instantiationService: IInstantiationService,
    @IUserDataProfileService private readonly userDataProfileService: IUserDataProfileService,
    @IEditorService private readonly editors: IEditorService,
    @IClipboardService private readonly clipboard: IClipboardService,
    @IOpenerService private readonly opener: IOpenerService,
    @IViewsService views: IViewsService,
    @IConfigurationService configuration: IConfigurationService,
  ) {
    super();
    this.profileSettings = this._register(new GlyphProfileSettings(storageService, configuration));
    this.shellTerminals = this._register(
      instantiationService.createInstance(GlyphShellTerminals, shell => {
        if (
          this.state.readOnly ||
          this.projection.state.shells?.some(value => value.id === shell.id && value.running) !== true
        )
          return;
        void this.stopShell(shell.chatId, shell.id).catch(error => {
          this.report(error);
        });
      }),
    );
    const savedChat = this.storageService.get('glyph.selectedChat', StorageScope.WORKSPACE);
    this.selectionInitialized = savedChat !== undefined;
    this.selectedChatId = (savedChat ?? '') || undefined;
    const savedTabs = this.storageService.getObject<object>('glyph.openChatTabs', StorageScope.WORKSPACE);
    this.openChatIds = Array.isArray(savedTabs)
      ? [...new Set(savedTabs.filter((id): id is string => typeof id === 'string'))]
      : [(savedChat ?? '') || ''];
    for (const key of ['archivedChatIds', 'pinnedChatIds'] as const) {
      const saved = this.storageService.getObject<object>(`glyph.${key}`, StorageScope.WORKSPACE);
      this[key] = Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
    }
    this.profileId = this.userDataProfileService.currentProfile.id;
    this.workspaceBinding = this.currentWorkspaceBinding();
    const editor = this._register(instantiationService.createInstance(GlyphEditorAdapter));
    this.editor = editor;
    this.client = this._register(
      new GlyphDesktopClient(async (request, checkMutation) => {
        if (request.type !== GlyphEditorRequestType.OPEN_ACCOUNT_AUTHORIZATION)
          return editor.handle(request, this.state.skillTargets, checkMutation);
        try {
          const url = new URL(request.url);
          if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid authorization URL.');
          await checkMutation();
          const opened = await this.opener.open(URI.parse(request.url), {
            allowCommands: false,
            allowContributedOpeners: false,
            openExternal: true,
          });
          return { operationId: request.operationId, ok: opened };
        } catch {
          return { operationId: request.operationId, ok: false };
        }
      }),
    );
    this.accountManagement = this._register(
      instantiationService.createInstance(GlyphAccountManagement, {
        accounts: () => this.projection.state.accounts,
        isReadOnly: () => this.projection.state.readOnly || this.workspaceBlocked,
        bindToWindow: () => {
          this.assertSessionBinding();
          const revision = this.workspaceRevision;
          return () => {
            this.assertWorkspaceRevision(revision);
          };
        },
        request: command => this.request(command),
        reveal: async () => {
          await views.openView(GLYPH_VIEW_ID, true);
        },
        useSignedInAccountForDraft: async () => {
          const selected = this.projection.state.selectedAccount;
          if (selected) await this.selectAccount(selected.provider, selected.id);
        },
      }),
    );
    this._register(
      this.accountManagement.onDidChange(() => {
        this.changeEmitter.fire(this.state);
      }),
    );
    this.context = this._register(
      instantiationService.createInstance(
        GlyphContextController,
        editor,
        () => this.composer,
        () => this.state.instructionSources ?? [],
        resource => this.resolveAttachmentResource(resource),
      ),
    );
    this.context.setSkillSources(
      () => this.state.skills ?? [],
      undefined,
      (id, manifestUri) => this.resolveHistoricalSkill(id, manifestUri),
    );
    this.context.setInstructionRefresh(
      invalidate => this.refreshInstructionSources(invalidate),
      () => this.state.instructionWatchRoots ?? [],
      id => this.resolveHistoricalRule(id),
    );
    this.proposalEditor = this._register(
      instantiationService.createInstance(GlyphProposalEditor, {
        state: () => this.state,
        composer: () => this.composer,
        report: (error: unknown) => {
          this.report(error);
        },
        annotate: async (
          chatId: string,
          annotation: import('#glyph/protocol/events/GlyphAnnotation.js').GlyphAnnotation,
        ) => {
          if (this.selectedChatId !== chatId) await this.openChat(chatId);
          const composer = this.composer;
          composer.registerAnnotationSource(annotation.sourceId, value => this.proposalEditor.revealAnnotation(value));
          const ordered = {
            ...annotation,
            order:
              Math.max(0, ...(composer.snapshot.document.options?.annotations ?? []).map(value => value.order)) + 1,
          };
          if (ordered.comment) composer.saveAnnotation(ordered);
          else composer.requestAnnotation(ordered);
        },
        read: (chatId: string, proposalId: string, fileId: string) =>
          this.request({ type: GlyphWorkbenchCommandType.READ_PROPOSAL_FILE, chatId, proposalId, fileId }),
        decide: (
          chatId: string,
          items: readonly { proposalId: string; itemId: string }[],
          accept: boolean,
          comment?: string,
        ) => this.decideProposalItems(chatId, items, accept, comment),
      }),
    );
    const savedDraft = this.storageService.getObject<{ text?: unknown; createdAt?: unknown; references?: unknown }>(
      'glyph.newChatDraft',
      StorageScope.WORKSPACE,
    );
    if (typeof savedDraft?.text === 'string' && savedDraft.text.trim() && typeof savedDraft.createdAt === 'string') {
      this.newChatDraft = { text: savedDraft.text, createdAt: savedDraft.createdAt };
      const composer = this.createComposer();
      this.composers.set('', composer);
      composer.setDocument(restoreGlyphDraftReferences(savedDraft.text, savedDraft.references, generateUuid));
    }
    this._register(
      this.onDidChangeState(() => {
        this.proposalEditor.changed();
      }),
    );
    this._register(
      this.onDidChangeState(() => {
        queueMicrotask(() => {
          this.flushQueues();
        });
      }),
    );
    this._register(
      this.profileSettings.onDidChange(() => {
        this.changeEmitter.fire(this.state);
      }),
    );
    this._register(
      this.profileSettings.onDidChangeSubagents(() => {
        if (this.invalidateChangedSession()) return;
        const { limit, models } = this.subagentPreferences();
        void this.client.updateSubagentPreferences(limit, models).catch(error => {
          this.report(error);
        });
      }),
    );
    this._register(this.workspaceContextService.onDidChangeWorkspaceFolders(() => this.invalidateChangedSession()));
    for (const event of [
      this.workspaceContextService.onDidChangeWorkspaceName,
      this.workspaceContextService.onDidChangeWorkbenchState,
    ]) {
      this._register(event(() => this.invalidateChangedSession()));
    }
    this._register(this.userDataProfileService.onDidChangeCurrentProfile(() => this.invalidateChangedSession()));
    this._register(
      this.client.onDidDisconnect(error => {
        this.attachmentRevision++;
        editor.invalidate();
        this.pendingRunId = undefined;
        this.goals.reset();
        this.projectHostEvent({
          type: GlyphHostEventType.HOST_STATUS,
          status: GlyphHostStatus.DISCONNECTED,
          message: error.message,
        });
        this.context.notifyInstructionsChanged();
        this.changeEmitter.fire(this.state);
      }),
    );
    this._register(
      this.client.onDidReceiveEvent(envelope => {
        if (this.invalidateChangedSession()) return;
        const event = envelope.event;
        const previousMode =
          event.type === GlyphHostEventType.CHAT_UPDATED
            ? this.projection.state.chats.find(chat => chat.id === event.chat.id)?.mode
            : undefined;
        this.projectHostEvent(event);
        switch (event.type) {
          case GlyphHostEventType.SKILL_REFERENCE_RESOLVED:
          case GlyphHostEventType.RULE_REFERENCE_RESOLVED:
          case GlyphHostEventType.ATTACHMENT_RESOURCE_RESOLVED:
          case GlyphHostEventType.ACCOUNT_MODELS:
            return;
          case GlyphHostEventType.PROPOSAL_PREVIEW:
            this.proposalEditor.acceptPreview(event.preview);
            return;
          case GlyphHostEventType.ACCOUNT_CHANGED:
            this.clearUnavailableDraftAccount();
            break;
          case GlyphHostEventType.HOST_STATUS:
            if (event.status === GlyphHostStatus.DISCONNECTED) {
              this.attachmentRevision++;
              this.context.notifyInstructionsChanged();
            }
            break;
          case GlyphHostEventType.SKILLS_CHANGED:
          case GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED:
            this.context.notifyInstructionsChanged();
            break;
          case GlyphHostEventType.INITIAL_STATE:
            this.clearUnavailableDraftAccount();
            this.context.notifyInstructionsChanged();
            if (
              !this.selectionInitialized ||
              (this.selectedChatId !== undefined &&
                this.selectedChatId !== '' &&
                !event.state.chats.some(chat => chat.id === this.selectedChatId))
            ) {
              const children = new Set(event.state.delegations?.map(task => task.childChatId));
              const restored = event.state.chats.find(chat => !children.has(chat.id))?.id;
              if (!this.selectionInitialized && restored) {
                const composer = this.composer;
                this.composers.delete('');
                this.composers.set(restored, composer);
                this.openChatIds = [...new Set(this.openChatIds.map(id => id || restored))];
              }
              this.selectChat(restored);
            }
            this.pendingRunId = undefined;
            break;
          case GlyphHostEventType.CHAT_UPDATED:
            if (event.chat.mode !== undefined && event.chat.mode !== previousMode)
              this.composers.get(event.chat.id)?.setMode(event.chat.mode);
            if (
              this.pendingCreation !== undefined &&
              this.pendingCreation !== '' &&
              event.creationId === this.pendingCreation
            ) {
              const composer =
                this.selectedChatId !== undefined && this.selectedChatId !== '' ? this.createComposer() : this.composer;
              if (this.selectedChatId === undefined || this.selectedChatId === '') {
                this.composers.delete('');
                this.openChatIds = this.openChatIds.map(id => (id === '' ? event.chat.id : id));
                this.syncNewChatDraft();
              }
              this.composers.set(event.chat.id, composer);
              this.selectChat(event.chat.id);
            }
            break;
          case GlyphHostEventType.CHAT_RESTORED: {
            const composer = this.composers.get(event.chatId);
            composer?.restoreDraft(
              restoreGlyphPrompt(
                event.draft,
                (kind, id) => {
                  if (kind === 'skill') return this.state.skills?.find(skill => skill.id === id);
                  const source = resolveInstructionId(this.state.instructionSources ?? [], id);
                  return source
                    ? {
                        name: source.name ?? source.path.split('/').at(-1)!,
                        ...(source.revision ? { revision: source.revision } : {}),
                      }
                    : undefined;
                },
                generateUuid,
              ),
            );
            break;
          }
          case GlyphHostEventType.RUN_STATE:
            if (event.run.runId === this.pendingRunId) this.pendingRunId = undefined;
            break;
          default:
            break;
        }
        this.shellTerminals.update(this.projection.state.shells ?? []);
        this.changeEmitter.fire(this.state);
      }),
    );
    this._register(
      this.workspaceTrustService.onDidChangeTrust(() => {
        if (this.invalidateChangedSession()) return;
        const revision = ++this.attachmentRevision;
        this.catalogsAwaitingTrustSync = true;
        this.retireContextCatalogs();
        editor.invalidate();
        this.changeEmitter.fire(this.state);
        void this.connect().catch(error => {
          if (revision === this.attachmentRevision) this.report(error);
        });
      }),
    );
    if (this.workspaceRoots().length > 0)
      void this.connect().catch(error => {
        this.report(error);
      });
  }

  refreshInstructionSources(invalidate = false): Promise<void> {
    if (this.catalogRefresh) {
      this.catalogDirty ||= invalidate;
      return this.catalogRefresh;
    }
    return (this.catalogRefresh = this.refreshCatalog());
  }

  createUserRule(
    name: string,
    activation: NonNullable<GlyphInstructionSource['activation']>,
    condition?: string,
  ): Promise<void> {
    return this.request({
      type: GlyphWorkbenchCommandType.CREATE_USER_RULE,
      name,
      activation,
      ...(condition === undefined ? {} : { condition }),
    });
  }

  setUserRuleEnabled(source: GlyphInstructionSource, enabled: boolean): Promise<void> {
    if (!source.managementPath || !source.managementRevision)
      return Promise.reject(new Error('This rule cannot be managed.'));
    return this.request({
      type: GlyphWorkbenchCommandType.SET_USER_RULE_ENABLED,
      path: source.managementPath,
      expectedRevision: source.managementRevision,
      enabled,
    });
  }

  deleteUserRule(source: GlyphInstructionSource): Promise<void> {
    if (!source.managementPath || !source.managementRevision)
      return Promise.reject(new Error('This rule cannot be managed.'));
    return this.request({
      type: GlyphWorkbenchCommandType.DELETE_USER_RULE,
      path: source.managementPath,
      expectedRevision: source.managementRevision,
    });
  }
  get followUpBehavior(): GlyphFollowUpBehavior {
    return this.profileSettings.followUpBehavior;
  }
  get composer(): GlyphComposerState {
    const key = this.selectedChatId ?? '';
    let composer = this.composers.get(key);
    if (!composer) this.composers.set(key, (composer = this.createComposer()));
    const chat = this.projection.state.chats.find(value => value.id === key);
    if (chat?.mode !== undefined) composer.hydrateMode(chat.mode);
    return composer;
  }
  get ideContext() {
    return this.context.ide;
  }
  async attachIdeContext(): Promise<void> {
    const composer = this.composer;
    const document = composer.snapshot.document;
    const attachments = await this.context.selectIdeContext();
    if (composer !== this.composer || document !== composer.snapshot.document)
      throw new Error('The active draft changed during capture. Choose the context again.');
    composer.insertAttachments(attachments);
  }
  attachSelection(): Promise<void> {
    return this.context.attachSelection();
  }
  async attachExplorerResources(resources: readonly string[], newChat: boolean): Promise<void> {
    this.assertSessionBinding();
    if (this.sending || this.navigationPending || this.immediatePending)
      throw new Error('Wait for the current chat transition.');
    const composer = this.composer;
    const document = composer.snapshot.document;
    const revision = this.navigationRevision;
    const attachments = await this.context.captureResources(resources);
    this.assertSessionBinding();
    if (composer !== this.composer || document !== composer.snapshot.document || revision !== this.navigationRevision)
      throw new Error('The active draft changed during capture. Choose the context again.');
    if (this.sending || this.navigationPending || this.immediatePending)
      throw new Error('Wait for the current chat transition.');
    if (newChat) {
      this.newChat();
      this.composer.restoreDraft({ parts: [], from: 0, to: 0, options: {} });
    }
    this.composer.insertAttachments(attachments);
  }
  previewSkill(
    targetId: string,
    input: {
      readonly source?: GlyphSkillSource;
      readonly draft?: GlyphSkillDraft;
      readonly replaceId?: string;
      readonly removeId?: string;
    },
  ): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.PREVIEW_SKILL, targetId, ...input });
  }
  async previewLocalSkill(
    targetId: string,
    selectPath: () => Promise<string | undefined>,
    replaceId?: string,
  ): Promise<void> {
    this.assertSessionBinding();
    const revision = this.attachmentRevision;
    const path = await selectPath();
    if (path === undefined) return;
    this.assertAttachmentRevision(revision);
    await this.previewSkill(targetId, {
      source: { kind: 'local', path },
      ...(replaceId ? { replaceId } : {}),
    });
  }

  applySkill(previewId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.APPLY_SKILL, previewId });
  }
  discardSkillPreview(previewId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.DISCARD_SKILL_PREVIEW, previewId });
  }
  setSkillEnabled(skillId: string, enabled: boolean): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.SET_SKILL_ENABLED, skillId, enabled });
  }
  refreshSkills(): Promise<void> {
    return this.refreshInstructionSources();
  }
  copyText(text: string): Promise<void> {
    return this.clipboard.writeText(text);
  }

  async openLink(href: string): Promise<void> {
    if (href.startsWith('glyph-skill:')) {
      await this.context.openAttachment({ uri: href, path: '' });
      return;
    }
    if (href.startsWith('glyph-instruction:')) {
      const id = decodeURIComponent(href.slice('glyph-instruction:'.length));
      await this.context.openInstruction(id);
      return;
    }
    if (/^https?:\/\//iu.test(href)) {
      const url = new URL(href);
      if (url.username || url.password) throw new Error('Web links cannot contain embedded credentials.');
      if (this.profileSettings.preferIntegratedBrowser) {
        await this.editors.openEditor({
          resource: BrowserViewUri.forId(generateUuid()),
          options: { pinned: true, viewState: { url: url.href } },
        });
      } else {
        await this.opener.open(URI.parse(url.href), { allowCommands: false, openExternal: true });
      }
      return;
    }
    const path = href.replace(/#L\d+(?:-L?\d+)?$/u, '');
    const root = this.workspaceContextService.getWorkspace().folders.at(0);
    if (root === undefined || /^(?:[a-z]+:|\/)|(?:^|\/)\.\.(?:\/|$)/iu.test(path))
      throw new GlyphContextError(GlyphDesktopErrorCode.NOT_FOUND, 'This link is not a workspace path.');
    await this.editors.openEditor({ resource: URI.joinPath(root.uri, path) });
  }

  get state(): GlyphWorkbenchState & { readonly openChatIds: readonly string[] } {
    const { selectedAccount: _account, selectedModel: _model, models: _models, ...snapshot } = this.projection.state;
    const runs = snapshot.runs.filter(run => run.chatId === this.selectedChatId);
    const active = runs.find(run => isActive(run.status));
    const builds = this.planBuilds();
    const transcript: GlyphTranscriptEntry[] = runs.flatMap(run => {
      if (run.admissionFailed)
        return run.terminalMessage
          ? [{ id: `${run.runId}:terminal`, role: GlyphTranscriptRole.DIAGNOSTIC, text: run.terminalMessage }]
          : [];
      const prompt = run.userText ?? this.prompts.get(run.runId);
      return [
        ...(prompt !== undefined && prompt !== ''
          ? [
              {
                id: `${run.options?.turnId ?? run.runId}:user`,
                role: SYNTHETIC_RUN_PREFIXES.some(prefix => (run.options?.turnId ?? run.runId).startsWith(prefix))
                  ? GlyphTranscriptRole.DIAGNOSTIC
                  : GlyphTranscriptRole.USER,
                text: prompt,
                ...(run.createdAt !== undefined && run.createdAt !== '' ? { createdAt: run.createdAt } : {}),
                ...(!active && !this.sending && run.checkpointTurnId !== undefined && run.checkpointTurnId !== ''
                  ? { checkpointTurnId: run.checkpointTurnId }
                  : {}),
                ...(run.options ? { options: run.options } : {}),
                ...(run.attachments ? { attachments: run.attachments } : {}),
              },
            ]
          : []),
        ...(run.steering ?? []).map(message => ({
          ...message,
          ...(message.rejection ? { attachmentError: message.rejection } : {}),
          role: GlyphTranscriptRole.USER,
          steering: true,
        })),
        {
          id: run.options?.turnId ?? run.runId,
          role: GlyphTranscriptRole.ASSISTANT,
          text: run.text,
          ...(run.modeSwaps ? { modeSwaps: run.modeSwaps } : {}),
          ...(run.questionResponses ? { questionResponses: run.questionResponses } : {}),
          ...(run.createdAt !== undefined && run.createdAt !== '' ? { createdAt: run.createdAt } : {}),
          ...(!active && !this.sending && run.checkpointTurnId !== undefined && run.checkpointTurnId !== ''
            ? { checkpointTurnId: run.checkpointTurnId }
            : {}),
          ...(run.usage ? { usage: run.usage } : {}),
          ...(run.context ? { context: run.context } : {}),
          progress: {
            reasoning: run.reasoning,
            tools: run.tools,
            status: run.status,
            ...(run.compactingContext ? { compactingContext: true } : {}),
          },
        },
        ...(run.terminalMessage !== undefined && run.terminalMessage !== ''
          ? [{ id: `${run.runId}:terminal`, role: GlyphTranscriptRole.DIAGNOSTIC, text: run.terminalMessage }]
          : []),
      ];
    });
    if (this.pendingRunId !== undefined && this.pendingRunId !== '' && this.prompts.has(this.pendingRunId))
      transcript.push({
        id: `${this.pendingRunId}:user`,
        role: GlyphTranscriptRole.USER,
        text: this.prompts.get(this.pendingRunId)!,
      });
    return {
      ...snapshot,
      readOnly: snapshot.readOnly || this.workspaceBlocked || this.sessionChanged,
      workspaceRetryable: this.workspaceBlocked && !this.workspaceRefresh && this.workspaceRoots().length > 0,
      openChatIds: [...new Set([...this.openChatIds, this.selectedChatId ?? ''])].filter(
        id => !id || snapshot.chats.some(chat => chat.id === id),
      ),
      archivedChatIds: this.archivedChatIds,
      pinnedChatIds: this.pinnedChatIds,
      ...(this.newChatDraft ? { newChatDraft: this.newChatDraft } : {}),
      models: this.draftModels,
      ...(this.draftAccount ? { selectedAccount: this.draftAccount } : {}),
      ...(this.draftModel !== undefined && this.draftModel !== '' ? { selectedModel: this.draftModel } : {}),
      catalogPending: this.catalogPending || this.modelPending,
      ...this.accountManagement.state,
      navigationPending: this.navigationPending || this.sending || this.workspaceBlocked,
      ...(this.workspaceMessage !== undefined && this.workspaceMessage !== ''
        ? { workspaceMessage: this.workspaceMessage }
        : {}),
      ...(this.navigationError !== undefined && this.navigationError !== ''
        ? { navigationError: this.navigationError }
        : {}),
      ...(builds.length > 0 ? { buildingPlanIds: builds.map(plan => plan.id) } : {}),
      status: this.workbenchStatus(active?.status),
      transcript: [
        ...transcript,
        ...this.projection.diagnostics.map((text, index) => ({
          id: `host:${index}`,
          role: GlyphTranscriptRole.DIAGNOSTIC,
          text,
        })),
        ...this.errors,
      ],
      usage: this.projection.usage,
      ...(this.selectedChatId !== undefined && this.selectedChatId !== ''
        ? { selectedChatId: this.selectedChatId }
        : {}),
    };
  }

  async connect(): Promise<void> {
    if (this.workspaceBlocked && !this.workspaceRefresh && this.workspaceRoots().length > 0) this.refreshWorkspace();
    if (this.workspaceRefresh) await this.workspaceRefresh;
    this.assertSessionBinding();
    const workspaceRevision = this.workspaceRevision;
    const attachmentRevision = this.attachmentRevision;
    await this.attachCurrentWorkspace(attachmentRevision);
    this.assertWorkspaceRevision(workspaceRevision);
    // The client coalesces trust changes during connection. The newest caller
    // owns hydration under the acknowledged attachment.
    if (attachmentRevision !== this.attachmentRevision) return;
    await this.hydrateSelectedChat();
    if (
      (this.selectedChatId === undefined || this.selectedChatId === '') &&
      !this.draftAccount &&
      !this.catalogPending
    ) {
      const account = this.projection.state.accounts.find(
        value => getGlyphAccountStatusForGlyphAccountSummary(value) === GlyphAccountStatus.CONNECTED,
      );
      if (account) await this.selectAccount(account.provider, account.id);
    }
  }

  async selectMode(mode: AgentModeID): Promise<void> {
    const composer = this.composer;
    if (this.selectedChatId !== undefined && this.selectedChatId !== '')
      await this.request({ type: GlyphWorkbenchCommandType.SET_CHAT_MODE, chatId: this.selectedChatId, mode });
    composer.setMode(mode);
  }

  async viewPlan(chatId: string, plan: GlyphPlanRecord): Promise<void> {
    this.composer.registerAnnotationSource(plan.id, async () => {
      await this.viewPlan(chatId, plan);
      return undefined;
    });
    const read = () => {
      const chat = this.state.chats.find(chat => chat.id === chatId);
      const current = chat?.plans?.findLast(value => value.id === plan.id) ?? plan;
      return {
        plan: current,
        modelLabel: this.state.models.find(model => model.slug === chat?.modelSlug)?.name ?? chat?.modelSlug,
        disabled: this.state.readOnly || this.state.runs.some(run => run.chatId === chatId && isActive(run.status)),
        building: !!current.build,
        agents: current.agents.map(agent => ({
          ...agent,
          title: this.state.chats.find(candidate => candidate.id === agent.chatId)?.title ?? 'Chat unavailable',
        })),
      };
    };
    await this.editors.openEditor(
      new GlyphPlanInput(
        read,
        {
          update: value => this.request({ type: GlyphWorkbenchCommandType.UPDATE_PLAN, chatId, plan: value }),
          setTodo: (todoId, completed) => this.setPlanTodo(chatId, plan.id, todoId, completed),
          build: newChat => this.buildPlan(chatId, read().plan, newChat),
          stopBuild: () => this.stopPlanBuild(chatId, plan.id),
          newAgent: async () => {
            await this.linkPlanChat(chatId, read().plan);
          },
          openChat: id => this.openChat(id),
          openLink: href => this.openLink(href),
          copyText: text => this.copyText(text),
        },
        listener => this.onDidChangeState(listener),
      ),
      { pinned: true },
    );
  }

  async setPlanTodo(chatId: string, planId: string, todoId: string, completed: boolean): Promise<void> {
    await this.request({ type: GlyphWorkbenchCommandType.SET_PLAN_TODO, chatId, planId, todoId, completed });
  }

  async stopPlanBuild(chatId: string, planId: string): Promise<void> {
    await this.request({ type: GlyphWorkbenchCommandType.STOP_PLAN_BUILD, chatId, planId });
  }

  async buildPlan(chatId: string, plan: GlyphPlanRecord, newChat = false): Promise<void> {
    const workspaceRevision = this.workspaceRevision;
    const latest = this.state.chats.find(chat => chat.id === chatId)?.plans?.findLast(value => value.id === plan.id);
    if (!latest || latest.revision !== plan.revision)
      throw new GlyphContextError(
        GlyphDesktopErrorCode.NOT_FOUND,
        'The plan changed. Review its current revision before building.',
      );
    let targetChatId = chatId;
    let composer: GlyphComposerState;
    if (newChat) {
      const chat = this.state.chats.find(value => value.id === chatId)!;
      targetChatId = await this.createChatTarget(chat.accountProvider, chat.accountId, chat.modelSlug);
      this.assertWorkspaceRevision(workspaceRevision);
      composer = this.composers.get(targetChatId)!;
    } else {
      if (this.selectedChatId !== chatId) await this.openChat(chatId);
      this.assertWorkspaceRevision(workspaceRevision);
      if (this.selectedChatId !== chatId || this.navigationPending)
        throw new Error(this.navigationError ?? 'The plan chat could not be selected. Try building again.');
      composer = this.composer;
    }
    await this.request({
      type: GlyphWorkbenchCommandType.SET_CHAT_MODE,
      chatId: targetChatId,
      mode: AgentModeID.AGENT,
    });
    this.assertWorkspaceRevision(workspaceRevision);
    composer.setMode(AgentModeID.AGENT);
    const document = composer.snapshot.document;
    const text = `\n\n${toGlyphPlanPrompt(GlyphPlanPromptIntent.BUILD, plan)}`;
    composer.setDocument({ ...document, parts: [...document.parts, { type: 'text', text }] });
    await this.request({
      type: GlyphWorkbenchCommandType.LINK_PLAN,
      chatId,
      planId: plan.id,
      targetChatId,
      role: 'Builder',
    });
    this.assertWorkspaceRevision(workspaceRevision);
    const planBuild = {
      planId: plan.id,
      revision: plan.revision,
      title: plan.title,
      sourceChatId: chatId,
      todos: plan.todos.map(todo => ({ ...todo })),
    };
    await composer.submit(async (submittedText, attachments, options) => {
      if (this.immediatePending) throw new Error('Waiting for the current response to stop.');
      await this.sendToChat(submittedText, attachments, { ...options, planBuild }, targetChatId);
    });
  }

  async send(
    text: string,
    attachments: readonly GlyphContextAttachment[] = [],
    options: GlyphTurnOptions = {},
    promptOrigin?: 'workbench_action',
  ): Promise<void> {
    if (this.immediatePending) throw new Error('Waiting for the current response to stop.');
    await this.sendToChat(text, attachments, options, undefined, promptOrigin);
  }
  async sendImmediately(
    text: string,
    attachments: readonly GlyphContextAttachment[] = [],
    options: GlyphTurnOptions = {},
  ): Promise<void> {
    this.assertSessionBinding();
    if (this.immediatePending || this.navigationPending) throw new Error('A chat transition is already in progress.');
    const chatId = this.selectedChatId;
    const workspaceRevision = this.workspaceRevision;
    const run = this.projection.state.runs.find(value => value.chatId === chatId && isActive(value.status));
    this.immediatePending = true;
    try {
      if (run) {
        await this.request({ type: GlyphWorkbenchCommandType.CANCEL_RUN, chatId: run.chatId, runId: run.runId });
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            listener.dispose();
            reject(new Error('The response has not stopped yet. Your message was retained.'));
          }, 30000);
          const check = () => {
            if (this.projection.status === GlyphHostStatus.DISCONNECTED || this.sessionChanged) {
              clearTimeout(timeout);
              listener.dispose();
              reject(new Error('Glyph disconnected while stopping the response.'));
              return;
            }
            if (!this.projection.state.runs.some(value => value.runId === run.runId && isActive(value.status))) {
              clearTimeout(timeout);
              listener.dispose();
              resolve();
            }
          };
          const listener = this.onDidChangeState(check);
          check();
        });
      }
      this.assertWorkspaceRevision(workspaceRevision);
      await this.sendToChat(text, attachments, options, chatId);
    } finally {
      this.immediatePending = false;
      queueMicrotask(() => {
        this.flushQueues();
      });
    }
  }

  async steer(
    text: string,
    attachments: readonly GlyphContextAttachment[] = [],
    options: GlyphTurnOptions = {},
  ): Promise<void> {
    this.assertSessionBinding();
    const unavailableMessage = attachments
      .map(value => value.unavailable)
      .find(message => message !== undefined && message !== '');
    if (unavailableMessage !== undefined) throw new Error(unavailableMessage);
    const run = this.projection.state.runs.find(
      value => value.chatId === this.selectedChatId && isActive(value.status),
    );
    if (!run || this.navigationPending) throw new Error('There is no active response to steer.');
    if (this.projection.state.readOnly) throw new Error('Another window owns this workspace’s Glyph session.');
    const { promptOrigin, ...turnOptions } = options;
    await this.request({
      type: GlyphWorkbenchCommandType.STEER,
      chatId: run.chatId,
      runId: run.runId,
      messageId: generateUuid(),
      text: text.trim(),
      attachments,
      options: turnOptions,
      ...(promptOrigin ? { promptOrigin } : {}),
    });
  }

  async startAgentReview(review: AgentReviewInput): Promise<void> {
    const chat = this.state.chats.find(chat => chat.id === this.selectedChatId);
    const account = chat ? { provider: chat.accountProvider, id: chat.accountId } : this.state.selectedAccount;
    const model = chat?.modelSlug ?? this.state.selectedModel;
    if (!account || model === undefined || model === '')
      throw new Error('Choose an account and model before reviewing.');
    await this.request({
      type: GlyphWorkbenchCommandType.START_AGENT_REVIEW,
      review,
      model: { accountProvider: account.provider, accountId: account.id, model },
    });
  }
  cancelAgentReview(reviewId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.CANCEL_AGENT_REVIEW, reviewId });
  }
  dismissAgentReviewFinding(reviewId: string, findingId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.DISMISS_AGENT_REVIEW_FINDING, reviewId, findingId });
  }

  cancelRun(chatId: string, runId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.CANCEL_RUN, chatId, runId });
  }

  cancel(): void {
    if (this.composer.snapshot.queued.length > 0) this.composer.pauseQueue();
    const run = this.projection.state.runs.find(run => run.chatId === this.selectedChatId && isActive(run.status));
    const runId = run?.runId ?? this.pendingRunId;
    if (runId === undefined || runId === '' || this.selectedChatId === undefined || this.selectedChatId === '') return;
    void this.request({ type: GlyphWorkbenchCommandType.CANCEL_RUN, chatId: this.selectedChatId, runId }).catch(
      error => {
        this.report(error);
      },
    );
  }

  /** Draft setup belongs to this window; saved chats retain their original account/model. */
  async listAccountModels(accountProvider: string, accountId: string): Promise<readonly GlyphModelSummary[]> {
    const revision = this.workspaceRevision;
    const lookupId = generateUuid();
    let models: readonly GlyphModelSummary[] | undefined;
    const listener = this.client.onDidReceiveEvent(({ event }) => {
      if (event.type === GlyphHostEventType.ACCOUNT_MODELS && event.lookupId === lookupId) models = event.models;
    });
    try {
      await this.request({ type: GlyphWorkbenchCommandType.LIST_ACCOUNT_MODELS, accountProvider, accountId, lookupId });
      this.assertWorkspaceRevision(revision);
      if (!models) throw new Error('Glyph could not load this account’s models.');
      return models;
    } finally {
      listener.dispose();
    }
  }

  async selectAccount(provider: string, accountId: string): Promise<void> {
    this.assertSessionBinding();
    if (this.selectedChatId !== undefined && this.selectedChatId !== '') return;
    const revision = ++this.catalogRevision;
    this.modelOperation = undefined;
    this.modelRevision++;
    this.modelPending = false;
    this.draftAccount = { provider, id: accountId };
    this.draftModel = undefined;
    this.draftModels = [];
    this.catalogPending = true;
    this.navigationError = undefined;
    this.changeEmitter.fire(this.state);
    return (this.catalogOperation = this.loadModels(provider, accountId, revision));
  }
  async selectModel(model: string): Promise<void> {
    this.assertSessionBinding();
    this.modelPending = true;
    this.changeEmitter.fire(this.state);
    return (this.modelOperation = this.changeModel(model, this.catalogRevision, ++this.modelRevision));
  }

  async moveQueuedToNewChat(id: string): Promise<void> {
    this.assertSessionBinding();
    if (this.sending || this.navigationPending || this.immediatePending)
      throw new Error('Wait for the current chat transition.');
    const source = this.composer;
    const message = source.snapshot.queued.find(value => value.id === id);
    if (!message || source.snapshot.queueSubmitting !== undefined || source.snapshot.editingQueuedMessage !== undefined)
      return;
    this.newChat();
    this.composer.restoreDraft(structuredClone(message.document));
    source.removeQueued(id);
    this.composer.focus();
  }

  newChat(): void {
    if (this.invalidateChangedSession() || this.workspaceBlocked) return;
    if (this.sending) return;
    this.navigationRevision++;
    this.navigationPending = false;
    this.navigationError = undefined;
    this.selectChat(undefined);
    this.changeEmitter.fire(this.state);
    void this.connect().catch(error => {
      this.report(error);
    });
  }

  async setChatArchived(chatId: string, archived: boolean): Promise<void> {
    if (this.state.readOnly || this.navigationPending || this.sending) return;
    if (archived) await this.closeChat(chatId);
    this.archivedChatIds = this.archivedChatIds.filter(id => id !== chatId);
    if (archived) this.archivedChatIds.push(chatId);
    this.storageService.store(
      'glyph.archivedChatIds',
      this.archivedChatIds,
      StorageScope.WORKSPACE,
      StorageTarget.MACHINE,
    );
    this.changeEmitter.fire(this.state);
  }
  setChatPinned(chatId: string, pinned: boolean): void {
    this.pinnedChatIds = this.pinnedChatIds.filter(id => id !== chatId);
    if (pinned) this.pinnedChatIds.push(chatId);
    this.storageService.store('glyph.pinnedChatIds', this.pinnedChatIds, StorageScope.WORKSPACE, StorageTarget.MACHINE);
    this.changeEmitter.fire(this.state);
  }

  async closeChat(chatId: string): Promise<void> {
    if (this.sending || this.navigationPending || this.state.readOnly) return;
    const tabs = this.state.openChatIds;
    const index = tabs.indexOf(chatId);
    if (index < 0) return;
    const remaining = tabs.filter(id => id !== chatId);
    if ((this.selectedChatId ?? '') === chatId) {
      const parent = this.state.delegations?.find(task => task.childChatId === chatId)?.parentChatId;
      const next = parent ?? remaining[Math.min(index, remaining.length - 1)];
      if (parent && !remaining.includes(parent)) remaining.push(parent);
      if (next) await this.openChat(next);
      else this.newChat();
      if (next && this.selectedChatId !== next) return;
    }
    this.openChatIds = remaining.length > 0 ? [...remaining] : [''];
    this.persistChatTabs();
    this.changeEmitter.fire(this.state);
  }

  async createChat(provider: string, accountId: string, model: string): Promise<void> {
    await this.createChatTarget(provider, accountId, model);
  }

  async branchChat(chatId: string, turnId: string): Promise<void> {
    const creationId = generateUuid();
    if (this.pendingCreation !== undefined && this.pendingCreation !== '') return;
    this.pendingCreation = creationId;
    try {
      await this.request({ type: GlyphWorkbenchCommandType.BRANCH_CHAT, chatId, turnId, creationId });
    } finally {
      this.pendingCreation = undefined;
    }
  }

  async restoreCheckpoint(chatId: string, turnId: string): Promise<void> {
    await this.request({ type: GlyphWorkbenchCommandType.RESTORE_CHECKPOINT, chatId, turnId });
  }

  stopDelegation(chatId: string, delegationId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.STOP_DELEGATION, chatId, delegationId });
  }

  authorizeChatPeers(chatId: string, peerIds: readonly string[]): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.AUTHORIZE_CHAT_PEERS, chatId, peerIds });
  }

  async openChat(chatId: string): Promise<void> {
    if (this.sending) return;
    const revision = ++this.navigationRevision;
    this.navigationPending = true;
    this.navigationError = undefined;
    this.changeEmitter.fire(this.state);
    try {
      await this.request({ type: GlyphWorkbenchCommandType.OPEN_CHAT, chatId });
      this.assertSessionBinding();
      if (revision === this.navigationRevision) this.selectChat(chatId);
    } catch (error) {
      if (revision === this.navigationRevision)
        this.navigationError = error instanceof Error ? error.message : String(error);
    } finally {
      if (revision === this.navigationRevision) {
        this.navigationPending = false;
        this.changeEmitter.fire(this.state);
      }
    }
  }

  writeShellInput(chatId: string, sessionId: string, input: string, appendNewline: boolean): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.WRITE_SHELL_INPUT, chatId, sessionId, input, appendNewline });
  }

  async openShell(chatId: string, sessionId: string): Promise<void> {
    this.assertSessionBinding();
    const shell = this.projection.state.shells?.find(value => value.id === sessionId && value.chatId === chatId);
    if (!shell) throw new Error('This background terminal is no longer available.');
    await this.shellTerminals.open(shell);
  }

  stopShell(chatId: string, sessionId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.STOP_SHELL_SESSION, chatId, sessionId });
  }

  pauseGoal(chatId: string, goalId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.PAUSE_GOAL, chatId, goalId });
  }

  resumeGoal(chatId: string, goalId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.RESUME_GOAL, chatId, goalId });
  }

  clearGoal(chatId: string, goalId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.CLEAR_GOAL, chatId, goalId });
  }

  answerQuestion(chatId: string, runId: string, questionId: string, answer: unknown): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.ANSWER_QUESTION, chatId, runId, questionId, answer });
  }

  decideApproval(chatId: string, runId: string, approvalId: string, decision: GlyphApprovalDecision): Promise<void> {
    return this.request({
      type: GlyphWorkbenchCommandType.DECIDE_APPROVAL,
      chatId,
      runId,
      approvalId,
      decision,
    });
  }

  executeReviewCommand(command: GlyphReviewCommand): void {
    this.proposalEditor.executeCommand(command);
  }

  reviewProposalFile(chatId: string, proposalId: string, fileId: string): Promise<void> {
    return this.proposalEditor.open(chatId, proposalId, fileId);
  }

  async decideProposalItems(
    chatId: string,
    items: readonly { readonly proposalId: string; readonly itemId: string }[],
    accept: boolean,
    comment?: string,
  ): Promise<void> {
    if (this.decidingProposal)
      throw new GlyphProposalReviewError(
        GlyphDesktopErrorCode.CHAT_BUSY,
        'Another review decision is still being saved.',
      );
    this.decidingProposal = true;
    try {
      for (const item of accept ? items : items.toReversed()) {
        if (accept) await this.acceptProposalItem(chatId, item.proposalId, item.itemId);
        else await this.rejectProposalItem(chatId, item.proposalId, item.itemId, comment);
      }
    } finally {
      this.decidingProposal = false;
    }
    await this.proposalEditor.refresh();
  }

  acceptProposalItem(chatId: string, proposalId: string, itemId: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.ACCEPT_PROPOSAL_ITEM, chatId, proposalId, itemId });
  }

  rejectProposalItem(chatId: string, proposalId: string, itemId: string, comment?: string): Promise<void> {
    return this.request({ type: GlyphWorkbenchCommandType.REJECT_PROPOSAL_ITEM, chatId, proposalId, itemId, comment });
  }

  override dispose(): void {
    this.sessionChanged = true;
    super.dispose();
  }

  private async refreshCatalog(): Promise<void> {
    try {
      do {
        this.catalogDirty = false;
        try {
          await this.request({ type: GlyphWorkbenchCommandType.REFRESH_CONTEXT_CATALOGS });
        } catch (error) {
          this.report(error);
          if (!this.catalogDirty) throw error;
        }
      } while (this.catalogDirty);
    } finally {
      this.catalogRefresh = undefined;
    }
  }

  private createComposer(): GlyphComposerState {
    const composer = new GlyphComposerState();
    composer.provideTurnOptions(() => {
      const chatId = [...this.composers].find(([, value]) => value === composer)?.[0];
      const planProgress = chatId ? this.planProgress(chatId) : undefined;
      return planProgress ? { planProgress } : undefined;
    });
    this._register({
      dispose: composer.subscribe(() => {
        queueMicrotask(() => {
          this.flushQueues();
        });
      }),
    });
    this._register({
      dispose: composer.subscribe(() => {
        if (this.composers.get('') === composer && this.syncNewChatDraft()) this.changeEmitter.fire(this.state);
      }),
    });
    return composer;
  }

  private syncNewChatDraft(): boolean {
    const snapshot = this.composers.get('')?.snapshot;
    const text = snapshot?.draft ?? '';
    const references = snapshot && captureGlyphPrompt(snapshot.document).referenceSpans;
    const next = text.trim()
      ? {
          text,
          createdAt: this.newChatDraft?.createdAt ?? new Date().toISOString(),
          ...(references?.length ? { references } : {}),
        }
      : undefined;
    if (
      next?.text === this.newChatDraft?.text &&
      JSON.stringify(next?.references) === JSON.stringify(this.newChatDraft?.references)
    )
      return false;
    this.newChatDraft = next;
    this.storageService.store('glyph.newChatDraft', next, StorageScope.WORKSPACE, StorageTarget.MACHINE);
    return true;
  }

  private flushQueues(): void {
    if (
      this.sessionChanged ||
      this.workspaceBlocked ||
      this.sending ||
      this.navigationPending ||
      (this.pendingRunId !== undefined && this.pendingRunId !== '') ||
      this.immediatePending ||
      this.projection.status !== GlyphHostStatus.READY ||
      this.projection.state.readOnly
    )
      return;
    for (const [chatId, composer] of this.composers) {
      const state = composer.snapshot;
      const first = state.queued.at(0);
      if (
        !chatId ||
        first === undefined ||
        state.queuePaused ||
        (state.queueSubmitting !== undefined && state.queueSubmitting !== '') ||
        (state.editingQueuedMessage !== undefined && state.editingQueuedMessage !== '') ||
        state.submitting ||
        this.projection.state.runs.some(run => run.chatId === chatId && isActive(run.status))
      )
        continue;
      void composer
        .sendQueued(first.id, async (text, attachments, options) => {
          await this.sendToChat(text, attachments, options, chatId);
        })
        .then(() => {
          if (
            composer.snapshot.queueError !== undefined &&
            composer.snapshot.queueError !== '' &&
            this.projection.state.runs.some(run => run.chatId === chatId && isActive(run.status))
          )
            composer.resumeQueue();
        });
      return;
    }
    for (const chatId of new Set([...this.openChatIds, this.selectedChatId ?? '']))
      if (chatId) this.goals.reconcile(chatId);
  }

  private goalSnapshot(chatId: string): GlyphGoalReconciliationSnapshot | undefined {
    const chat = this.projection.state.chats.find(value => value.id === chatId);
    if (!chat) return undefined;
    const composer = this.composers.get(chatId)?.snapshot;
    return {
      ...(chat.goal ? { goal: chat.goal } : {}),
      runs: this.projection.state.runs.filter(run => run.chatId === chatId),
      connected: this.projection.status === GlyphHostStatus.READY && !this.sessionChanged && !this.workspaceBlocked,
      ownsWorkspace: !this.projection.state.readOnly,
      submitting:
        this.sending ||
        this.navigationPending ||
        this.immediatePending ||
        Boolean(composer?.submitting || composer?.queueSubmitting) ||
        (chatId === this.selectedChatId && this.pendingRunId !== undefined),
      queuedMessages: composer?.queued.length ?? 0,
    };
  }

  /** Human decisions keep their distinct state instead of looking like ordinary streaming. */
  private workbenchStatus(activeStatus: GlyphRunStatus | undefined): GlyphWorkbenchStatus {
    if (this.sessionChanged || this.workspaceBlocked) return GlyphWorkbenchStatus.DISCONNECTED;
    switch (activeStatus) {
      case GlyphRunStatus.WAITING_FOR_QUESTION:
        return GlyphWorkbenchStatus.WAITING_FOR_QUESTION;
      case GlyphRunStatus.WAITING_FOR_APPROVAL:
        return GlyphWorkbenchStatus.WAITING_FOR_APPROVAL;
      default:
        break;
    }
    if (activeStatus !== undefined || (this.pendingRunId !== undefined && this.pendingRunId !== ''))
      return GlyphWorkbenchStatus.STREAMING;
    return this.projection.status === GlyphHostStatus.READY
      ? GlyphWorkbenchStatus.READY
      : GlyphWorkbenchStatus.DISCONNECTED;
  }

  /** Replacement runtimes recover durable history separately from their live-run snapshot. */
  private async hydrateSelectedChat(): Promise<void> {
    if (
      this.selectedChatId !== undefined &&
      this.selectedChatId !== '' &&
      !this.projection.state.runs.some(run => run.chatId === this.selectedChatId)
    ) {
      await this.request({ type: GlyphWorkbenchCommandType.OPEN_CHAT, chatId: this.selectedChatId });
    }
  }

  private async resolveAttachmentResource(resource: GlyphAttachmentResource): Promise<GlyphFolderListing | undefined> {
    const revision = this.workspaceRevision;
    const lookupId = generateUuid();
    let result: { listing?: GlyphFolderListing } | undefined;
    const listener = this.client.onDidReceiveEvent(({ event }) => {
      if (event.type === GlyphHostEventType.ATTACHMENT_RESOURCE_RESOLVED && event.lookupId === lookupId) result = event;
    });
    try {
      await this.request({ type: GlyphWorkbenchCommandType.RESOLVE_ATTACHMENT_RESOURCE, lookupId, resource });
      this.assertWorkspaceRevision(revision);
      if (!result) throw new Error('The workspace could not resolve this attachment.');
      return result.listing;
    } finally {
      listener.dispose();
    }
  }

  private async resolveHistoricalRule(ruleId: string): Promise<string | undefined> {
    const revision = this.workspaceRevision;
    const lookupId = generateUuid();
    let current: string | undefined;
    const listener = this.client.onDidReceiveEvent(({ event }) => {
      if (event.type === GlyphHostEventType.RULE_REFERENCE_RESOLVED && event.lookupId === lookupId)
        current = event.ruleId;
    });
    try {
      await this.request({ type: GlyphWorkbenchCommandType.RESOLVE_RULE_REFERENCE, lookupId, ruleId });
      this.assertWorkspaceRevision(revision);
      return current;
    } finally {
      listener.dispose();
    }
  }

  private async resolveHistoricalSkill(skillId: string, manifestUri?: string): Promise<string | undefined> {
    const revision = this.workspaceRevision;
    const lookupId = generateUuid();
    let current: string | undefined;
    const listener = this.client.onDidReceiveEvent(({ event }) => {
      if (event.type === GlyphHostEventType.SKILL_REFERENCE_RESOLVED && event.lookupId === lookupId)
        current = event.skillId;
    });
    try {
      await this.request({
        type: GlyphWorkbenchCommandType.RESOLVE_SKILL_REFERENCE,
        lookupId,
        skillId,
        ...(manifestUri !== undefined ? { manifestUri } : {}),
      });
      this.assertWorkspaceRevision(revision);
      return current;
    } finally {
      listener.dispose();
    }
  }

  private async createChatTarget(provider: string, accountId: string, model: string): Promise<string> {
    if (this.pendingCreation !== undefined && this.pendingCreation !== '')
      throw new Error('Another chat is being created. Try again when it finishes.');
    const creationId = generateUuid();
    let createdChatId: string | undefined;
    const listener = this.client.onDidReceiveEvent(({ event }) => {
      if (event.type === GlyphHostEventType.CHAT_UPDATED && event.creationId === creationId)
        createdChatId = event.chat.id;
    });
    this.pendingCreation = creationId;
    try {
      await this.request({
        type: GlyphWorkbenchCommandType.CREATE_CHAT,
        creationId,
        accountProvider: provider,
        accountId,
        model,
      });
      if (createdChatId === undefined || createdChatId === '')
        throw new Error('The new chat was not acknowledged. Try again.');
      return createdChatId;
    } finally {
      listener.dispose();
      this.pendingCreation = undefined;
    }
  }

  private async linkPlanChat(chatId: string, plan: GlyphPlanRecord): Promise<string> {
    const workspaceRevision = this.workspaceRevision;
    const chat = this.state.chats.find(value => value.id === chatId);
    if (!chat) throw new GlyphContextError(GlyphDesktopErrorCode.NOT_FOUND, 'The plan chat is unavailable.');
    const targetChatId = await this.createChatTarget(chat.accountProvider, chat.accountId, chat.modelSlug);
    this.assertWorkspaceRevision(workspaceRevision);
    const composer = this.composers.get(targetChatId)!;
    await this.request({
      type: GlyphWorkbenchCommandType.LINK_PLAN,
      chatId,
      planId: plan.id,
      targetChatId,
      role: 'Reviewer',
    });
    this.assertWorkspaceRevision(workspaceRevision);
    composer.setMode(AgentModeID.PLAN);
    const prompt = toGlyphPlanPrompt(GlyphPlanPromptIntent.REVIEW, plan);
    composer.restoreDraft({
      parts: [{ type: 'text', text: prompt }],
      from: prompt.length,
      to: prompt.length,
      options: { ...composer.snapshot.document.options, promptOrigin: 'workbench_action' },
    });
    composer.focus();
    return targetChatId;
  }

  private planBuilds(): readonly GlyphPlanRecord[] {
    return this.projection.state.chats.flatMap(chat =>
      [...new Map((chat.plans ?? []).map(plan => [plan.id, plan])).values()].filter(plan => plan.build),
    );
  }

  private planProgress(chatId: string): GlyphPlanProgress | undefined {
    const plan = this.planBuilds().find(value => value.build?.chatId === chatId);
    if (!plan) return undefined;
    const tray = this.projection.state.chats.find(chat => chat.id === chatId)?.todos ?? [];
    const current =
      tray.find(todo => todo.status === 'in_progress')?.text ?? plan.todos.find(todo => !todo.completed)?.text;
    return {
      planId: plan.id,
      title: plan.title,
      ...(current ? { current } : {}),
      completed: plan.todos.filter(todo => todo.completed).length,
      total: plan.todos.length,
    };
  }

  private sendToChat(
    text: string,
    attachments: readonly GlyphContextAttachment[],
    options: GlyphTurnOptions & { readonly planBuild: NonNullable<GlyphTurnOptions['planBuild']> },
    targetChatId: string,
  ): Promise<string>;
  private sendToChat(
    text: string,
    attachments: readonly GlyphContextAttachment[],
    options?: GlyphTurnOptions,
    targetChatId?: string,
    promptOrigin?: 'workbench_action',
  ): Promise<string | undefined>;
  private async sendToChat(
    text: string,
    attachments: readonly GlyphContextAttachment[] = [],
    options: GlyphTurnOptions = {},
    targetChatId = this.selectedChatId,
    promptOrigin?: 'workbench_action',
  ): Promise<string | undefined> {
    if (this.projection.state.delegations?.some(task => task.childChatId === targetChatId))
      throw new Error('Sub-agent transcripts are read-only.');
    const workspaceRevision = this.workspaceRevision;
    if (workspaceRevision) {
      attachments = await Promise.all(
        attachments.map(async value =>
          URI.parse(value.uri).scheme === 'file' ? this.context.rebindAttachment(value) : value,
        ),
      );
      this.assertWorkspaceRevision(workspaceRevision);
    }
    const unavailable = attachments
      .map(value => value.unavailable)
      .find(message => message !== undefined && message !== '');
    if (unavailable !== undefined) throw new Error(unavailable);
    const bytes = attachments.reduce(
      (total, attachment) => total + new TextEncoder().encode(attachment.text).byteLength,
      0,
    );
    if (attachments.length > 32 || bytes > 2 * 1024 * 1024)
      throw new GlyphContextError(
        GlyphDesktopErrorCode.READ_LIMIT_EXCEEDED,
        'Reduce the selected context to at most 32 attachments and 2 MiB before sending.',
      );
    // Retained runs belong to the retired workspace. Reject before the active
    // run guard so the composer retains a prompt submitted after invalidation.
    this.assertSessionBinding();
    const prompt = text.trim();
    const leadingReference = options.referenceSpans?.some(
      span => span.from === 0 && span.to === span.label.length + 1 && prompt.startsWith('/' + span.label),
    );
    const objective = options.planBuild || leadingReference ? undefined : parseGoalCommand(prompt);
    if (objective === '') throw new Error(GOAL_COMMAND_USAGE);
    if (
      !prompt ||
      this.sending ||
      this.navigationPending ||
      (this.pendingRunId !== undefined && this.pendingRunId !== '') ||
      this.projection.state.runs.some(run => run.chatId === targetChatId && isActive(run.status))
    )
      throw new Error('The chat is busy. Queue the message or send it immediately.');
    this.sending = true;
    try {
      const attachmentRevision = this.attachmentRevision;
      await this.connect();
      this.assertWorkspaceRevision(workspaceRevision);
      this.assertAttachmentRevision(attachmentRevision);
      if (this.projection.state.readOnly) throw new Error('Another window owns this workspace’s Glyph session.');
      if (targetChatId === undefined || targetChatId === '') {
        await this.catalogOperation;
        await this.modelOperation;
        this.assertWorkspaceRevision(workspaceRevision);
        const account = this.draftAccount;
        if (!account) throw new Error('Sign in to a Glyph account with inference access before sending a message.');
        if (this.draftModel === undefined || this.draftModel === '')
          throw new Error(this.navigationError ?? 'No models are available for the selected account.');
        await this.createChat(account.provider, account.id, this.draftModel);
        this.assertWorkspaceRevision(workspaceRevision);
        targetChatId = this.selectedChatId;
      }
      const chatId = targetChatId;
      if (chatId === undefined || chatId === '') throw new Error('Create or open a chat before sending.');
      if (options.mode !== undefined && this.state.chats.find(chat => chat.id === chatId)?.mode !== options.mode)
        await this.request({ type: GlyphWorkbenchCommandType.SET_CHAT_MODE, chatId, mode: options.mode });
      this.assertWorkspaceRevision(workspaceRevision);
      if (objective !== undefined) {
        await this.request({ type: GlyphWorkbenchCommandType.CREATE_GOAL, chatId, objective });
        return;
      }
      const runId = generateUuid();
      if (chatId === this.selectedChatId) this.pendingRunId = runId;
      this.prompts.set(runId, prompt);
      this.changeEmitter.fire(this.state);
      const { promptOrigin: draftOrigin, ...turnOptions } = options;
      const origin = promptOrigin ?? draftOrigin;
      await this.request({
        type: GlyphWorkbenchCommandType.SEND,
        modeSwapPolicy: this.profileSettings.modeSwitchPolicy,
        chatId,
        runId,
        text: prompt,
        attachments,
        options: turnOptions,
        ...(origin ? { promptOrigin: origin } : {}),
      });
      return runId;
    } catch (error) {
      this.pendingRunId = undefined;
      if (!this.projection.state.runs.some(run => run.chatId === targetChatId && isActive(run.status)))
        this.report(error);
      // The composer owns its draft and restores it when submission fails.
      throw error;
    } finally {
      this.sending = false;
      this.changeEmitter.fire(this.state);
    }
  }
  private currentWorkspaceBinding(): string {
    const workspace = this.workspaceContextService.getWorkspace();
    return JSON.stringify([
      workspace.id,
      workspace.configuration?.toString(),
      workspace.folders.map(folder => [folder.name, folder.uri.toString()]),
    ]);
  }
  private invalidateChangedSession(): boolean {
    if (this.userDataProfileService.currentProfile.id !== this.profileId)
      this.invalidateSession('Profile changed. Reload the window to reconnect Glyph.');
    if (this.currentWorkspaceBinding() !== this.workspaceBinding && !this.sessionChanged) {
      this.refreshWorkspace();
      return true;
    }
    return this.sessionChanged;
  }
  private assertSessionBinding(): void {
    if (this.invalidateChangedSession())
      throw new Error(this.sessionChanged ? this.invalidationMessage : this.workspaceMessage);
    if (this.workspaceBlocked) throw new Error(this.workspaceMessage);
  }

  private refreshWorkspace(): void {
    if (this.workspaceRefresh || this.sessionChanged) return;
    this.workspaceBlocked = true;
    this.retireContextCatalogs();
    this.selectionInitialized = true;
    this.workspaceRevision++;
    this.attachmentRevision++;
    this.workspaceMessage = 'Updating workspace folders…';
    this.editor.invalidate();
    this.navigationRevision++;
    this.catalogRevision++;
    this.modelRevision++;
    this.catalogOperation = undefined;
    this.modelOperation = undefined;
    for (const composer of this.composers.values()) composer.pauseQueue();
    this.changeEmitter.fire(this.state);
    let attempted = this.currentWorkspaceBinding();
    this.workspaceRefresh = Promise.resolve()
      .then(async () => {
        do {
          attempted = this.currentWorkspaceBinding();
          try {
            await this.client.detachWorkspace();
            if (this.sessionChanged) return;
            // Capture the latest folders after draining: another edit may have
            // arrived while the old run was checkpointing its final result.
            attempted = this.currentWorkspaceBinding();
            this.workspaceBinding = attempted;
            this.editor.rebindWorkspace();
            await Promise.all(
              [...this.composers.values()].map(composer =>
                composer.mapAttachments(value => this.context.rebindAttachment(value)),
              ),
            );
            const roots = this.workspaceRoots();
            if (roots.length === 0) {
              this.workspaceMessage =
                'Add a local workspace folder to continue. Your conversation and draft are preserved.';
              return;
            }
            const revision = this.attachmentRevision;
            const trusted = this.workspaceTrustService.isWorkspaceTrusted();
            await this.connectClient(roots, trusted);
            if (attempted !== this.currentWorkspaceBinding()) continue;
            if (revision === this.attachmentRevision) await this.finishCatalogAttachment(trusted);
            if (attempted !== this.currentWorkspaceBinding()) continue;
            if (this.selectedChatId !== undefined && this.selectedChatId !== '')
              await this.client.request({ type: GlyphWorkbenchCommandType.OPEN_CHAT, chatId: this.selectedChatId });
            if (this.draftAccount && this.workspaceTrustService.isWorkspaceTrusted())
              await this.client.request({
                type: GlyphWorkbenchCommandType.SELECT_ACCOUNT,
                accountProvider: this.draftAccount.provider,
                accountId: this.draftAccount.id,
              });
            if (
              this.draftModel !== undefined &&
              this.draftModel !== '' &&
              this.workspaceTrustService.isWorkspaceTrusted()
            )
              await this.client.request({ type: GlyphWorkbenchCommandType.SELECT_MODEL, model: this.draftModel });
            if (attempted !== this.currentWorkspaceBinding()) continue;
            this.persistChatTabs();
            this.storageService.store(
              'glyph.selectedChat',
              this.selectedChatId ?? '',
              StorageScope.WORKSPACE,
              StorageTarget.MACHINE,
            );
            this.workspaceBlocked = false;
            this.workspaceMessage = `Workspace updated: ${roots.map(root => root.name).join(', ')}. Continue when ready.`;
          } catch (error) {
            if (attempted !== this.currentWorkspaceBinding()) continue;
            this.workspaceMessage = `Could not update workspace folders: ${error instanceof Error ? error.message : String(error)}`;
            return;
          }
        } while (attempted !== this.currentWorkspaceBinding());
      })
      .finally(() => {
        this.workspaceRefresh = undefined;
        this.pendingRunId = undefined;
        this.navigationPending = false;
        this.catalogPending = false;
        this.modelPending = false;
        this.changeEmitter.fire(this.state);
        if (!this.sessionChanged && attempted !== this.currentWorkspaceBinding()) this.refreshWorkspace();
      });
  }
  private assertWorkspaceRevision(revision: number): void {
    this.assertSessionBinding();
    if (revision !== this.workspaceRevision)
      throw new Error('Workspace changed while the action was pending. Please try again.');
  }

  private assertAttachmentRevision(revision: number): void {
    this.assertSessionBinding();
    if (revision !== this.attachmentRevision)
      throw new Error('Workspace changed while the action was pending. Please try again.');
  }

  private projectHostEvent(event: GlyphHostEvent): void {
    this.projection.accept(event);
    if (
      event.type === GlyphHostEventType.INITIAL_STATE &&
      (this.catalogsAwaitingTrustSync ||
        !this.workspaceTrustService.isWorkspaceTrusted() ||
        this.workspaceRoots().length === 0)
    ) {
      // A snapshot queued before trust changed can arrive before the new attach is acknowledged.
      this.projection.retireContextCatalogs();
    }
  }

  private retireContextCatalogs(): void {
    this.projection.retireContextCatalogs();
    this.context.notifyInstructionsChanged();
  }

  private async attachCurrentWorkspace(revision: number): Promise<void> {
    const trusted = this.workspaceTrustService.isWorkspaceTrusted();
    await this.connectClient(this.workspaceRoots(), trusted);
    this.assertSessionBinding();
    if (revision === this.attachmentRevision) await this.finishCatalogAttachment(trusted);
  }

  private async finishCatalogAttachment(trusted: boolean): Promise<void> {
    this.catalogsAwaitingTrustSync = false;
    // An attach may replay events, or deliver a snapshot while trust is settling.
    if (trusted && this.projection.needsContextSnapshot)
      await this.client.request({ type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT, afterSequence: 0 });
  }

  private connectClient(roots: readonly GlyphWorkspaceRoot[], trusted: boolean): Promise<void> {
    const { limit, models } = this.subagentPreferences();
    if (models.length > 0) return this.client.connect(roots, trusted, limit, models);
    return limit === undefined ? this.client.connect(roots, trusted) : this.client.connect(roots, trusted, limit);
  }

  private subagentPreferences() {
    const limit = this.profileSettings.maxLiveSubagents;
    const models = this.profileSettings.subagentModels(this.projection.state.providers?.map(provider => provider.id));
    return { limit: limit === DEFAULT_SUBAGENT_LIMIT ? undefined : limit, models };
  }

  private async request(command: GlyphWorkbenchCommand): Promise<void> {
    this.assertSessionBinding();
    const revision = this.attachmentRevision;
    await this.attachCurrentWorkspace(revision);
    this.assertAttachmentRevision(revision);
    return this.client.request(command);
  }
  private invalidateSession(message = 'Workspace changed. Reload the window to reconnect Glyph.'): void {
    if (this.sessionChanged) return;
    this.sessionChanged = true;
    this.retireContextCatalogs();
    this.invalidationMessage = message;
    this.pendingRunId = undefined;
    // Profiles have separate accounts and history. Retire this port until reload.
    this.client.dispose();
    this.report(new Error(this.invalidationMessage));
  }
  private async loadModels(provider: string, accountId: string, revision: number): Promise<void> {
    try {
      await this.request({ type: GlyphWorkbenchCommandType.SELECT_ACCOUNT, accountProvider: provider, accountId });
      if (revision !== this.catalogRevision) return;
      await this.request({ type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT, afterSequence: 0 });
      if (revision !== this.catalogRevision) return;
      this.draftModels = this.projection.state.models;
      this.draftModel = this.draftModels[0]?.slug;
      if (!this.draftModel) this.navigationError = 'No models are available for this account.';
    } catch (error) {
      if (revision === this.catalogRevision)
        this.navigationError = error instanceof Error ? error.message : String(error);
    } finally {
      if (revision === this.catalogRevision) {
        this.catalogPending = false;
        this.changeEmitter.fire(this.state);
      }
    }
  }

  private clearUnavailableDraftAccount(): void {
    const account = this.draftAccount;
    if (
      !account ||
      this.projection.state.accounts.some(
        candidate =>
          candidate.provider === account.provider &&
          candidate.id === account.id &&
          getGlyphAccountStatusForGlyphAccountSummary(candidate) === GlyphAccountStatus.CONNECTED,
      )
    )
      return;
    this.catalogRevision++;
    this.modelRevision++;
    this.draftAccount = undefined;
    this.draftModel = undefined;
    this.draftModels = [];
    this.catalogOperation = undefined;
    this.modelOperation = undefined;
    this.catalogPending = false;
    this.modelPending = false;
    this.navigationError = undefined;
  }
  private async changeModel(model: string, revision: number, modelRevision: number): Promise<void> {
    try {
      const attachmentRevision = this.attachmentRevision;
      await this.connect();
      this.assertAttachmentRevision(attachmentRevision);
      if (revision !== this.catalogRevision || modelRevision !== this.modelRevision) return;
      const account = this.draftAccount;
      const selected = this.projection.state.selectedAccount;
      // A replacement host has no catalog even when this window still owns a draft.
      if (account && (selected?.provider !== account.provider || selected?.id !== account.id)) {
        await this.request({
          type: GlyphWorkbenchCommandType.SELECT_ACCOUNT,
          accountProvider: account.provider,
          accountId: account.id,
        });
        if (revision !== this.catalogRevision || modelRevision !== this.modelRevision) return;
        await this.request({ type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT, afterSequence: 0 });
      }
      if (revision !== this.catalogRevision || modelRevision !== this.modelRevision) return;
      await this.request({ type: GlyphWorkbenchCommandType.SELECT_MODEL, model });
      this.assertSessionBinding();
      if (revision !== this.catalogRevision || modelRevision !== this.modelRevision) return;
      this.draftModel = model;
      this.navigationError = undefined;
    } catch (error) {
      if (revision === this.catalogRevision && modelRevision === this.modelRevision) {
        this.draftModel = undefined;
        this.navigationError = error instanceof Error ? error.message : String(error);
      }
      throw error;
    } finally {
      if (modelRevision === this.modelRevision) this.modelPending = false;
      this.changeEmitter.fire(this.state);
    }
  }
  private selectChat(chatId: string | undefined): void {
    this.selectedChatId = chatId;
    if (!this.openChatIds.includes(chatId ?? '')) this.openChatIds.push(chatId ?? '');
    this.persistChatTabs();
    this.selectionInitialized = true;
    this.storageService.store('glyph.selectedChat', chatId ?? '', StorageScope.WORKSPACE, StorageTarget.MACHINE);
  }

  private persistChatTabs(): void {
    this.storageService.store('glyph.openChatTabs', this.openChatIds, StorageScope.WORKSPACE, StorageTarget.MACHINE);
  }

  private workspaceRoots() {
    return this.workspaceContextService
      .getWorkspace()
      .folders.filter(folder => folder.uri.scheme === 'file')
      .map(folder => ({ name: folder.name, uri: folder.uri.toString(), canonicalPath: folder.uri.fsPath }));
  }
  private report(error: unknown): void {
    this.errors.push({
      id: generateUuid(),
      role: GlyphTranscriptRole.DIAGNOSTIC,
      text: error instanceof Error ? error.message : String(error),
    });
    this.changeEmitter.fire(this.state);
  }
}

function isActive(status: GlyphRunStatus): boolean {
  return (
    status === GlyphRunStatus.STREAMING ||
    status === GlyphRunStatus.WAITING_FOR_QUESTION ||
    status === GlyphRunStatus.WAITING_FOR_APPROVAL
  );
}
