import type { ProviderSubagentModelPreference } from '#vs/platform/glyph/chat/SubagentModelPreference.js';
import { Emitter, type Event } from '#vs/base/common/event.js';
import { Disposable, toDisposable } from '#vs/base/common/lifecycle.js';
import { ipcRenderer } from '#vs/base/parts/sandbox/electron-browser/globals.js';
import { generateUuid } from '#vs/base/common/uuid.js';
import { GlyphTransportMessageType } from '#glyph/protocol/connection/GlyphTransportMessage.js';
import type { GlyphEditorRequest } from '#glyph/protocol/editor/GlyphEditorRequest.js';
import type { GlyphEditorResponse } from '#glyph/protocol/editor/GlyphEditorResponse.js';
import { acquirePort } from '#vs/base/parts/ipc/electron-browser/ipc.mp.js';
import { GlyphDesktopCommandError, GlyphDesktopErrorCode } from '#glyph/protocol/GlyphDesktopError.js';
import { GLYPH_DESKTOP_PROTOCOL_VERSION } from '#glyph/protocol/GlyphDesktopProtocolVersion.js';
import { isRecord } from '#glyph/protocol/isRecord.js';
import { GlyphHostEventType } from '#glyph/protocol/events/GlyphHostEvent.js';
import { GlyphHostStatus } from '#glyph/protocol/events/GlyphHostStatus.js';
import { GlyphWorkbenchCommandType } from '#glyph/protocol/GlyphWorkbenchCommand.js';
import type { GlyphConnectionIdentity } from '#glyph/protocol/connection/GlyphConnectionIdentity.js';
import type { GlyphHostEventEnvelope } from '#glyph/protocol/events/GlyphHostEventEnvelope.js';
import type { GlyphRequestEnvelope } from '#glyph/protocol/GlyphRequestEnvelope.js';
import type { GlyphWorkbenchCommand } from '#glyph/protocol/GlyphWorkbenchCommand.js';
import type { GlyphWorkspaceRoot } from '#glyph/protocol/connection/GlyphWorkspaceRoot.js';
import { GlyphHostEventCursor, GlyphHostEventDisposition } from '#glyph/workbench/GlyphHostEventCursor.js';

interface ReadyMessage {
  readonly type: GlyphTransportMessageType.READY;
  readonly identity: GlyphConnectionIdentity;
  readonly hostGeneration: string;
}

type WorkspaceAttachment = Extract<GlyphWorkbenchCommand, { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE }>;

function sameWorkspace(left: WorkspaceAttachment | undefined, right: WorkspaceAttachment): boolean {
  return left?.trusted === right.trusted && JSON.stringify(left.roots) === JSON.stringify(right.roots);
}

function sameSubagentPreferences(left: WorkspaceAttachment, right: WorkspaceAttachment): boolean {
  return (
    left.maxLiveSubagents === right.maxLiveSubagents &&
    JSON.stringify(left.subagentModels ?? []) === JSON.stringify(right.subagentModels ?? [])
  );
}

/**
 * Owns the renderer end of the application-issued MessagePort. Electron main,
 * not renderer input, assigns connection identity before requests are allowed.
 */
export class GlyphDesktopClient extends Disposable {
  private readonly cursor = new GlyphHostEventCursor();
  private attachment: WorkspaceAttachment | undefined;
  private appliedAttachment: typeof this.attachment;
  private recovering: Promise<void> | undefined;
  private readonly eventEmitter = this._register(new Emitter<GlyphHostEventEnvelope>());
  readonly onDidReceiveEvent: Event<GlyphHostEventEnvelope> = this.eventEmitter.event;
  private readonly pending = new Map<string, { resolve: () => void; reject: (error: Error) => void }>();
  private port: MessagePort | undefined;
  private identity: GlyphConnectionIdentity | undefined;
  private connecting: Promise<void> | undefined;
  private preferenceSync: Promise<void> | undefined;
  private attached = false;
  private readOnly = true;
  private readonly disconnectEmitter = this._register(new Emitter<Error>());
  readonly onDidDisconnect = this.disconnectEmitter.event;
  private connectionEpoch = 0;
  private cancelHandshake: ((error: Error) => void) | undefined;

  constructor(
    private readonly handleEditorRequest: (
      request: GlyphEditorRequest,
      checkMutation: () => Promise<void>,
    ) => Promise<GlyphEditorResponse>,
  ) {
    super();
    const hostExited = (): void => {
      this.disconnect(new Error('The Glyph desktop host exited. The response was interrupted.'));
    };
    ipcRenderer.on('vscode:glyph:hostExited', hostExited);
    this._register(
      toDisposable(() => {
        ipcRenderer.removeListener('vscode:glyph:hostExited', hostExited);
      }),
    );
  }

