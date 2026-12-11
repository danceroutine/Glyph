import type { GlyphSubagentPreferences } from '#src/desktop/protocol/GlyphWorkbenchCommand.js';
import {
  isProviderSubagentModelPreferences,
  type ProviderSubagentModelPreference,
} from '#src/chat/SubagentModelPreference.js';
import { DEFAULT_SUBAGENT_LIMIT, isSubagentLimit } from '#src/chat/SubagentLimit.js';
import { WindowCommandAuthority } from './WindowCommandAuthority.ts';
import { randomUUID } from 'node:crypto';
import { join, sep } from 'node:path';
import { relativeWorkspaceSpelling } from '#src/workspace/sameWorkspaceDirectory.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getGlyphWorkspaceRootId } from '#src/desktop/protocol/connection/getGlyphWorkspaceRootId.js';
import type { GlyphAttachmentResource } from '#src/desktop/protocol/connection/GlyphContextAttachment.js';
import { existsSync, realpathSync } from 'node:fs';
import { projectIntersection } from '#src/workspace/WorkspaceSourceRoutes.js';
import type { GlyphConnectionIdentity } from '#src/desktop/protocol/connection/GlyphConnectionIdentity.js';
import type { GlyphCommandResultHostEvent } from '#src/desktop/protocol/events/GlyphCommandResultHostEvent.js';
import type { GlyphErrorHostEvent } from '#src/desktop/protocol/events/GlyphErrorHostEvent.js';
import type { GlyphHostEvent } from '#src/desktop/protocol/events/GlyphHostEvent.js';
import type { GlyphRequestEnvelope } from '#src/desktop/protocol/GlyphRequestEnvelope.js';
import type { GlyphWorkbenchCommand } from '#src/desktop/protocol/GlyphWorkbenchCommand.js';
import type { GlyphWorkspaceRoot } from '#src/desktop/protocol/connection/GlyphWorkspaceRoot.js';
import {
  GLYPH_DESKTOP_PROTOCOL_VERSION,
  isGlyphProtocolVersion,
} from '#src/desktop/protocol/GlyphDesktopProtocolVersion.js';
import { GlyphDesktopCommandError, GlyphDesktopErrorCode } from '#src/desktop/protocol/GlyphDesktopError.js';
import { GlyphHostEventType } from '#src/desktop/protocol/events/GlyphHostEvent.js';
import { GlyphHostStatus } from '#src/desktop/protocol/events/GlyphHostStatus.js';
import { GlyphWorkbenchCommandType } from '#src/desktop/protocol/GlyphWorkbenchCommand.js';
import { HostProcessLeases } from '#src/shell/HostProcessLeases.js';
import { HostEventJournal } from './HostEventJournal.ts';
import { RequestDeduplicator } from './RequestDeduplicator.ts';
import { getWorkspaceKey, WorkspaceOwnershipRegistry } from './WorkspaceOwnershipRegistry.ts';

import { DesktopCommandAdmission } from './DesktopCommandAdmission.ts';
import type { GlyphAttachedCommand } from './GlyphDesktopWorkspaceRuntime.ts';
import type { GlyphDesktopWorkspaceRuntimeFactory } from './GlyphDesktopWorkspaceRuntimeFactory.ts';
import { isGlyphRequestEnvelope } from '#src/desktop/protocol/typeguards/isGlyphRequestEnvelope.js';

interface Connection {
  readonly identity: GlyphConnectionIdentity;
  readonly journal: HostEventJournal;
  readonly requests: RequestDeduplicator<readonly GlyphHostEvent[]>;
  send: ((event: ReturnType<HostEventJournal['append']>) => void) | undefined;
  authorityKnown: boolean;
  attached: boolean;
  ready: boolean;
  canReplay: boolean;
  trusted: boolean;
  readOnly: boolean;
  roots: readonly GlyphWorkspaceRoot[];
  physicalRoots: Map<GlyphWorkspaceRoot, Set<string>>;
  attachmentQueue: Promise<void>;
  pendingAttachments: number;
  authorityGeneration: number;
  readonly commands: WindowCommandAuthority;
}
interface WorkspaceRuntimeRecord {
  readonly preferences: {
    maxLiveSubagents: number;
    subagentModels: readonly ProviderSubagentModelPreference[];
  };
  readonly runtime: ReturnType<DesktopCommandAdmission['bind']>;
  readonly ownerWindowId: string;
  readonly trusted: boolean;
}

