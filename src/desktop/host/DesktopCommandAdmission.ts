import type { GlyphAttachmentResource } from '#src/desktop/protocol/connection/GlyphContextAttachment.js';
import type { GlyphConnectionIdentity } from '#src/desktop/protocol/connection/GlyphConnectionIdentity.js';
import { GlyphDesktopErrorCode, type GlyphDesktopError } from '#src/desktop/protocol/GlyphDesktopError.js';
import type { GlyphHostEvent } from '#src/desktop/protocol/events/GlyphHostEvent.js';
import { GlyphWorkbenchCommandType as Command } from '#src/desktop/protocol/GlyphWorkbenchCommand.js';
import type {
  GlyphAttachedCommand,
  GlyphDesktopWorkspaceRuntime,
  GlyphRuntimeCommand,
} from './GlyphDesktopWorkspaceRuntime.ts';
import type { WindowCommandAuthority } from './WindowCommandAuthority.ts';
import type { WorkspaceOwnershipRegistry } from './WorkspaceOwnershipRegistry.ts';

const anyAttachedWindow = { requiresTrust: false, requiresOwner: false } as const;
const ownerOnly = { requiresTrust: false, requiresOwner: true } as const;
const trustedWindow = { requiresTrust: true, requiresOwner: false } as const;
const trustedOwner = { requiresTrust: true, requiresOwner: true } as const;

const requirements = {
  [Command.LIST_CHATS]: anyAttachedWindow,
  [Command.CREATE_CHAT]: trustedOwner,
  [Command.OPEN_CHAT]: anyAttachedWindow,
  [Command.BRANCH_CHAT]: trustedOwner,
  [Command.RESTORE_CHECKPOINT]: trustedOwner,
  [Command.SELECT_ACCOUNT]: ownerOnly,
  [Command.LIST_ACCOUNT_MODELS]: ownerOnly,
  [Command.UPDATE_SUBAGENT_PREFERENCES]: ownerOnly,
  [Command.SIGN_IN_ACCOUNT]: ownerOnly,
  [Command.SIGN_OUT_ACCOUNT]: ownerOnly,
  [Command.CANCEL_ACCOUNT_SIGN_IN]: ownerOnly,
  [Command.SELECT_MODEL]: trustedOwner,
  [Command.START_AGENT_REVIEW]: trustedOwner,
  [Command.CANCEL_AGENT_REVIEW]: trustedOwner,
  [Command.DISMISS_AGENT_REVIEW_FINDING]: trustedOwner,
  [Command.PREVIEW_SKILL]: trustedOwner,
  [Command.APPLY_SKILL]: trustedOwner,
  [Command.DISCARD_SKILL_PREVIEW]: trustedOwner,
  [Command.SET_SKILL_ENABLED]: trustedOwner,
  [Command.CREATE_USER_RULE]: trustedOwner,
  [Command.SET_USER_RULE_ENABLED]: trustedOwner,
  [Command.DELETE_USER_RULE]: trustedOwner,
  [Command.SEND]: trustedOwner,
  [Command.STEER]: trustedOwner,
  [Command.UPDATE_PLAN]: trustedOwner,
  [Command.LINK_PLAN]: trustedOwner,
  [Command.SET_PLAN_TODO]: trustedOwner,
  [Command.STOP_PLAN_BUILD]: trustedOwner,
  [Command.SET_CHAT_MODE]: trustedOwner,
  [Command.CREATE_GOAL]: trustedOwner,
  [Command.PAUSE_GOAL]: trustedOwner,
  [Command.RESUME_GOAL]: trustedOwner,
  [Command.CLEAR_GOAL]: trustedOwner,
  [Command.CONTINUE_GOAL]: trustedOwner,
  [Command.CANCEL_RUN]: trustedOwner,
  [Command.STOP_DELEGATION]: trustedOwner,
  [Command.AUTHORIZE_CHAT_PEERS]: trustedOwner,
  [Command.ANSWER_QUESTION]: trustedOwner,
  [Command.DECIDE_APPROVAL]: trustedOwner,
  [Command.READ_PROPOSAL_FILE]: trustedOwner,
  [Command.ACCEPT_PROPOSAL_ITEM]: trustedOwner,
  [Command.REJECT_PROPOSAL_ITEM]: trustedOwner,
  [Command.WRITE_SHELL_INPUT]: trustedOwner,
  [Command.STOP_SHELL_SESSION]: trustedOwner,
  [Command.RESOLVE_SKILL_REFERENCE]: trustedWindow,
  [Command.RESOLVE_ATTACHMENT_RESOURCE]: trustedWindow,
  [Command.RESOLVE_RULE_REFERENCE]: trustedWindow,
  [Command.REFRESH_CONTEXT_CATALOGS]: anyAttachedWindow,
} satisfies Record<GlyphAttachedCommand['type'], { readonly requiresTrust: boolean; readonly requiresOwner: boolean }>;