  /** Reuses one connection attempt so concurrent view actions cannot create competing ports. */
  connect(
    roots: readonly GlyphWorkspaceRoot[],
    trusted: boolean,
    maxLiveSubagents?: number,
    subagentModels?: readonly ProviderSubagentModelPreference[],
  ): Promise<void> {
    const next: WorkspaceAttachment = {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted,
      ...(maxLiveSubagents === undefined ? {} : { maxLiveSubagents }),
      ...(subagentModels?.length ? { subagentModels } : {}),
    };
    if (!this.attachment || !sameWorkspace(this.attachment, next) || !sameSubagentPreferences(this.attachment, next))
      this.attachment = next;
    if (this.connecting) return this.connecting;
    if (this.port && this.identity && this.attached && sameWorkspace(this.appliedAttachment, this.attachment))
      return Promise.resolve();
    const epoch = this.connectionEpoch;
    const initialChange = this.port && this.identity ? this.attachment : undefined;
    const connect = Promise.resolve().then(async () => {
      if (!this.port || !this.identity) await this.connectNow(epoch);
      let attachment = initialChange ?? this.attachment!;
      for (;;) {
        try {
          await this.postRequest({ ...attachment, ...this.cursor.resume });
        } catch (error) {
          // Revoking trust may invalidate recovery reads in the older attach.
          // Neither a superseded attach nor its failure decides the new binding.
          if (epoch === this.connectionEpoch && attachment !== this.attachment) {
            attachment = this.attachment!;
            continue;
          }
          throw error;
        }
        if (epoch !== this.connectionEpoch) throw new Error('The Glyph host connection was superseded.');
        this.appliedAttachment = attachment;
        this.attached = true;
        if (sameWorkspace(attachment, this.attachment!)) return;
        attachment = this.attachment!;
      }
    });
    return (this.connecting = connect
      .catch(error => {
        if (epoch === this.connectionEpoch) this.disconnect(error instanceof Error ? error : new Error(String(error)));
        throw error;
      })
      .finally(() => {
        if (epoch === this.connectionEpoch) this.connecting = undefined;
      }));
  }

  /** Stage profile changes for recovery and deliver them independently of workspace authority. */
  updateSubagentPreferences(
    maxLiveSubagents?: number,
    subagentModels?: readonly ProviderSubagentModelPreference[],
  ): Promise<void> {
    if (!this.attachment) return Promise.resolve();
    const { roots, trusted, type } = this.attachment;
    const desired: WorkspaceAttachment = {
      type,
      roots,
      trusted,
      ...(maxLiveSubagents === undefined ? {} : { maxLiveSubagents }),
      ...(subagentModels?.length ? { subagentModels } : {}),
    };
    if (!sameSubagentPreferences(this.attachment, desired)) this.attachment = desired;
    if (this.preferenceSync) return this.preferenceSync;
    const epoch = this.connectionEpoch;
    const pending = Promise.resolve()
      .then(() => this.syncSubagentPreferences(epoch))
      .finally(() => {
        if (this.preferenceSync === pending) this.preferenceSync = undefined;
      });
    return (this.preferenceSync = pending);
  }

  /** Drain the old workspace runtime while retaining the authenticated transport. */
  async detachWorkspace(): Promise<void> {
    ipcRenderer.send('vscode:glyph:preserveWorkspaceHistory');
    // Keep the authenticated port and journal, but drain the old runtime before
    // the renderer can grant a new editor binding. Never reuse old attach state.
    await this.connecting?.catch(() => {});
    if (this.port && this.identity) await this.postRequest({ type: GlyphWorkbenchCommandType.DETACH });
    this.attached = false;
    this.appliedAttachment = undefined;
  }

  /** Resolves only after the host acknowledges the request id or returns its correlated error. */
  async request(command: GlyphWorkbenchCommand): Promise<void> {
    if (command.type === GlyphWorkbenchCommandType.ATTACH_WORKSPACE)
      return this.connect(command.roots, command.trusted, command.maxLiveSubagents, command.subagentModels);
    // Initial snapshots may arrive before attach acknowledgement. They are UI
    // state, not authorization to bypass a pending trust synchronization.
    while (this.connecting) await this.connecting;
    if (!this.attached) throw new Error('The Glyph desktop workspace is not attached.');
    return this.postRequest(command);
  }