/**
 * Owns the security and lifecycle boundary between untrusted renderer messages
 * and workspace runtimes. Electron main supplies immutable connection identity;
 * renderer-provided ids are checked against it before any command is dispatched.
 */
export class GlyphDesktopHost {
  private disposed = false;
  readonly generation: string;
  private readonly connections = new Map<string, Connection>();
  private readonly sessions = new Map<string, Connection>();
  private readonly runtimes = new Map<string, WorkspaceRuntimeRecord>();
  private readonly runtimeCreations = new Map<string, Promise<WorkspaceRuntimeRecord>>();
  private readonly runtimeStops = new Map<string, Promise<void>>();
  private readonly repositoryProcesses = new HostProcessLeases(() => this.workspacePaths());
  private readonly ownership = new WorkspaceOwnershipRegistry();
  readonly #commandAdmission = new DesktopCommandAdmission(this.ownership);
  private readonly disconnectTimers = new Map<Connection, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly runtimeFactory: GlyphDesktopWorkspaceRuntimeFactory,
    generation = `urn:uuid:${randomUUID()}`,
  ) {
    this.generation = generation;
  }

  /** Checks trusted editors for the shared user store or a project destination, including peers in reconnection grace. */
  trustedSkillEditors(
    owner: GlyphConnectionIdentity,
    projectDirectory?: string,
    retainedAliases: readonly string[] = [],
  ): readonly {
    identity: GlyphConnectionIdentity;
    connectionId: string;
    directoryUri?: string;
    physicalPackageUri?: string;
  }[] {
    const aliases =
      projectDirectory === undefined
        ? []
        : [
            ...new Set([
              ...(this.runtimeFactory.sourcePathAliases?.(projectDirectory, true) ?? [projectDirectory]),
              ...retainedAliases,
            ]),
          ];
    const peers = [];
    for (const peer of this.sessions.values()) {
      if (!peer.trusted || connectionKey(peer.identity) === connectionKey(owner)) continue;
      const directories = new Map<string | undefined, string | undefined>();
      if (projectDirectory === undefined) {
        directories.set(undefined, undefined);
      } else {
        for (const root of peer.roots) {
          const current = physicalRoot(root);
          const observed = peer.physicalRoots.get(root)!;
          if (current !== undefined) observed.add(current);
          // After removing a package, a peer attached inside it still owns its logical working-copy URIs.
          if (current === undefined && !existsSync(projectDirectory)) {
            const previous = aliases.find(alias =>
              [...observed].some(physical => projectIntersection(root, physical, alias) === root.uri),
            );
            if (previous !== undefined) {
              directories.set(root.uri, previous === projectDirectory ? undefined : pathToFileURL(previous).toString());
              continue;
            }
          }
          // A disappearing or retargeted alias can still own dirty working copies under its original URI.
          const lostOverlap = [...observed].some(
            physical =>
              physical !== current && aliases.some(alias => projectIntersection(root, physical, alias) !== undefined),
          );
          if (lostOverlap || observed.size === 0)
            throw new Error(
              'A trusted Glyph window has an unavailable project root. Reconnect it before changing the package.',
            );
          if (current === undefined) continue;
          for (const alias of aliases) {
            const directory = projectIntersection(root, current, alias);
            if (directory !== undefined && !directories.has(directory))
              directories.set(directory, alias === projectDirectory ? undefined : pathToFileURL(alias).toString());
          }
        }
        if (directories.size === 0) continue;
      }
      const connectionId = [...this.connections].find(([, current]) => current === peer)?.[0];
      if (!connectionId || !peer.authorityKnown || peer.pendingAttachments > 0)
        throw new Error('Another trusted Glyph window is reconnecting. Retry the skill change after it reconnects.');
      for (const [directoryUri, physicalPackageUri] of directories)
        peers.push({
          identity: peer.identity,
          connectionId,
          ...(directoryUri === undefined ? {} : { directoryUri }),
          ...(physicalPackageUri ? { physicalPackageUri } : {}),
        });
    }
    return peers;
  }

  /** A trusted editor may still own user-file buffers while reconnecting or sharing another runtime. */
  trustedUserEditors(
    owner: GlyphConnectionIdentity,
    sourcePath?: string,
    sourceAliases: readonly string[] = [],
  ): readonly { identity: GlyphConnectionIdentity; connectionId: string }[] {
    const peers = [];
    for (const peer of this.sessions.values()) {
      if (!peer.trusted) continue;
      for (const root of peer.roots) {
        const current = physicalRoot(root);
        const observed = peer.physicalRoots.get(root)!;
        if (
          [...observed].some(
            previous =>
              previous !== current &&
              !(
                current === undefined &&
                sourcePath &&
                !existsSync(sourcePath) &&
                [sourcePath, ...sourceAliases].some(alias => previous === alias || previous.startsWith(alias + sep))
              ),
          )
        )
          throw new Error(
            'A trusted editor folder was removed or retargeted. Save or close its files before changing user instructions.',
          );
        if (current !== undefined) observed.add(current);
      }
      if (connectionKey(peer.identity) === connectionKey(owner)) continue;
      const connectionId = [...this.connections].find(([, current]) => current === peer)?.[0];
      if (!connectionId || !peer.authorityKnown || peer.pendingAttachments > 0)
        throw new Error('Another trusted Glyph window is reconnecting. Retry the change after it reconnects.');
      peers.push({ identity: peer.identity, connectionId });
    }
    return peers;
  }

  connect(connectionId: string, identity: GlyphConnectionIdentity, send: Exclude<Connection['send'], undefined>): void {
    if (this.disposed) throw new Error('The Glyph desktop host has stopped.');
    if (this.connections.has(connectionId)) throw new Error(`Connection ${connectionId} is already registered.`);
    const key = connectionKey(identity);
    let connection = this.sessions.get(key);
    if (connection?.send) throw new Error(`Window ${identity.windowId} already has an active Glyph connection.`);
    if (!connection) {
      connection = {
        identity,
        send: undefined,
        journal: new HostEventJournal(this.generation),
        requests: new RequestDeduplicator(),
        authorityKnown: false,
        attached: false,
        ready: false,
        canReplay: false,
        trusted: false,
        readOnly: true,
        roots: [],
        physicalRoots: new Map(),
        attachmentQueue: Promise.resolve(),
        pendingAttachments: 0,
        authorityGeneration: 0,
        commands: new WindowCommandAuthority(),
      };
      this.sessions.set(key, connection);
    }
    connection.send = send;
    clearTimeout(this.disconnectTimers.get(connection));
    this.disconnectTimers.delete(connection);
    connection.ready = false;
    connection.authorityKnown = false;
    this.connections.set(connectionId, connection);
  }

  async receive(connectionId: string, request: unknown): Promise<void> {
    const connection = this.requireConnection(connectionId);
    if (!isGlyphRequestEnvelope(request)) throw new Error('Invalid request envelope.');
    const transport = connection.commands.transport;
    const result = await connection.requests.run(request.requestId, () => this.execute(connection, request, transport));
    if (transport.aborted) return;
    for (const event of result) this.send(connection, event);
  }

  async disconnect(connectionId: string): Promise<void> {
    const connection = this.connections.get(connectionId);
    if (!connection) return;
    this.connections.delete(connectionId);
    connection.commands.disconnect();
    connection.send = undefined;
    connection.ready = false;
    connection.authorityKnown = false;
    // Preserve replay across a renderer reload, but never leave authority or
    // background processes owned by a vanished window indefinitely.
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(connection);
      this.sessions.delete(connectionKey(connection.identity));
      void this.detach(connection).catch(() => {
        // Keep ownership reserved if cleanup failed; do not grant a second writer.
      });
    }, 30_000);
    timer.unref();
    this.disconnectTimers.set(connection, timer);
    if (!connection.attached) return;
    const record = this.runtimes.get(getWorkspaceKey(connection.identity));
    await record?.runtime.connectionLost(connection.identity.windowId);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    for (const connection of this.sessions.values()) connection.commands.disconnect();
    for (const timer of this.disconnectTimers.values()) clearTimeout(timer);
    this.disconnectTimers.clear();
    await Promise.allSettled(this.runtimeCreations.values());
    await Promise.allSettled(this.runtimeStops.values());
    const records = [...new Set([...this.runtimes.values()].map(record => record.runtime))];
    this.connections.clear();
    this.sessions.clear();
    this.runtimes.clear();
    const results = await Promise.allSettled(records.map(runtime => runtime.dispose()));
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failures.length > 0) {
      throw new AggregateError(
        failures.map((failure): unknown => failure.reason),
        'One or more desktop workspace runtimes failed to stop.',
      );
    }
  }

  private workspacePaths(): readonly string[] {
    return [
      ...new Set([...this.sessions.values()].flatMap(peer => observedWorkspacePaths(peer.roots, peer.physicalRoots))),
    ];
  }

  private async execute(
    connection: Connection,
    request: GlyphRequestEnvelope,
    transport: AbortSignal,
  ): Promise<readonly GlyphHostEvent[]> {
    const authorityError = this.validateAuthority(connection, request);
    if (authorityError !== undefined && authorityError !== '') {
      return [
        toErrorGlyphHostEvent({
          requestId: request.requestId,
          message: authorityError,
          retryable: false,
          code: GlyphDesktopErrorCode.UNAUTHORIZED,
        }),
      ];
    }
    if (!isGlyphProtocolVersion(request.protocolVersion)) {
      return [
        toErrorGlyphHostEvent({
          requestId: request.requestId,
          message: `Glyph desktop protocol ${String(request.protocolVersion)} is incompatible with ${GLYPH_DESKTOP_PROTOCOL_VERSION}.`,
          retryable: false,
          code: GlyphDesktopErrorCode.PROTOCOL_MISMATCH,
        }),
      ];
    }
    try {
      transport.throwIfAborted();
      this.assertCurrentConnection(connection);
      switch (request.command.type) {
        case GlyphWorkbenchCommandType.ATTACH_WORKSPACE: {
          const command = request.command;
          validateSubagentPreferences(command);
          if (
            command.trusted !== connection.trusted ||
            JSON.stringify(command.roots) !== JSON.stringify(connection.roots)
          )
            connection.commands.revoke();
          return await this.transitionAttachment(connection, transport, () =>
            this.attach(connection, request.requestId, command, transport),
          );
        }
        case GlyphWorkbenchCommandType.REQUEST_SNAPSHOT:
          await this.publishSnapshot(connection);
          return [toCommandResultGlyphHostEvent(request.requestId)];
        case GlyphWorkbenchCommandType.DETACH:
          connection.commands.revoke();
          await this.transitionAttachment(connection, transport, () => this.detach(connection));
          return [toCommandResultGlyphHostEvent(request.requestId)];
        default:
          return await this.dispatch(connection, request.requestId, request.command);
      }
    } catch (error) {
      return [
        toErrorGlyphHostEvent({
          requestId: request.requestId,
          message: error instanceof Error ? error.message : String(error),
          retryable: true,
          ...(error instanceof GlyphDesktopCommandError ? { code: error.code } : {}),
        }),
      ];
    }
  }

  /** Serialize trust/ownership changes even when a transport sends overlapping requests. */
  private async transitionAttachment<T>(
    connection: Connection,
    transport: AbortSignal,
    action: () => Promise<T>,
  ): Promise<T> {
    connection.pendingAttachments++;
    const run = async (): Promise<T> => {
      transport.throwIfAborted();
      this.assertCurrentConnection(connection);
      return action();
    };
    // Start the first transition synchronously so ownership reservations and
    // stop barriers are visible before another window can attach.
    const operation = connection.pendingAttachments === 1 ? run() : connection.attachmentQueue.then(run);
    connection.attachmentQueue = operation.then(
      () => {},
      () => {},
    );
    try {
      return await operation;
    } catch (error) {
      if (!transport.aborted) {
        connection.commands.revoke();
        connection.ready = false;
      }
      throw error;
    } finally {
      connection.pendingAttachments--;
    }
  }

  private assertCurrentConnection(connection: Connection): void {
    if (this.disposed || this.sessions.get(connectionKey(connection.identity)) !== connection) {
      throw new Error('The workspace connection has ended. Reconnect before attaching.');
    }
  }

  private async attach(
    connection: Connection,
    requestId: string,
    command: Extract<GlyphWorkbenchCommand, { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE }>,
    transport: AbortSignal,
  ): Promise<readonly GlyphHostEvent[]> {
    const assertTransport = () => {
      transport.throwIfAborted();
      this.assertCurrentConnection(connection);
    };
    const key = getWorkspaceKey(connection.identity);
    if (command.trusted !== connection.trusted || JSON.stringify(command.roots) !== JSON.stringify(connection.roots)) {
      connection.journal.discard();
      connection.canReplay = false;
    }
    if (
      command.trusted !== connection.trusted &&
      (connection.attached || this.ownership.getOwnerWindowId(connection.identity) === connection.identity.windowId)
    ) {
      // Trust changes are lifecycle boundaries. Revocation drains tools; a
      // grant must reconcile deferred reviews before authorizing new mutations.
      connection.trusted = false;
      await this.detach(connection, { notifyOwner: false });
    }
    // New authority cannot overlap a previous owner's asynchronous shutdown.
    const stopping = this.runtimeStops.get(key);
    if (stopping) await stopping;
    assertTransport();
    // Editor working-copy authority also exists in a window whose Glyph session
    // cannot acquire overlapping runtime ownership. Remember its negotiated
    // roots and trust so package publication still checks that editor.
    const physicalRoots = new Map(command.roots.map(root => [root, new Set<string>()]));
    const admission = this.repositoryProcesses.admitWorkspace(
      () => observedWorkspacePaths(command.roots, physicalRoots),
      () => {
        assertTransport();
        connection.trusted = command.trusted;
        connection.roots = command.roots;
        connection.physicalRoots = physicalRoots;
        connection.authorityKnown = true;
      },
    );
    if (admission) {
      await admission;
      assertTransport();
    }
    const ownership = this.ownership.acquire(connection.identity, command.roots);
    let record = this.runtimes.get(key);
    if (!record) {
      let creating = this.runtimeCreations.get(key);
      if (!creating) {
        // Factory initialization includes async persistence/native setup. Peers
        // must await the owner's runtime instead of creating a second writer.
        const generation = connection.authorityGeneration;
        const rootSelection = JSON.stringify(command.roots);
        const preferences: WorkspaceRuntimeRecord['preferences'] = {
          subagentModels: ownership.readOnly ? [] : (command.subagentModels ?? []),
          maxLiveSubagents: ownership.readOnly
            ? DEFAULT_SUBAGENT_LIMIT
            : (command.maxLiveSubagents ?? DEFAULT_SUBAGENT_LIMIT),
        };
        creating = this.runtimeFactory
          .create({
            identity: connection.identity,
            roots: command.roots,
            trusted: command.trusted,
            readSubagentLimit: () => preferences.maxLiveSubagents,
            readSubagentModel: provider => preferences.subagentModels.find(entry => entry.provider === provider)?.model,
            repositoryProcesses: this.repositoryProcesses,
            hostWorkspaceRoots: () => this.workspacePaths(),
            assertTrusted: () => {
              this.assertCurrentConnection(connection);
              if (
                !connection.trusted ||
                !connection.authorityKnown ||
                !connection.send ||
                generation !== connection.authorityGeneration ||
                JSON.stringify(connection.roots) !== rootSelection
              )
                throw new Error('Workspace trust or ownership changed before disclosure.');
            },
            emit: event => {
              this.broadcast(key, event);
            },
          })
          .then(runtime => {
            const created = {
              runtime: this.#commandAdmission.bind(runtime),
              ownerWindowId: ownership.ownerWindowId,
              preferences,
              trusted: command.trusted,
            };
            this.runtimes.set(key, created);
            return created;
          })
          .catch(error => {
            this.ownership.release(connection.identity);
            throw error;
          })
          .finally(() => {
            this.runtimeCreations.delete(key);
          });
        this.runtimeCreations.set(key, creating);
      }
      record = await creating;
    }
    assertTransport();
    if (record.trusted !== command.trusted) {
      connection.attached = false;
      connection.ready = false;
      connection.canReplay = false;
      connection.trusted = command.trusted;
      throw new Error('Match the owning window’s workspace trust before sharing its Glyph session.');
    }
    if (this.runtimeStops.has(key)) throw new Error('The owning window disconnected during workspace initialization.');
    if (!ownership.readOnly && record.ownerWindowId === connection.identity.windowId) {
      record.preferences.maxLiveSubagents = command.maxLiveSubagents ?? DEFAULT_SUBAGENT_LIMIT;
      record.preferences.subagentModels = command.subagentModels ?? [];
    }
    connection.attached = true;
    connection.ready = true;
    connection.trusted = command.trusted;
    connection.readOnly = ownership.readOnly;
    connection.roots = command.roots;
    const replay =
      connection.canReplay &&
      command.resumeHostGeneration === this.generation &&
      command.resumeAfterSequence !== undefined
        ? connection.journal.after(command.resumeAfterSequence)
        : undefined;
    if (replay && replay.length > 0) {
      for (const event of replay) connection.send?.(event);
      return [toCommandResultGlyphHostEvent(requestId)];
    }
    await this.publishSnapshot(connection);
    transport.throwIfAborted();
    connection.canReplay = true;
    return [toCommandResultGlyphHostEvent(requestId)];
  }

  private async dispatch(
    connection: Connection,
    requestId: string,
    command: GlyphAttachedCommand,
  ): Promise<readonly GlyphHostEvent[]> {
    const record = this.runtimes.get(getWorkspaceKey(connection.identity));
    const admission = this.#commandAdmission.admit(command, connection, record?.runtime);
    if ('error' in admission) return [toErrorGlyphHostEvent({ requestId, ...admission.error })];
    const { grant, signal, runtime } = admission;
    if (command.type === GlyphWorkbenchCommandType.UPDATE_SUBAGENT_PREFERENCES) {
      if (!record) throw new Error('The Glyph workspace runtime is unavailable.');
      validateSubagentPreferences(command);
      runtime.updateSubagentPreferences(command, grant, () => {
        record.preferences.maxLiveSubagents = command.maxLiveSubagents ?? DEFAULT_SUBAGENT_LIMIT;
        record.preferences.subagentModels = command.subagentModels ?? [];
      });
      return [toCommandResultGlyphHostEvent(requestId)];
    }
    if (command.type === GlyphWorkbenchCommandType.RESOLVE_ATTACHMENT_RESOURCE) {
      const { resource, lookupId } = command;
      if (
        typeof lookupId !== 'string' ||
        !lookupId ||
        lookupId.length > 64 ||
        !resource ||
        typeof resource.path !== 'string' ||
        !resource.path ||
        resource.path.length > 32768 ||
        typeof resource.uri !== 'string' ||
        resource.uri.length > 32768 ||
        (resource.projectFile !== undefined && typeof resource.projectFile !== 'boolean') ||
        typeof resource.folder !== 'boolean'
      )
        throw new Error('Invalid or unavailable attachment resource.');
      // Admission requires a runtime. Its owner stays reserved until that runtime is removed.
      const owner = this.sessions.get(connectionKey({ ...connection.identity, windowId: record!.ownerWindowId }));
      const resolveResource = (value: GlyphAttachmentResource) =>
        connection.readOnly ? resourceForOwner(value, connection, owner) : value;
      const listing = await runtime.resolveAttachment(command, grant, resolveResource);
      if (connection.readOnly) resolveResource(resource);
      signal.throwIfAborted();
      this.assertCurrentConnection(connection);
      this.send(connection, {
        type: GlyphHostEventType.ATTACHMENT_RESOURCE_RESOLVED,
        lookupId,
        ...(listing ? { listing } : {}),
      });
      return [toCommandResultGlyphHostEvent(requestId)];
    }
    if (command.type === GlyphWorkbenchCommandType.RESOLVE_RULE_REFERENCE) {
      if (
        typeof command.lookupId !== 'string' ||
        !command.lookupId ||
        command.lookupId.length > 64 ||
        typeof command.ruleId !== 'string' ||
        !command.ruleId ||
        command.ruleId.length > 500
      )
        throw new Error('Invalid rule reference lookup.');
      const ruleId = runtime.resolveRuleReference(command, grant);
      this.send(connection, {
        type: GlyphHostEventType.RULE_REFERENCE_RESOLVED,
        lookupId: command.lookupId,
        ...(ruleId ? { ruleId } : {}),
      });
      return [toCommandResultGlyphHostEvent(requestId)];
    }
    if (command.type === GlyphWorkbenchCommandType.RESOLVE_SKILL_REFERENCE) {
      if (
        typeof command.lookupId !== 'string' ||
        !command.lookupId ||
        command.lookupId.length > 64 ||
        typeof command.skillId !== 'string' ||
        !command.skillId ||
        command.skillId.length > 500 ||
        (command.manifestUri !== undefined &&
          (typeof command.manifestUri !== 'string' || command.manifestUri.length > 32768))
      )
        throw new Error('Invalid skill reference lookup.');
      const skillId = runtime.resolveSkillReference(command, grant);
      this.send(connection, {
        type: GlyphHostEventType.SKILL_REFERENCE_RESOLVED,
        lookupId: command.lookupId,
        ...(skillId ? { skillId } : {}),
      });
      return [toCommandResultGlyphHostEvent(requestId)];
    }
    await runtime.handle(command, grant, event => {
      if (event.type === GlyphHostEventType.ACCOUNT_MODELS) {
        this.assertCurrentConnection(connection);
        this.send(connection, event);
        return;
      }
      this.broadcast(getWorkspaceKey(connection.identity), event);
    });
    return [toCommandResultGlyphHostEvent(requestId)];
  }

  private async publishSnapshot(connection: Connection): Promise<void> {
    this.assertCurrentConnection(connection);
    const record = this.runtimes.get(getWorkspaceKey(connection.identity));
    if (!record) throw new Error('The Glyph workspace runtime is unavailable.');
    if (!connection.attached || !connection.ready || record.trusted !== connection.trusted)
      throw new Error('Attach an authorized workspace before requesting a snapshot.');
    const signal = connection.commands.signal;
    for (let attempt = 0; attempt < 8; attempt++) {
      const before = connection.journal.watermark;
      const state = await record.runtime.snapshot();
      this.assertCurrentConnection(connection);
      if (this.runtimes.get(getWorkspaceKey(connection.identity)) !== record || !connection.ready)
        throw new Error('The workspace detached during snapshot capture.');
      signal.throwIfAborted();
      if (before !== connection.journal.watermark) continue;
      // Check and sequence synchronously: returning the snapshot through another
      // await would let a newer event overtake it again. Deduplication caches only
      // the acknowledgement, never stale state that could be republished later.
      this.send(connection, {
        type: GlyphHostEventType.INITIAL_STATE,
        state: {
          ...state,
          ownerWindowId: record.ownerWindowId,
          readOnly: connection.readOnly,
          sequence: before + 1,
        },
      });
      return;
    }
    throw new Error('Workspace state changed during snapshot capture. Retry the snapshot request.');
  }

  private async detach(connection: Connection, options: { notifyOwner?: boolean } = {}): Promise<void> {
    const key = getWorkspaceKey(connection.identity);
    const isOwner = this.ownership.getOwnerWindowId(connection.identity) === connection.identity.windowId;
    const pendingStop = this.runtimeStops.get(key);
    if (isOwner && pendingStop) return pendingStop;
    // The reservation can already exist while initialization is still pending.
    if (!connection.attached && !isOwner) return;
    connection.commands.revoke();
    connection.authorityGeneration++;
    connection.attached = false;
    connection.ready = false;
    connection.canReplay = false;
    connection.journal.discard();
    const record = this.runtimes.get(key);
    if (!isOwner) {
      await record?.runtime.connectionLost(connection.identity.windowId);
      return;
    }
    for (const peer of this.sessions.values()) {
      if (getWorkspaceKey(peer.identity) !== key) continue;
      peer.commands.revoke();
      peer.attached = false;
      peer.ready = false;
      peer.canReplay = false;
      peer.journal.discard();
      if (peer === connection && options.notifyOwner === false) continue;
      this.send(peer, {
        type: GlyphHostEventType.HOST_STATUS,
        status: GlyphHostStatus.DISCONNECTED,
        message: 'The owning window detached.',
      });
    }
    const stopping = (async () => {
      // A failed initialization has no runtime to stop and releases its own reservation.
      const initialized = record ?? (await this.runtimeCreations.get(key)?.catch(() => undefined));
      // Disposal revokes managed shells and reviews while active turns drain.
      // Do not wait for a blocked turn before initiating that revocation.
      await Promise.all([
        initialized?.runtime.connectionLost(connection.identity.windowId),
        initialized?.runtime.dispose(),
      ]);
      this.runtimes.delete(key);
      this.ownership.release(connection.identity);
    })();
    this.runtimeStops.set(key, stopping);
    await stopping;
    this.runtimeStops.delete(key);
  }

  private broadcast(key: string, event: GlyphHostEvent): void {
    for (const connection of this.sessions.values()) {
      if (!connection.attached || getWorkspaceKey(connection.identity) !== key) continue;
      const envelope = connection.journal.append(connection.identity, event);
      if (connection.ready) connection.send?.(envelope);
    }
  }

  private send(connection: Connection, event: GlyphHostEvent): void {
    const envelope = connection.journal.append(connection.identity, event);
    connection.send?.(envelope);
  }

  private validateAuthority(connection: Connection, request: GlyphRequestEnvelope): string | undefined {
    if (request.profileId !== connection.identity.profileId)
      return 'The request profile does not match its connection.';
    if (request.windowId !== connection.identity.windowId) return 'The request window does not match its connection.';
    if (request.workspaceId !== connection.identity.workspaceId)
      return 'The request workspace does not match its connection.';
    return undefined;
  }

  private requireConnection(connectionId: string): Connection {
    const connection = this.connections.get(connectionId);
    if (!connection) throw new Error(`Unknown desktop connection: ${connectionId}`);
    return connection;
  }
}