const grantBrand = Symbol('DesktopCommandGrant');

/** Proof of admission for one command on one live attachment, held inside the utility host. */
interface DesktopCommandGrant {
  readonly [grantBrand]: true;
}

interface CommandAttachment {
  readonly identity: GlyphConnectionIdentity;
  readonly attached: boolean;
  readonly ready: boolean;
  readonly pendingAttachments: number;
  readonly trusted: boolean;
  readonly readOnly: boolean;
  readonly commands: Pick<WindowCommandAuthority, 'signal'>;
}

type CommandAdmission =
  | { readonly grant: DesktopCommandGrant; readonly signal: AbortSignal; readonly runtime: AdmittedDesktopRuntime }
  | { readonly error: GlyphDesktopError };

type AttachmentCommand = Extract<GlyphAttachedCommand, { type: Command.RESOLVE_ATTACHMENT_RESOURCE }>;
type RuleCommand = Extract<GlyphAttachedCommand, { type: Command.RESOLVE_RULE_REFERENCE }>;
type SkillCommand = Extract<GlyphAttachedCommand, { type: Command.RESOLVE_SKILL_REFERENCE }>;
type SubagentPreferencesCommand = Extract<GlyphAttachedCommand, { type: Command.UPDATE_SUBAGENT_PREFERENCES }>;

/**
 * Owns trust and ownership checks for renderer commands after attachment. The host
 * binds each workspace runtime to a guarded port and holds the only grant issuer.
 * Each grant carries the initiating attachment's revocable signal through the
 * runtime to deferred resource effects, which also consult their own authorities.
 */
export class DesktopCommandAdmission {
  readonly #grants = new WeakMap<
    DesktopCommandGrant,
    {
      readonly command: GlyphAttachedCommand;
      readonly type: GlyphAttachedCommand['type'];
      readonly runtime: AdmittedDesktopRuntime;
      readonly signal: AbortSignal;
      readonly windowId: string;
    }
  >();

  constructor(private readonly ownership: Pick<WorkspaceOwnershipRegistry, 'getOwnerWindowId'>) {}

  /** Keep raw command handlers inside the platform boundary and expose guarded operations to the host. */
  bind(runtime: GlyphDesktopWorkspaceRuntime): AdmittedDesktopRuntime {
    const bound: AdmittedDesktopRuntime = new AdmittedDesktopRuntime(runtime, (command, grant) => {
      const entry = this.#grants.get(grant);
      if (entry?.command !== command || entry.type !== command.type || entry.runtime !== bound) {
        throw new Error('A matching desktop command grant is required.');
      }
      entry.signal.throwIfAborted();
      this.#grants.delete(grant);
      return entry;
    });
    return bound;
  }