  override dispose(): void {
    const port = this.port;
    if (port && this.identity) {
      const envelope: GlyphRequestEnvelope = {
        ...this.identity,
        protocolVersion: GLYPH_DESKTOP_PROTOCOL_VERSION,
        requestId: generateUuid(),
        command: { type: GlyphWorkbenchCommandType.DETACH },
      };
      port.postMessage(envelope);
      port.close();
    }
    this.disconnect(new Error('The Glyph desktop host disconnected.'));
    super.dispose();
  }

  private async postRequest(command: GlyphWorkbenchCommand): Promise<void> {
    const port = this.port;
    const identity = this.identity;
    if (!port || !identity) throw new Error('The Glyph desktop host is not connected.');
    const requestId = generateUuid();
    const envelope: GlyphRequestEnvelope = {
      ...identity,
      protocolVersion: GLYPH_DESKTOP_PROTOCOL_VERSION,
      requestId,
      command,
    };
    const completed = new Promise<void>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
    });
    try {
      port.postMessage(envelope);
    } catch (error) {
      this.pending.delete(requestId);
      throw error;
    }
    return completed;
  }

  private async connectNow(epoch: number): Promise<void> {
    const port = await acquirePort(
      'vscode:glyph:createHostMessageChannel',
      'vscode:glyph:createHostMessageChannelResult',
    );
    if (epoch !== this.connectionEpoch) {
      port.close();
      throw new Error('The Glyph host connection was superseded.');
    }
    this.port = port;
    // A late message from a retired port must not rewind a new host generation.
    port.addEventListener('message', event => {
      if (this.port === port) this.receive(event.data);
    });
    port.addEventListener('messageerror', () => {
      if (this.port === port) this.disconnect(new Error('The Glyph host sent an invalid message.'));
    });
    const ready = await new Promise<ReadyMessage>((resolve, reject) => {
      const cleanup = (): void => {
        clearTimeout(timeout);
        port.removeEventListener('message', listener);
        this.cancelHandshake = undefined;
      };
      const cancel = (error: Error): void => {
        cleanup();
        reject(error);
      };
      const timeout = setTimeout(() => {
        cancel(new Error('The Glyph host connection timed out.'));
      }, 10_000);
      const listener = (event: MessageEvent) => {
        if (!isReadyMessage(event.data)) return;
        cleanup();
        resolve(event.data);
      };
      this.cancelHandshake = cancel;
      port.addEventListener('message', listener);
      port.start();
    });
    if (epoch !== this.connectionEpoch) throw new Error('The Glyph host disconnected during connection.');
    this.identity = ready.identity;
    this.cursor.bind(ready.hostGeneration);
  }

  /** Route each publication check back over the port that owns the pending editor RPC. */
  private checkMutation(port: MessagePort | undefined, grantId: unknown): Promise<void> {
    if (!port || this.port !== port || typeof grantId !== 'string')
      return Promise.reject(new Error('The editor mutation is no longer authorized.'));
    const requestId = generateUuid();
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      try {
        port.postMessage({ type: GlyphTransportMessageType.CHECK_EDITOR_MUTATION, grantId, requestId });
      } catch (error) {
        this.pending.delete(requestId);
        reject(error);
      }
    });
  }

  private receive(value: unknown): void {
    if (isReadyMessage(value)) return;
    if (
      isRecord(value) &&
      value.type === GlyphTransportMessageType.EDITOR_MUTATION_CHECKED &&
      typeof value.requestId === 'string'
    ) {
      const pending = this.pending.get(value.requestId);
      this.pending.delete(value.requestId);
      if (value.ok === true) pending?.resolve();
      else pending?.reject(new Error('Workspace authority changed before the editor mutation.'));
      return;
    }
    if (isRecord(value) && value.type === GlyphTransportMessageType.EDITOR_REQUEST && isEditorRequest(value.request)) {
      const port = this.port;
      void this.handleEditorRequest(value.request, () => this.checkMutation(port, value.grantId)).then(response =>
        port?.postMessage({ type: GlyphTransportMessageType.EDITOR_RESPONSE, response }),
      );
      return;
    }
    if (isRecord(value) && value.type === GlyphTransportMessageType.ERROR) {
      this.failPending(new Error(typeof value.message === 'string' ? value.message : undefined));
      return;
    }
    if (!isHostEventEnvelope(value)) return;
    if (!this.matchesIdentity(value)) return;
    const disposition = this.cursor.accept(value);
    if (disposition === GlyphHostEventDisposition.APPLY) {
      if (value.event.type === GlyphHostEventType.INITIAL_STATE) {
        this.attached = true;
        this.readOnly = value.event.state.readOnly;
      }
      if (value.event.type === GlyphHostEventType.HOST_STATUS && value.event.status === GlyphHostStatus.DISCONNECTED) {
        this.attached = false;
        // The utility process is alive, but this workspace lost its owner.
        // Retain the transport and require a fresh attach before the next action.
        this.failPending(new Error(value.event.message ?? 'The workspace owner disconnected.'));
      }
      this.eventEmitter.fire(value);
    }
    if (disposition === GlyphHostEventDisposition.RECOVER && !this.connecting) this.recover();
    // A snapshot can supersede an acknowledgement's sequence without completing
    // its promise. Settle correlated results independently of projection deduplication.
    if (value.event.type === GlyphHostEventType.COMMAND_RESULT) {
      const pending = this.pending.get(value.event.requestId);
      this.pending.delete(value.event.requestId);
      pending?.resolve();
    } else if (
      value.event.type === GlyphHostEventType.ERROR &&
      value.event.requestId !== undefined &&
      value.event.requestId !== ''
    ) {
      const pending = this.pending.get(value.event.requestId);
      this.pending.delete(value.event.requestId);
      const { code, message } = value.event.error;
      pending?.reject(
        code === GlyphDesktopErrorCode.ACCOUNT_REVOCATION_UNCONFIRMED
          ? new GlyphDesktopCommandError(code, message)
          : new Error(`${code}: ${message}`),
      );
    }
  }

  /** Reattach with the last applied sequence; the host falls back to a snapshot if replay aged out. */
  private recover(): void {
    if (this.recovering || !this.attachment) return;
    this.appliedAttachment = undefined;
    this.recovering = this.request({
      ...this.attachment,
      ...this.cursor.resume,
    })
      .catch(error => {
        // Do not leave callers waiting forever when recovery itself is rejected.
        this.failPending(error instanceof Error ? error : new Error(String(error)));
      })
      .finally(() => {
        this.recovering = undefined;
      });
  }

  private async syncSubagentPreferences(epoch: number): Promise<void> {
    while (epoch === this.connectionEpoch) {
      // Updates may wait for an attachment. Attachment work never waits for an update.
      while (this.connecting) await this.connecting;
      const applied = this.appliedAttachment;
      const desired = this.attachment;
      if (
        epoch !== this.connectionEpoch ||
        !this.attached ||
        this.readOnly ||
        !applied ||
        !desired ||
        !sameWorkspace(applied, desired) ||
        sameSubagentPreferences(applied, desired)
      )
        return;
      const { maxLiveSubagents, subagentModels } = desired;
      try {
        await this.postRequest({
          type: GlyphWorkbenchCommandType.UPDATE_SUBAGENT_PREFERENCES,
          ...(maxLiveSubagents === undefined ? {} : { maxLiveSubagents }),
          ...(subagentModels === undefined ? {} : { subagentModels }),
        });
      } catch (error) {
        if (this.appliedAttachment === applied && this.attachment === desired && !this.connecting) throw error;
        continue;
      }
      // A concurrent detach or trust/root attach owns the new applied binding.
      if (this.appliedAttachment === applied && !this.connecting) this.appliedAttachment = desired;
    }
  }

  private matchesIdentity(envelope: GlyphHostEventEnvelope): boolean {
    return (
      envelope.profileId === this.identity?.profileId &&
      envelope.workspaceId === this.identity?.workspaceId &&
      envelope.windowId === this.identity?.windowId
    );
  }

  private failPending(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  /** Retire all state tied to a dead port; a later user action can connect afresh. */
  private disconnect(error: Error): void {
    this.connectionEpoch++;
    this.cancelHandshake?.(error);
    this.port?.close();
    this.port = undefined;
    this.identity = undefined;
    this.connecting = undefined;
    this.attached = false;
    this.appliedAttachment = undefined;
    this.recovering = undefined;
    this.preferenceSync = undefined;
    this.failPending(error);
    this.disconnectEmitter.fire(error);
  }
}

function isReadyMessage(value: unknown): value is ReadyMessage {
  return isRecord(value) && value.type === GlyphTransportMessageType.READY;
}

function isEditorRequest(value: unknown): value is GlyphEditorRequest {
  return isRecord(value) && typeof value.type === 'string';
}

function isHostEventEnvelope(value: unknown): value is GlyphHostEventEnvelope {
  return (
    isRecord(value) &&
    value.protocolVersion === GLYPH_DESKTOP_PROTOCOL_VERSION &&
    typeof value.hostGeneration === 'string' &&
    typeof value.sequence === 'number' &&
    isRecord(value.event)
  );
}