/** Retain the physical selections used by admission and use those same selections when publishing the roots. */
function observedWorkspacePaths(
  roots: readonly GlyphWorkspaceRoot[],
  physical: Map<GlyphWorkspaceRoot, Set<string>>,
): string[] {
  const paths = new Set<string>();
  for (const root of roots) {
    const observed = physical.get(root)!;
    const current = physicalRoot(root);
    if (current !== undefined) observed.add(current);
    paths.add(root.canonicalPath);
    for (const path of observed) paths.add(path);
  }
  return [...paths];
}

/** A second editor can open the same roots under different names or selected symlinks. */
function resourceForOwner(
  resource: GlyphAttachmentResource,
  peer: Connection,
  owner: Connection | undefined,
): GlyphAttachmentResource {
  const [name, ...parts] = resource.path.split('/');
  const peerRoot =
    peer.roots.length === 1
      ? peer.roots[0]
      : peer.roots.find(root => getGlyphWorkspaceRootId(root, peer.roots) === name);
  const physical = peerRoot && physicalRoot(peerRoot);
  const observed = peerRoot && peer.physicalRoots.get(peerRoot);
  if (!physical || !observed?.has(physical) || observed.size !== 1 || !owner)
    throw new Error('The selected attachment workspace folder changed.');
  const ownerRoot = owner.roots.find(root => owner.physicalRoots.get(root)?.has(physical));
  if (!ownerRoot || physicalRoot(ownerRoot) !== physical)
    throw new Error('The selected attachment workspace folder changed.');
  const local = peer.roots.length === 1 ? resource.path : parts.join('/');
  if (local.split('/').includes('..') || local.includes('\\')) throw new Error('Invalid attachment workspace path.');
  const selected = fileURLToPath(resource.uri);
  const path = join(physical, local);
  if (
    relativeWorkspaceSpelling(join(peerRoot.canonicalPath, local), selected) !== '' &&
    relativeWorkspaceSpelling(path, selected) !== ''
  )
    throw new Error('The selected attachment does not belong to the declared workspace path.');
  const route =
    owner.roots.length === 1
      ? local
      : [getGlyphWorkspaceRootId(ownerRoot, owner.roots), local].filter(part => part && part !== '.').join('/');
  return { ...resource, uri: pathToFileURL(path).href, path: route };
}