  /** Check the current attachment and issue a grant scoped to this specific command and runtime. */
  admit(
    command: GlyphAttachedCommand,
    connection: CommandAttachment,
    runtime: AdmittedDesktopRuntime | undefined,
  ): CommandAdmission {
    if (!connection.attached || !connection.ready || connection.pendingAttachments > 0)
      return {
        error: {
          message: 'Attach a workspace before sending commands.',
          retryable: false,
          code: GlyphDesktopErrorCode.INVALID_REQUEST,
        },
      };
    if (!Object.hasOwn(requirements, command.type))
      return {
        error: { message: 'Unknown desktop command.', retryable: false, code: GlyphDesktopErrorCode.INVALID_REQUEST },
      };
    const policy = requirements[command.type];
    if (policy.requiresTrust && !connection.trusted)
      return {
        error: {
          message: 'Workspace trust is required before sending project context.',
          retryable: false,
          code: GlyphDesktopErrorCode.UNTRUSTED_WORKSPACE,
        },
      };
    if (policy.requiresOwner) {
      const owner = this.ownership.getOwnerWindowId(connection.identity);
      if (connection.readOnly || owner !== connection.identity.windowId)
        return {
          error: {
            message: `Window ${owner ?? 'unknown'} owns this workspace's Glyph session.`,
            retryable: true,
            code: GlyphDesktopErrorCode.WORKSPACE_BUSY,
          },
        };
    }
    if (!runtime)
      return {
        error: {
          message: 'The Glyph workspace runtime is unavailable.',
          retryable: true,
          code: GlyphDesktopErrorCode.HOST_UNAVAILABLE,
        },
      };
    const signal = connection.commands.signal;
    signal.throwIfAborted();
    const grant = Object.freeze<DesktopCommandGrant>({ [grantBrand]: true });
    this.#grants.set(grant, { command, type: command.type, runtime, signal, windowId: connection.identity.windowId });
    return { grant, signal, runtime };
  }
}

type VerifyCommandGrant = (
  command: GlyphAttachedCommand,
  grant: DesktopCommandGrant,
) => { readonly signal: AbortSignal; readonly windowId: string };

/** Host-facing runtime port. Each renderer operation checks its grant before reaching the raw adapter. */
class AdmittedDesktopRuntime {
  readonly #runtime: GlyphDesktopWorkspaceRuntime;
  readonly #verify: VerifyCommandGrant;

  constructor(runtime: GlyphDesktopWorkspaceRuntime, verify: VerifyCommandGrant) {
    this.#runtime = runtime;
    this.#verify = verify;
  }

  snapshot() {
    return this.#runtime.snapshot();
  }

  connectionLost(windowId: string): Promise<void> {
    return this.#runtime.connectionLost(windowId);
  }

  dispose(): Promise<void> {
    return this.#runtime.dispose();
  }

  async resolveAttachment(
    command: AttachmentCommand,
    grant: DesktopCommandGrant,
    route: (resource: GlyphAttachmentResource) => GlyphAttachmentResource,
  ) {
    const { signal } = this.#verify(command, grant);
    const access = this.#runtime.attachmentAccess;
    if (!access) throw new Error('Invalid or unavailable attachment resource.');
    const listing = await access.resolve(route(command.resource), signal);
    signal.throwIfAborted();
    return listing;
  }

  resolveRuleReference(command: RuleCommand, grant: DesktopCommandGrant): string | undefined {
    this.#verify(command, grant);
    return this.#runtime.resolveRuleReference?.(command.ruleId);
  }

  resolveSkillReference(command: SkillCommand, grant: DesktopCommandGrant): string | undefined {
    this.#verify(command, grant);
    return this.#runtime.resolveSkillReference?.(command.skillId, command.manifestUri);
  }

  /** Commit an owner-only preference update while this attachment's grant is live. */
  updateSubagentPreferences(command: SubagentPreferencesCommand, grant: DesktopCommandGrant, commit: () => void): void {
    this.#verify(command, grant);
    commit();
  }

  handle(
    command: GlyphRuntimeCommand,
    grant: DesktopCommandGrant,
    emit: (event: GlyphHostEvent) => void,
  ): Promise<void> {
    const { signal, windowId } = this.#verify(command, grant);
    return this.#runtime.handle(command, {
      signal,
      windowId,
      emit: event => {
        signal.throwIfAborted();
        emit(event);
      },
    });
  }
}