function physicalRoot(root: GlyphWorkspaceRoot): string | undefined {
  try {
    return realpathSync.native(root.canonicalPath);
  } catch {
    return undefined;
  }
}

function connectionKey(identity: GlyphConnectionIdentity): string {
  return `${identity.profileId}\0${identity.workspaceId}\0${identity.windowId}`;
}

/** Narrows successful acknowledgements so callers cannot accidentally construct another event shape. */
function validateSubagentPreferences(preferences: GlyphSubagentPreferences): void {
  if (preferences.maxLiveSubagents !== undefined && !isSubagentLimit(preferences.maxLiveSubagents))
    throw new GlyphDesktopCommandError(GlyphDesktopErrorCode.INVALID_REQUEST, 'Invalid sub-agent limit.');
  if (preferences.subagentModels !== undefined && !isProviderSubagentModelPreferences(preferences.subagentModels))
    throw new GlyphDesktopCommandError(GlyphDesktopErrorCode.INVALID_REQUEST, 'Invalid sub-agent model preferences.');
}

function toCommandResultGlyphHostEvent(requestId: string): GlyphCommandResultHostEvent {
  return { type: GlyphHostEventType.COMMAND_RESULT, requestId, ok: true };
}

/** Centralizes wire-error defaults while retaining the narrowed error event type. */
function toErrorGlyphHostEvent({
  requestId,
  message,
  retryable,
  code = GlyphDesktopErrorCode.INVALID_REQUEST,
}: {
  readonly requestId: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly code?: GlyphDesktopErrorCode;
}): GlyphErrorHostEvent {
  return { type: GlyphHostEventType.ERROR, requestId, error: { code, message, retryable } };
}
