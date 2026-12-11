import { describe, expect, beforeEach, it, onTestFinished, vi, type Mock } from 'vitest';
import { mkdtemp, mkdir, symlink, rm, realpath, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
vi.mock('#src/desktop/protocol/typeguards/isGlyphRequestEnvelope.ts', () => ({
  isGlyphRequestEnvelope: vi.fn(),
}));
import { GLYPH_DESKTOP_PROTOCOL_VERSION } from '#src/desktop/protocol/GlyphDesktopProtocolVersion.js';
import { GlyphHostEventType } from '#src/desktop/protocol/events/GlyphHostEvent.js';
import { GlyphHostStatus } from '#src/desktop/protocol/events/GlyphHostStatus.js';
import { GlyphDesktopCommandError, GlyphDesktopErrorCode } from '#src/desktop/protocol/GlyphDesktopError.js';
import { GlyphWorkbenchCommandType } from '#src/desktop/protocol/GlyphWorkbenchCommand.js';
import type { GlyphConnectionIdentity } from '#src/desktop/protocol/connection/GlyphConnectionIdentity.js';
import type { GlyphHostEvent } from '#src/desktop/protocol/events/GlyphHostEvent.js';
import type { GlyphHostEventEnvelope } from '#src/desktop/protocol/events/GlyphHostEventEnvelope.js';
import type { GlyphRequestEnvelope } from '#src/desktop/protocol/GlyphRequestEnvelope.js';
import type { GlyphWorkbenchCommand } from '#src/desktop/protocol/GlyphWorkbenchCommand.js';
import { assertSkillPackageClean } from '#src/desktop/workspace/assertSkillPackageClean.js';
import { GlyphEditorRequestType } from '#src/desktop/protocol/editor/GlyphEditorRequest.js';
import { Deferred } from '#src/shared/Deferred.js';
import { HostExecutionAuthority } from '#src/shell/HostExecutionAuthority.js';
import { GlyphDesktopHost } from '#src/desktop/host/GlyphDesktopHost.js';
import {
  type GlyphDesktopWorkspaceRuntime,
  type GlyphRuntimeCommand,
  type GlyphRuntimeSnapshot,
} from '#src/desktop/host/GlyphDesktopWorkspaceRuntime.js';
import type { GlyphDesktopWorkspaceRuntimeFactory } from '#src/desktop/host/GlyphDesktopWorkspaceRuntimeFactory.js';
import { GlyphHostEventCursor, GlyphHostEventDisposition } from '#src/desktop/workbench/GlyphHostEventCursor.js';
import { GlyphWorkbenchProjection } from '#src/desktop/workbench/GlyphWorkbenchProjection.js';
import { GlyphRunStatus } from '#src/desktop/protocol/events/GlyphRunProjection.js';
import { isGlyphRequestEnvelope } from '#src/desktop/protocol/typeguards/isGlyphRequestEnvelope.ts';

const owner = { profileId: 'profile', windowId: 'owner', workspaceId: 'workspace' } as const;
const peer = { ...owner, windowId: 'peer' } as const;
const roots = [{ name: 'project', uri: 'file:///project', canonicalPath: '/project' }] as const;

describe(GlyphDesktopHost, () => {
  it('serializes the revocation failure code for the requesting workbench', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    fixture.connect('first', owner);
    await fixture.receive('first', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    const code = GlyphDesktopErrorCode.ACCOUNT_REVOCATION_UNCONFIRMED;
    const message = 'Issuer revocation could not be confirmed.';
    fixture.runtime.handle.mockRejectedValueOnce(new GlyphDesktopCommandError(code, message));

    await fixture.receive('first', owner, 'signout', {
      type: GlyphWorkbenchCommandType.SIGN_OUT_ACCOUNT,
      account: { provider: 'provider', id: 'account' },
    });

    expect(fixture.events('first')).toContainEqual(
      expect.objectContaining({
        event: { type: GlyphHostEventType.ERROR, requestId: 'signout', error: { code, message, retryable: true } },
      }),
    );
  });

  it('lets only the workspace owner update its live sub-agent limit without interrupting the runtime', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    fixture.connect('first', owner);
    await fixture.receive('first', owner, 'initial-limit', { ...attach, maxLiveSubagents: 12 });
    const input = fixture.factory.create.mock.calls[0]![0] as Parameters<
      GlyphDesktopWorkspaceRuntimeFactory['create']
    >[0];
    expect(input.readSubagentLimit?.()).toBe(12);

    fixture.connect('second', peer);
    await fixture.receive('second', peer, 'peer-limit', { ...attach, maxLiveSubagents: 99 });
    expect(input.readSubagentLimit?.()).toBe(12);

    await fixture.receive('first', owner, 'new-limit', { ...attach, maxLiveSubagents: 0 });
    expect(input.readSubagentLimit?.()).toBe(0);
    expect(fixture.factory.create).toHaveBeenCalledOnce();
    expect(fixture.runtime.connectionLost).not.toHaveBeenCalled();
    expect(input.assertTrusted).not.toThrow();
  });

  it('applies and resets only the owning window’s provider model preferences', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    const model = { kind: 'model', slug: 'child' } as const;
    fixture.connect('first', owner);
    await fixture.receive('first', owner, 'initial', { ...attach, subagentModels: [{ provider: 'x', model }] });
    const input = fixture.factory.create.mock.calls[0]![0] as Parameters<
      GlyphDesktopWorkspaceRuntimeFactory['create']
    >[0];
    expect(input.readSubagentModel?.('x')).toEqual(model);
    expect(input.readSubagentModel?.('y')).toBeUndefined();

    fixture.connect('second', peer);
    await fixture.receive('second', peer, 'peer-attach', {
      ...attach,
      subagentModels: [{ provider: 'x', model: { kind: 'disabled' } }],
    });
    expect(input.readSubagentModel?.('x')).toEqual(model);

    const update = { type: GlyphWorkbenchCommandType.UPDATE_SUBAGENT_PREFERENCES } as const;
    await fixture.receive('second', peer, 'peer-reset', update);
    expect(input.readSubagentModel?.('x')).toEqual(model);

    await fixture.receive('first', owner, 'invalid-limit', { ...update, maxLiveSubagents: -1 });
    expect(fixture.events('first').at(-1)?.event).toMatchObject({
      type: GlyphHostEventType.ERROR,
      error: { code: GlyphDesktopErrorCode.INVALID_REQUEST, message: 'Invalid sub-agent limit.' },
    });
    await fixture.receive('first', owner, 'invalid-models', {
      ...update,
      subagentModels: [
        { provider: 'x', model },
        { provider: 'x', model },
      ],
    });
    expect(fixture.events('first').at(-1)?.event).toMatchObject({
      type: GlyphHostEventType.ERROR,
      error: { code: GlyphDesktopErrorCode.INVALID_REQUEST, message: 'Invalid sub-agent model preferences.' },
    });
    expect(input.readSubagentModel?.('x')).toEqual(model);

    const snapshot = vi.spyOn(fixture.runtime, 'snapshot');
    snapshot.mockRejectedValue(new Error('Snapshot is busy with streaming events.'));
    await fixture.receive('first', owner, 'reset', update);
    expect(fixture.events('first').at(-1)?.event).toEqual({
      type: GlyphHostEventType.COMMAND_RESULT,
      requestId: 'reset',
      ok: true,
    });
    expect(snapshot).not.toHaveBeenCalled();
    expect(input.readSubagentModel?.('x')).toBeUndefined();
    expect(fixture.factory.create).toHaveBeenCalledOnce();
    expect(fixture.runtime.connectionLost).not.toHaveBeenCalled();
  });

  it('returns the account model catalog only to the requesting owner', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    fixture.connect('first', owner);
    await fixture.receive('first', owner, 'attach-owner', attach);
    fixture.connect('second', peer);
    await fixture.receive('second', peer, 'attach-peer', attach);
    const models = {
      type: GlyphHostEventType.ACCOUNT_MODELS,
      lookupId: 'model-picker',
      models: [{ slug: 'model', name: 'Model' }],
    } as const;
    fixture.runtime.handle.mockImplementationOnce(async (_command, context) => {
      context?.emit(models);
    });
    const command = {
      type: GlyphWorkbenchCommandType.LIST_ACCOUNT_MODELS,
      accountProvider: 'fixture',
      accountId: 'account',
      lookupId: models.lookupId,
    } as const;

    await fixture.receive('second', peer, 'peer-models', command);
    expect(fixture.runtime.handle).not.toHaveBeenCalled();
    await fixture.receive('first', owner, 'owner-models', command);
    expect(fixture.events('first').some(({ event }) => event === models)).toBe(true);
    expect(fixture.events('second').some(({ event }) => event.type === GlyphHostEventType.ACCOUNT_MODELS)).toBe(false);
  });

  it('rechecks the owning connection, attachment and trust generation at disclosure', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    fixture.connect('first', owner);
    await fixture.receive('first', owner, 'attach', attach);
    const input = fixture.factory.create.mock.calls[0]![0] as Parameters<
      GlyphDesktopWorkspaceRuntimeFactory['create']
    >[0];
    expect(input.assertTrusted).not.toThrow();
    await fixture.host.disconnect('first');
    expect(input.assertTrusted).toThrow();
    fixture.connect('next', owner);
    expect(input.assertTrusted).toThrow();
    await fixture.receive('next', owner, 'reattach', attach);
    expect(input.assertTrusted).not.toThrow();
    await fixture.receive('next', owner, 'other', { ...attach, roots: [{ ...roots[0], canonicalPath: '/other' }] });
    expect(input.assertTrusted).toThrow();
    await fixture.receive('next', owner, 'restore', attach);
    expect(input.assertTrusted).not.toThrow();
    await fixture.receive('next', owner, 'revoke', { ...attach, trusted: false });
    expect(input.assertTrusted).toThrow();
    await fixture.receive('next', owner, 'grant', attach);
    expect(input.assertTrusted).toThrow();
  });

  it('revokes queued commands on disconnect and trust loss even when the same window reconnects', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    const list = { type: GlyphWorkbenchCommandType.LIST_CHATS } as const;
    fixture.connect('first', owner);
    await fixture.receive('first', owner, 'attach', attach);
    await fixture.receive('first', owner, 'first-list', list);
    const first = fixture.runtime.handle.mock.lastCall![1]!.signal;
    expect(first.aborted).toBe(false);
    await fixture.host.disconnect('first');
    expect(first.aborted).toBe(true);
    fixture.connect('next', owner);
    await fixture.receive('next', owner, 'reattach', attach);
    await fixture.receive('next', owner, 'next-list', list);
    const next = fixture.runtime.handle.mock.lastCall![1]!.signal;
    expect(next.aborted).toBe(false);
    await fixture.receive('next', owner, 'revoke', { ...attach, trusted: false });
    expect(next.aborted).toBe(true);
    expect(first.aborted).toBe(true);
  });

  it('withholds a queued owner mutation after trust is lost and the same window reconnects', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    const command = {
      type: GlyphWorkbenchCommandType.CREATE_USER_RULE,
      name: 'Local rule',
      activation: 'manual',
    } as const;
    fixture.connect('first', owner);
    await fixture.receive('first', owner, 'attach', attach);
    const ready = new Deferred<void>();
    const release = new Deferred<void>();
    const publishChange = vi.fn();
    fixture.runtime.handle.mockImplementationOnce(async (_command, context) => {
      ready.resolve();
      await release.promise;
      context!.signal.throwIfAborted();
      publishChange();
    });

    const queued = fixture.receive('first', owner, 'create', command);
    await ready.promise;
    try {
      await fixture.receive('first', owner, 'downgrade', { ...attach, trusted: false });
      await fixture.host.disconnect('first');
      fixture.connect('next', owner);
      await fixture.receive('next', owner, 'reattach', attach);
    } finally {
      release.resolve();
      await queued;
    }

    expect(publishChange).not.toHaveBeenCalled();
    await fixture.receive('next', owner, 'new-create', command);
    expect(fixture.events('next').at(-1)?.event).toMatchObject({
      type: GlyphHostEventType.COMMAND_RESULT,
      requestId: 'new-create',
      ok: true,
    });
  });
  it.each(['connected', 'disconnected', 'reconnected'] as const)(
    'drains conflicting repository children while the peer is %s',
    async state => {
      const fixture = new HostFixture();
      onTestFinished(() => fixture.host.dispose());
      fixture.connect('first', owner);
      const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
      await fixture.receive('first', owner, 'owner', attach);
      const input = fixture.factory.create.mock.calls[0]![0] as Parameters<
        GlyphDesktopWorkspaceRuntimeFactory['create']
      >[0];
      const helper = '/host/credential-helper';
      const alias = '/mounted-tools';
      // The production native authority can recognize an overlapping bind mount with a different spelling.
      const native = {
        assertHostPaths: async (paths: readonly string[], proposed: readonly string[]) => {
          if (paths.includes(helper) && proposed.includes(alias)) throw new Error('Mounted host input');
        },
      };
      const authority = new HostExecutionAuthority(input.repositoryProcesses!, native);
      authority.admit(helper);
      const close = new Deferred<void>();
      const started = new Deferred<void>();
      const cancelled = new Deferred<void>();
      const signal = new AbortController().signal;
      const child = authority.run(signal, processSignal => {
        started.resolve();
        processSignal.addEventListener(
          'abort',
          () => {
            cancelled.resolve();
          },
          { once: true },
        );
        return close.promise;
      });
      const rejected = expect(child).rejects.toThrow('workspace is attaching');
      await started.promise;
      const send = vi.fn();
      const peerIdentity = (path: string) => ({ ...peer, windowId: path, workspaceId: path });
      const open = (path: string) => {
        const identity = peerIdentity(path);
        fixture.host.connect(path, identity, send);
        return fixture.receive(path, identity, 'attach', {
          ...attach,
          trusted: false,
          roots: [{ name: 'peer', canonicalPath: path, uri: pathToFileURL(path).toString() }],
        });
      };
      await open('/unrelated');
      expect(input.hostWorkspaceRoots!()).toContain('/unrelated');
      const admission = open(alias);
      await cancelled.promise;
      expect(input.hostWorkspaceRoots!()).not.toContain(alias);
      if (state !== 'connected') await fixture.host.disconnect(alias);
      // A host may reuse its delivery callback on a fresh port for the same window.
      if (state === 'reconnected') fixture.host.connect('next', peerIdentity(alias), send);
      const delivered = send.mock.calls.length;
      const retry = vi.fn(async () => 'started');
      await expect(authority.run(signal, retry)).rejects.toThrow('Mounted host input');
      expect(retry).not.toHaveBeenCalled();
      const other = new HostExecutionAuthority(input.repositoryProcesses!, native);
      other.admit('/host/unrelated');
      await expect(other.run(signal, retry)).resolves.toBe('started');
      close.resolve();
      await rejected;
      await admission;
      if (state !== 'connected') {
        expect(send).toHaveBeenCalledTimes(delivered);
        expect(input.hostWorkspaceRoots!()).not.toContain(alias);
        await expect(authority.run(signal, retry)).resolves.toBe('started');
        return;
      }
      expect(input.hostWorkspaceRoots!()).toContain(alias);
      await expect(authority.run(signal, retry)).rejects.toThrow('Mounted host input');
      expect(retry).toHaveBeenCalledOnce();
    },
  );

  it('withdraws queued commands when trust changes while an earlier attach is collecting a snapshot', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    fixture.connect('owner', owner);
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    await fixture.receive('owner', owner, 'attach', attach);
    await fixture.receive('owner', owner, 'list', { type: GlyphWorkbenchCommandType.LIST_CHATS });
    const context = fixture.runtime.handle.mock.lastCall![1]!;
    let finish!: (value: GlyphRuntimeSnapshot) => void;
    vi.spyOn(fixture.runtime, 'snapshot').mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    );
    const first = fixture.receive('owner', owner, 'refresh', attach);
    const second = fixture.receive('owner', owner, 'downgrade', { ...attach, trusted: false });
    expect(context.signal.aborted).toBe(true);
    expect(() => {
      context.emit({ type: GlyphHostEventType.HOST_STATUS, status: GlyphHostStatus.READY });
    }).toThrow();
    finish({ accounts: [], models: [], chats: [], proposals: [], runs: [] });
    await Promise.all([first, second]);
    expect(
      fixture
        .events('owner')
        .find(entry => entry.event.type === GlyphHostEventType.ERROR && entry.event.requestId === 'refresh'),
    ).toBeDefined();
  });

  it('acknowledges an owner file lookup and withdraws pending results when the workspace detaches', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const resolve = vi.fn(async (): Promise<undefined> => undefined);
    Object.assign(fixture.runtime, { attachmentAccess: { resolve } });
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    const command = {
      type: GlyphWorkbenchCommandType.RESOLVE_ATTACHMENT_RESOURCE,
      lookupId: 'file',
      resource: { path: 'notes.md', uri: 'file:///project/notes.md', folder: false, projectFile: true },
    } as const;
    await fixture.receive('owner', owner, 'file', command);
    expect(resolve).toHaveBeenCalledWith(command.resource, expect.any(AbortSignal));
    const captures = () =>
      fixture
        .events('owner')
        .flatMap(({ event }) => (event.type === GlyphHostEventType.ATTACHMENT_RESOURCE_RESOLVED ? [event] : []));
    expect(captures()).toEqual([{ type: GlyphHostEventType.ATTACHMENT_RESOURCE_RESOLVED, lookupId: 'file' }]);

    const pending = new Deferred<undefined>();
    const started = new Deferred<void>();
    resolve.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    const lookup = fixture.receive('owner', owner, 'pending', command);
    await started.promise;
    await fixture.receive('owner', owner, 'detach', { type: GlyphWorkbenchCommandType.DETACH });
    pending.resolve(undefined);
    await lookup;
    expect(fixture.events('owner').at(-1)?.event).toMatchObject({
      type: GlyphHostEventType.ERROR,
      requestId: 'pending',
    });
    expect(captures()).toHaveLength(1);
  });

  it('accepts a peer selection under another root spelling only when the volume resolves both to one directory', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'glyph-peer-root-spelling-')));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const project = join(directory, 'Project');
    const alternate = join(directory, 'project');
    await mkdir(project);
    const createdSibling = await mkdir(alternate, { recursive: true });
    const resolve = vi.fn(async () => undefined);
    Object.assign(fixture.runtime, { attachmentAccess: { resolve } });
    for (const identity of [owner, peer]) {
      fixture.connect(identity.windowId, identity);
      await fixture.receive(identity.windowId, identity, 'attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots: [{ name: 'Project', canonicalPath: project, uri: pathToFileURL(project).href }],
        trusted: true,
      });
    }
    await fixture.receive('peer', peer, 'lookup', {
      type: GlyphWorkbenchCommandType.RESOLVE_ATTACHMENT_RESOURCE,
      lookupId: 'lookup',
      resource: { path: 'notes.md', uri: pathToFileURL(join(alternate, 'notes.md')).href, folder: false },
    });
    if (createdSibling) {
      expect(resolve).not.toHaveBeenCalled();
      expect(fixture.events('peer').at(-1)?.event).toMatchObject({
        type: GlyphHostEventType.ERROR,
        error: { message: expect.stringContaining('does not belong to the declared workspace path') },
      });
    } else {
      expect(resolve).toHaveBeenCalledWith(
        { path: 'notes.md', uri: pathToFileURL(join(project, 'notes.md')).href, folder: false },
        expect.any(AbortSignal),
      );
    }
  });

  it('routes peer selections by physical folder and rechecks both aliases before returning a listing', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'glyph-peer-folders-')));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const selected = join(directory, 'selected');
    const second = join(directory, 'second');
    const ownerAlias = join(directory, 'owner-alias');
    const peerAlias = join(directory, 'peer-alias');
    await Promise.all([mkdir(selected), mkdir(second)]);
    await Promise.all([symlink(selected, ownerAlias), symlink(selected, peerAlias)]);
    const root = (name: string, canonicalPath: string) => ({
      name,
      canonicalPath,
      uri: pathToFileURL(canonicalPath).href,
    });
    for (const [identity, selectedRoot] of [
      [owner, root('owner-folder', ownerAlias)],
      [peer, root('peer-folder', peerAlias)],
    ] as const) {
      fixture.connect(identity.windowId, identity);
      await fixture.receive(identity.windowId, identity, 'attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots: [root('other', second), selectedRoot],
        trusted: true,
      });
    }
    const listing = { files: ['notes.md'], truncated: false };
    const resolve = vi.fn(async () => listing);
    Object.assign(fixture.runtime, { attachmentAccess: { resolve } });
    const lookup = (id: string, path: string, selectedPath: string) =>
      fixture.receive('peer', peer, id, {
        type: GlyphWorkbenchCommandType.RESOLVE_ATTACHMENT_RESOURCE,
        lookupId: id,
        resource: { path, uri: pathToFileURL(selectedPath).href, folder: true },
      });
    await lookup('root', 'peer-folder', selected);
    expect(resolve).toHaveBeenLastCalledWith(
      { path: 'owner-folder', uri: pathToFileURL(selected).href, folder: true },
      expect.any(AbortSignal),
    );
    await lookup('child', 'peer-folder/src', join(peerAlias, 'src'));
    expect(resolve).toHaveBeenLastCalledWith(
      { path: 'owner-folder/src', uri: pathToFileURL(join(selected, 'src')).href, folder: true },
      expect.any(AbortSignal),
    );
    for (const [id, path, selectedPath, message] of [
      ['unknown', 'missing', selected, 'workspace folder changed'],
      ['parent', 'peer-folder/../other', selected, 'Invalid attachment workspace path'],
      ['unrelated', 'peer-folder', second, 'does not belong to the declared workspace path'],
    ] as const) {
      await lookup(id, path, selectedPath);
      expect(fixture.events('peer').at(-1)?.event).toMatchObject({
        type: GlyphHostEventType.ERROR,
        requestId: id,
        error: { message: expect.stringContaining(message) },
      });
    }
    expect(resolve).toHaveBeenCalledTimes(2);
    const pending = new Deferred<typeof listing>();
    const started = new Deferred<void>();
    resolve.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    const capture = lookup('retargeted', 'peer-folder', selected);
    await started.promise;
    await rm(ownerAlias);
    await symlink(second, ownerAlias);
    pending.resolve(listing);
    await capture;
    expect(fixture.events('peer').at(-1)?.event).toMatchObject({
      type: GlyphHostEventType.ERROR,
      requestId: 'retargeted',
      error: { message: expect.stringContaining('workspace folder changed') },
    });
    expect(
      fixture.events('peer').filter(({ event }) => event.type === GlyphHostEventType.ATTACHMENT_RESOURCE_RESOLVED),
    ).toHaveLength(2);
  });

  it('returns attachment results only to the requesting trusted window and discards revoked lookups', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'glyph-window-attach-')));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const alias = join(directory, 'alias');
    const actual = join(directory, 'root');
    await mkdir(actual);
    await symlink(actual, alias);
    const attach = {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots: [{ name: 'project', canonicalPath: actual, uri: 'file://' + actual }],
      trusted: true,
    } as const;
    const command = {
      type: GlyphWorkbenchCommandType.RESOLVE_ATTACHMENT_RESOURCE,
      lookupId: 'folder',
      resource: { uri: 'file://' + alias, path: '.', folder: true },
    } as const;
    const listing = { files: ['allowed.md'], truncated: false };
    const resolve = vi.fn(async () => listing);
    Object.assign(fixture.runtime, { attachmentAccess: { resolve } });
    for (const [id, identity] of [
      ['owner', owner],
      ['peer', peer],
    ] as const) {
      fixture.connect(id, identity);
      await fixture.receive(
        id,
        identity,
        'attach-' + id,
        id === 'owner'
          ? attach
          : { ...attach, roots: [{ name: 'project', canonicalPath: alias, uri: 'file://' + alias }] },
      );
    }
    await fixture.receive('peer', peer, 'resolve', command);
    expect(resolve).toHaveBeenCalledWith({ ...command.resource, uri: 'file://' + actual }, expect.any(AbortSignal));
    const resolved = { type: GlyphHostEventType.ATTACHMENT_RESOURCE_RESOLVED, lookupId: 'folder', listing };
    expect(fixture.events('peer').at(-2)?.event).toEqual(resolved);
    expect(fixture.events('owner').map(entry => entry.event)).not.toContainEqual(resolved);
    await fixture.receive('peer', peer, 'bad', { ...command, lookupId: '' });
    expect(fixture.events('peer').at(-1)?.event.type).toBe(GlyphHostEventType.ERROR);
    const pending = new Deferred<typeof listing>();
    resolve.mockImplementationOnce(() => pending.promise);
    const lookup = fixture.receive('peer', peer, 'pending', command);
    await vi.waitFor(() => {
      expect(resolve).toHaveBeenCalledTimes(2);
    });
    await fixture.host.disconnect('peer');
    pending.resolve(listing);
    await lookup;
    expect(fixture.events('peer').filter(entry => entry.event.type === resolved.type)).toHaveLength(1);
    await fixture.receive('owner', owner, 'downgrade', { ...attach, trusted: false });
    await fixture.receive('owner', owner, 'denied', command);
    expect(fixture.events('owner').at(-1)?.event.type).toBe(GlyphHostEventType.ERROR);
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('reports an unavailable attachment resolver without dispatching a runtime command', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });

    await fixture.receive('owner', owner, 'resolve', {
      type: GlyphWorkbenchCommandType.RESOLVE_ATTACHMENT_RESOURCE,
      lookupId: 'file',
      resource: { uri: 'file:///project/notes.md', path: 'notes.md', folder: false },
    });

    expect(fixture.runtime.handle).not.toHaveBeenCalled();
    expect(fixture.events('owner').at(-1)?.event).toMatchObject({
      type: GlyphHostEventType.ERROR,
      requestId: 'resolve',
      error: { message: 'Invalid or unavailable attachment resource.' },
    });
  });

  it.each([true, false])('a replacement port negotiates its own attachment (trusted %s)', async trusted => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    let initialize!: (runtime: GlyphDesktopWorkspaceRuntime) => void;
    fixture.factory.create.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          initialize = resolve;
        }),
    );
    fixture.connect('first', owner);
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    const first = fixture.receive('first', owner, 'old-attach', attach);
    const oldQueued = fixture.receive('first', owner, 'old-detach', { type: GlyphWorkbenchCommandType.DETACH });
    await fixture.host.disconnect('first');
    fixture.connect('replacement', owner);
    initialize(fixture.runtime);
    await Promise.all([first, oldQueued]);
    expect(fixture.events('replacement')).toEqual([]);
    await fixture.receive('replacement', owner, 'early', { type: GlyphWorkbenchCommandType.LIST_CHATS });
    expect(fixture.runtime.handle).not.toHaveBeenCalled();
    await fixture.receive('replacement', owner, 'fresh', { ...attach, trusted });
    expect(fixture.events('replacement').at(-1)?.event).toMatchObject({
      type: GlyphHostEventType.COMMAND_RESULT,
      requestId: 'fresh',
      ok: true,
    });
    expect(fixture.events('replacement').some(({ event }) => event.type === GlyphHostEventType.INITIAL_STATE)).toBe(
      true,
    );
  });

  it('returns rule identity lookups only to their authorized attached window', async () => {
    const fixture = new HostFixture();
    const command = {
      type: GlyphWorkbenchCommandType.RESOLVE_RULE_REFERENCE,
      lookupId: 'lookup',
      ruleId: 'old',
    } as const;
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    await fixture.receive('owner', owner, 'attach-owner', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.receive('peer', peer, 'attach-peer', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.receive('peer', peer, 'absent', command);
    expect(fixture.events('peer').at(-2)?.event).toEqual({
      type: GlyphHostEventType.RULE_REFERENCE_RESOLVED,
      lookupId: 'lookup',
    });
    Object.assign(fixture.runtime, { resolveRuleReference: () => 'canonical' });
    await fixture.receive('peer', peer, 'lookup', command);
    expect(fixture.events('peer').at(-2)?.event).toEqual({
      type: GlyphHostEventType.RULE_REFERENCE_RESOLVED,
      lookupId: 'lookup',
      ruleId: 'canonical',
    });
    expect(fixture.events('owner').some(entry => entry.event.type === GlyphHostEventType.RULE_REFERENCE_RESOLVED)).toBe(
      false,
    );
    for (const [i, bad] of [
      { lookupId: null },
      { lookupId: '' },
      { lookupId: 'a'.repeat(65) },
      { ruleId: null },
      { ruleId: '' },
      { ruleId: 'a'.repeat(501) },
    ].entries()) {
      await fixture.receive('peer', peer, 'invalid' + i, { ...command, ...bad } as typeof command);
      expect(fixture.events('peer').at(-1)?.event).toMatchObject({ type: GlyphHostEventType.ERROR });
    }
    await fixture.receive('owner', owner, 'downgrade', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: false,
    });
    await fixture.receive('owner', owner, 'restricted', command);
    expect(fixture.events('owner').at(-1)?.event).toMatchObject({ type: GlyphHostEventType.ERROR });
  });

  it('returns skill identity lookups only to their authorized attached window', async () => {
    const fixture = new HostFixture();
    const command = {
      type: GlyphWorkbenchCommandType.RESOLVE_SKILL_REFERENCE,
      lookupId: 'lookup',
      skillId: 'old',
    } as const;
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    await fixture.receive('owner', owner, 'attach-owner', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.receive('peer', peer, 'attach-peer', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.receive('peer', peer, 'absent', command);
    expect(fixture.events('peer').at(-2)?.event).toEqual({
      type: GlyphHostEventType.SKILL_REFERENCE_RESOLVED,
      lookupId: 'lookup',
    });
    Object.assign(fixture.runtime, { resolveSkillReference: () => 'canonical' });
    await fixture.receive('peer', peer, 'lookup', command);
    expect(fixture.events('peer').at(-2)?.event).toEqual({
      type: GlyphHostEventType.SKILL_REFERENCE_RESOLVED,
      lookupId: 'lookup',
      skillId: 'canonical',
    });
    expect(
      fixture.events('owner').some(entry => entry.event.type === GlyphHostEventType.SKILL_REFERENCE_RESOLVED),
    ).toBe(false);
    for (const [i, bad] of [
      { lookupId: null },
      { lookupId: '' },
      { lookupId: 'a'.repeat(65) },
      { manifestUri: 12 },
      { manifestUri: 'a'.repeat(32769) },
      { skillId: null },
      { skillId: '' },
      { skillId: 'a'.repeat(501) },
    ].entries()) {
      await fixture.receive('peer', peer, 'invalid' + i, { ...command, ...bad } as typeof command);
      expect(fixture.events('peer').at(-1)?.event).toMatchObject({ type: GlyphHostEventType.ERROR });
    }
    await fixture.receive('owner', owner, 'downgrade', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: false,
    });
    await fixture.receive('owner', owner, 'restricted', command);
    expect(fixture.events('owner').at(-1)?.event).toMatchObject({ type: GlyphHostEventType.ERROR });
    await fixture.host.dispose();
  });
  it.each([false, true])(
    'requires peers to match the owning runtime trust (%s) before sharing snapshots or events',
    async trusted => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      fixture.connect('peer', peer);
      await fixture.receive('owner', owner, 'owner-attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted,
      });
      await fixture.receive('peer', peer, 'peer-attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: !trusted,
      });
      expect(fixture.events('peer').some(envelope => envelope.event.type === GlyphHostEventType.INITIAL_STATE)).toBe(
        false,
      );
      fixture.runtime.emit({ type: GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED, sources: [] });
      expect(
        fixture.events('peer').some(envelope => envelope.event.type === GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED),
      ).toBe(false);
      expect(fixture.events('peer').at(-1)?.event).toMatchObject({
        type: GlyphHostEventType.ERROR,
        error: { message: expect.stringContaining('workspace trust') },
      });
      await fixture.host.dispose();
    },
  );
  it('checks project editors using their logical aliases and blocks publication throughout reconnection grace', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'glyph-peer-roots-'));
    onTestFinished(() => rm(parent, { recursive: true, force: true }));
    const root = join(parent, 'project');
    const alias = join(parent, 'alias');
    await mkdir(root);
    await symlink(root, alias);
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    const describeRoot = (path: string) => [
      { name: 'project', uri: pathToFileURL(path).toString(), canonicalPath: path },
    ];
    await fixture.receive('owner', owner, 'owner', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots: describeRoot(root),
      trusted: true,
    });
    await fixture.receive('peer', peer, 'peer', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots: describeRoot(alias),
      trusted: true,
    });
    const destination = join(await realpath(root), '.glyph/skills/example');
    const hostRoots = (
      fixture.factory.create.mock.calls[0]![0] as Parameters<GlyphDesktopWorkspaceRuntimeFactory['create']>[0]
    ).hostWorkspaceRoots!;
    expect(hostRoots()).toEqual(expect.arrayContaining([root, alias, await realpath(root)]));
    expect(fixture.host.trustedSkillEditors(owner, destination)).toEqual([
      {
        identity: peer,
        connectionId: 'peer',
        directoryUri: pathToFileURL(join(alias, '.glyph/skills/example')).toString(),
      },
    ]);
    expect(fixture.host.trustedSkillEditors(owner, join(parent, 'outside'))).toEqual([]);
    await rm(alias);
    expect(hostRoots()).toEqual(expect.arrayContaining([root, alias]));
    expect(() => fixture.host.trustedSkillEditors(owner, destination)).toThrow('unavailable project root');
    await symlink(root, alias);
    await fixture.host.disconnect('peer');
    expect(() => fixture.host.trustedSkillEditors(owner, destination)).toThrow('reconnecting');
    expect(() => fixture.host.trustedSkillEditors(owner)).toThrow('reconnecting');
    await fixture.host.dispose();
  });
  it('blocks publication on a dirty peer opened inside the package and checks each overlapping logical alias', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'glyph-nested-peer-'));
    onTestFinished(() => rm(parent, { recursive: true, force: true }));
    const project = join(parent, 'project');
    const store = join(project, '.glyph', 'skills');
    const destination = join(store, 'example');
    await mkdir(join(destination, 'references'), { recursive: true });
    await mkdir(join(destination, 'scripts'));
    await mkdir(join(store, 'example-sibling'));
    const references = join(parent, 'reference-alias');
    const scripts = join(parent, 'script-alias');
    const storeAlias = join(parent, 'store-alias');
    const unrelated = join(parent, 'other-alias');
    await symlink(join(destination, 'references'), references);
    await symlink(join(destination, 'scripts'), scripts);
    await symlink(store, storeAlias);
    await symlink(join(store, 'example-sibling'), unrelated);
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const describeRoot = (path: string) => ({ name: path, uri: pathToFileURL(path).toString(), canonicalPath: path });
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    const attachPeer = async (id: string, paths: string[]) =>
      fixture.receive('peer', peer, id, {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots: paths.map(path => describeRoot(path)),
        trusted: true,
      });
    await fixture.receive('owner', owner, 'owner', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots: [describeRoot(project)],
      trusted: true,
    });
    await attachPeer('peer', [references, scripts, storeAlias, unrelated]);
    const physical = await realpath(destination);
    expect(fixture.host.trustedSkillEditors(owner, physical).map(value => value.directoryUri)).toEqual(
      [references, scripts, join(storeAlias, 'example')].map(path => pathToFileURL(path).toString()),
    );
    let dirty = true;
    const check = () =>
      assertSkillPackageClean(
        {
          trustedSkillEditors: fixture.host.trustedSkillEditors.bind(fixture.host),
          request: async (identity, input) => {
            if (input.type !== GlyphEditorRequestType.CHECK_SKILL_WORKING_COPIES)
              throw new Error('Unexpected editor request.');
            return {
              operationId: input.operationId,
              ok: true,
              packageClean: !(
                dirty &&
                identity.windowId === peer.windowId &&
                input.directoryUri === pathToFileURL(scripts).toString()
              ),
            };
          },
        },
        owner,
        'project',
        physical,
      );
    await expect(check()).rejects.toThrow('unsaved');
    dirty = false;
    await rm(unrelated);
    await check();
    await symlink(join(destination, 'references'), unrelated);
    await check();
    expect(fixture.host.trustedSkillEditors(owner, physical).map(value => value.directoryUri)).toContain(
      pathToFileURL(unrelated).toString(),
    );
    // Removed directories no longer resolve, but the connected editor can still own dirty resources there.
    const moved = join(parent, 'saved-package');
    await rename(physical, moved);
    expect(fixture.host.trustedSkillEditors(owner, physical).map(editor => editor.directoryUri)).toContain(
      pathToFileURL(scripts).toString(),
    );
    await rename(moved, physical);
    await rm(scripts);
    await symlink(join(store, 'example-sibling'), scripts);
    expect(fixture.host.trustedSkillEditors(owner, join(parent, 'another-project'))).toEqual([]);
    await expect(check()).rejects.toThrow('unavailable project root');
    await attachPeer('unknown', [references, join(parent, 'never-resolved')]);
    await expect(check()).rejects.toThrow('unavailable project root');
    await attachPeer('reconnect', [references]);
    await fixture.host.disconnect('peer');
    await expect(check()).rejects.toThrow('reconnecting');
  });
  it('projects a mounted package into a disjoint editor root and keeps its pre-swap route', async () => {
    const parent = await realpath(await mkdtemp(join(tmpdir(), 'glyph-peer-mount-')));
    onTestFinished(() => rm(parent, { recursive: true, force: true }));
    const registered = join(parent, 'peer');
    const target = join(parent, 'owner', 'package');
    const alias = join(registered, 'mount');
    await mkdir(target, { recursive: true });
    await mkdir(alias, { recursive: true });
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const lookup = vi.fn(() => [target, alias]);
    Object.assign(fixture.factory, { sourcePathAliases: lookup });
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    for (const [key, identity, path] of [
      ['owner', owner, join(parent, 'owner')],
      ['peer', peer, registered],
    ] as const) {
      await fixture.receive(key, identity, 'attach-' + key, {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots: [{ name: key, uri: pathToFileURL(path).toString(), canonicalPath: path }],
        trusted: true,
      });
    }
    const editor = {
      identity: peer,
      connectionId: 'peer',
      directoryUri: pathToFileURL(alias).toString(),
      physicalPackageUri: pathToFileURL(alias).toString(),
    };
    expect(fixture.host.trustedSkillEditors(owner, target)).toEqual([editor]);
    lookup.mockReturnValue([target]);
    expect(fixture.host.trustedSkillEditors(owner, target, [alias])).toEqual([editor]);
    expect(fixture.host.trustedSkillEditors(owner, target)).toEqual([]);
    await fixture.receive('peer', peer, 'inside', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots: [{ name: 'inside', uri: pathToFileURL(alias).toString(), canonicalPath: alias }],
      trusted: true,
    });
    await rm(target, { recursive: true });
    await rm(alias, { recursive: true });
    expect(fixture.host.trustedSkillEditors(owner, target, [alias])).toEqual([editor]);
  });
  it('does not invoke trusted snapshot work for a rejected observer', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    await fixture.receive('owner', owner, 'attach-owner', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.receive('peer', peer, 'attach-peer', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: false,
    });
    const snapshot = vi.spyOn(fixture.runtime, 'snapshot');
    await fixture.receive('peer', peer, 'snapshot-rejected', {
      type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT,
      afterSequence: 0,
    });
    expect(snapshot).not.toHaveBeenCalled();
    await fixture.host.dispose();
  });

  it('withholds live broadcasts from a replacement port until its attachment is authorized', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.host.disconnect('owner');
    fixture.connect('replacement', owner);
    fixture.runtime.emit({ type: GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED, sources: [] });
    expect(fixture.events('replacement')).toEqual([]);
    await fixture.receive('replacement', owner, 'restricted', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: false,
    });
    const after = fixture.events('replacement').at(-1)!.sequence;
    await fixture.receive('replacement', owner, 'resume-restricted', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: false,
      resumeHostGeneration: fixture.host.generation,
      resumeAfterSequence: after - 1,
    });
    expect(
      fixture.events('replacement').some(value => value.event.type === GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED),
    ).toBe(false);
    await fixture.host.dispose();
  });
  it('keeps user-file checks conservative when owner or peer folder aliases change', async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'glyph-user-root-')));
    const fixture = new HostFixture();
    onTestFinished(async () => {
      await fixture.host.dispose();
      await rm(directory, { recursive: true, force: true });
    });
    const project = join(directory, 'project');
    const profile = join(directory, 'profile');
    const replacement = join(directory, 'replacement');
    const alias = join(directory, 'alias');
    for (const path of [project, profile, replacement]) await mkdir(path);
    await symlink(profile, alias);
    const other = { ...peer, workspaceId: 'other' };
    fixture.connect('owner', owner);
    fixture.connect('peer', other);
    const attach = (path: string) => ({
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE as const,
      trusted: true,
      roots: [{ name: 'folder', canonicalPath: path, uri: `file://${path}` }],
    });
    await fixture.receive('owner', owner, 'attach-owner', attach(project));
    await fixture.receive('peer', other, 'attach-peer', attach(alias));
    expect(fixture.host.trustedUserEditors(owner)).toEqual([{ identity: other, connectionId: 'peer' }]);
    await rm(alias);
    await symlink(replacement, alias);
    expect(() => fixture.host.trustedUserEditors(owner, profile)).toThrow('retargeted');
    await rm(alias);
    expect(() => fixture.host.trustedUserEditors(owner)).toThrow('removed');
    await symlink(profile, alias);
    await rm(project, { recursive: true });
    expect(() => fixture.host.trustedUserEditors(owner)).toThrow('removed');
    expect(() => fixture.host.trustedUserEditors(owner, join(directory, 'absent'))).toThrow('removed');
    expect(() => fixture.host.trustedUserEditors(owner, directory)).toThrow('removed');
    expect(fixture.host.trustedUserEditors(owner, join(directory, 'missing-mount'), [project])).toEqual([
      { identity: other, connectionId: 'peer' },
    ]);
    expect(fixture.host.trustedUserEditors(owner, project)).toEqual([{ identity: other, connectionId: 'peer' }]);
  });

  it('allows clean checks after an intended package removal deletes an attached subtree', async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'glyph-user-removal-')));
    const fixture = new HostFixture();
    onTestFinished(async () => {
      await fixture.host.dispose();
      await rm(directory, { recursive: true, force: true });
    });
    const packagePath = join(directory, 'package');
    const references = join(packagePath, 'references');
    await mkdir(references, { recursive: true });
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      trusted: true,
      roots: [{ name: 'references', canonicalPath: references, uri: `file://${references}` }],
    });
    await rm(packagePath, { recursive: true });
    expect(fixture.host.trustedUserEditors(owner, packagePath)).toEqual([]);
  });
  it('checks trusted user working-copy peers including disconnected or reconnecting windows', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE as const, roots, trusted: true };
    expect(fixture.host.trustedUserEditors(owner)).toEqual([]);
    await fixture.receive('owner', owner, 'owner-attach', attach);
    await fixture.receive('peer', peer, 'peer-attach', attach);
    expect(fixture.host.trustedUserEditors(owner)).toEqual([{ identity: peer, connectionId: 'peer' }]);
    await fixture.host.disconnect('peer');
    expect(() => fixture.host.trustedUserEditors(owner)).toThrow('reconnecting');
    fixture.connect('new', peer);
    expect(() => fixture.host.trustedUserEditors(owner)).toThrow('reconnecting');
    const pending = fixture.receive('new', peer, 'peer-reattach', attach);
    expect(() => fixture.host.trustedUserEditors(owner)).toThrow('reconnecting');
    await pending;
    expect(fixture.host.trustedUserEditors(owner)).toEqual([{ identity: peer, connectionId: 'new' }]);
    await fixture.host.dispose();
  });
  it.each([false, true])(
    'requires peers to match the owning runtime trust (%s) before sharing snapshots or events',
    async trusted => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      fixture.connect('peer', peer);
      await fixture.receive('owner', owner, 'owner-attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted,
      });
      await fixture.receive('peer', peer, 'peer-attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: !trusted,
      });
      expect(fixture.events('peer').some(envelope => envelope.event.type === GlyphHostEventType.INITIAL_STATE)).toBe(
        false,
      );
      fixture.runtime.emit({ type: GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED, sources: [] });
      expect(
        fixture.events('peer').some(envelope => envelope.event.type === GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED),
      ).toBe(false);
      expect(fixture.events('peer').at(-1)?.event).toMatchObject({
        type: GlyphHostEventType.ERROR,
        error: { message: expect.stringContaining('workspace trust') },
      });
      await fixture.host.dispose();
    },
  );
  it('does not invoke trusted snapshot work for a rejected observer', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    await fixture.receive('owner', owner, 'attach-owner', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.receive('peer', peer, 'attach-peer', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: false,
    });
    const snapshot = vi.spyOn(fixture.runtime, 'snapshot');
    await fixture.receive('peer', peer, 'snapshot-rejected', {
      type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT,
      afterSequence: 0,
    });
    expect(snapshot).not.toHaveBeenCalled();
    await fixture.host.dispose();
  });

  it('withholds live broadcasts from a replacement port until its attachment is authorized', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.host.disconnect('owner');
    fixture.connect('replacement', owner);
    fixture.runtime.emit({ type: GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED, sources: [] });
    expect(fixture.events('replacement')).toEqual([]);
    await fixture.receive('replacement', owner, 'restricted', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: false,
    });
    const after = fixture.events('replacement').at(-1)!.sequence;
    await fixture.receive('replacement', owner, 'resume-restricted', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: false,
      resumeHostGeneration: fixture.host.generation,
      resumeAfterSequence: after - 1,
    });
    expect(
      fixture.events('replacement').some(value => value.event.type === GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED),
    ).toBe(false);
    await fixture.host.dispose();
  });
  it.each([false, true])(
    'requires peers to match the owning runtime trust (%s) before sharing snapshots or events',
    async trusted => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      fixture.connect('peer', peer);
      await fixture.receive('owner', owner, 'owner-attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted,
      });
      await fixture.receive('peer', peer, 'peer-attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: !trusted,
      });
      expect(fixture.events('peer').some(envelope => envelope.event.type === GlyphHostEventType.INITIAL_STATE)).toBe(
        false,
      );
      fixture.runtime.emit({ type: GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED, sources: [] });
      expect(
        fixture.events('peer').some(envelope => envelope.event.type === GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED),
      ).toBe(false);
      expect(fixture.events('peer').at(-1)?.event).toMatchObject({
        type: GlyphHostEventType.ERROR,
        error: { message: expect.stringContaining('workspace trust') },
      });
      await fixture.host.dispose();
    },
  );
  it('quarantines an observer immediately when it revokes trust and prevents journal replay', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    await fixture.receive('owner', owner, 'owner-attach', attach);
    await fixture.receive('peer', peer, 'peer-attach', attach);
    const count = fixture
      .events('peer')
      .filter(envelope => envelope.event.type === GlyphHostEventType.INITIAL_STATE).length;
    await fixture.receive('peer', peer, 'revoke', { ...attach, trusted: false });
    await fixture.receive('peer', peer, 'snapshot', {
      type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT,
      afterSequence: 0,
    });
    fixture.runtime.emit({ type: GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED, sources: [] });
    expect(
      fixture.events('peer').filter(envelope => envelope.event.type === GlyphHostEventType.INITIAL_STATE),
    ).toHaveLength(count);
    expect(
      fixture.events('peer').some(envelope => envelope.event.type === GlyphHostEventType.INSTRUCTION_SOURCES_CHANGED),
    ).toBe(false);
    await fixture.receive('peer', peer, 'trust-again', {
      ...attach,
      resumeHostGeneration: fixture.host.generation,
      resumeAfterSequence: 0,
    });
    expect(
      fixture.events('peer').filter(envelope => envelope.event.type === GlyphHostEventType.INITIAL_STATE),
    ).toHaveLength(count + 1);
    await fixture.host.dispose();
  });
  beforeEach(() => {
    vi.mocked(isGlyphRequestEnvelope).mockReturnValue(true);
  });

  it('selects currently trusted windows sharing the physical user store across profiles and fails closed during their attachment transitions', async () => {
    const fixture = new HostFixture();
    const windowRoots = (id: string) => [{ name: id, uri: 'file:///' + id, canonicalPath: '/' + id }];
    const trusted = { ...peer, workspaceId: 'other-root' };
    const foreign = { ...trusted, profileId: 'other-profile', windowId: 'foreign' };
    const restricted = { ...trusted, windowId: 'restricted', workspaceId: 'third-root' };
    for (const [id, identity, trust] of [
      ['owner', owner, true],
      ['trusted', trusted, true],
      ['foreign', foreign, true],
      ['restricted', restricted, false],
    ] as const) {
      fixture.connect(id, identity);
      await fixture.receive(id, identity, 'attach-' + id, {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots: windowRoots(id),
        trusted: trust,
      });
    }
    expect(fixture.host.trustedSkillEditors(owner)).toEqual([
      { identity: trusted, connectionId: 'trusted' },
      { identity: foreign, connectionId: 'foreign' },
    ]);
    const resync = fixture.receive('trusted', trusted, 'resync', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots: windowRoots('trusted'),
      trusted: true,
    });
    expect(() => fixture.host.trustedSkillEditors(owner)).toThrow('reconnecting');
    await resync;
    await fixture.receive('trusted', trusted, 'revoke', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots: windowRoots('trusted'),
      trusted: false,
    });
    expect(fixture.host.trustedSkillEditors(owner)).toEqual([{ identity: foreign, connectionId: 'foreign' }]);
    await fixture.host.dispose();
  });

  describe(GlyphDesktopHost.prototype.receive, () => {
    it('rejects invalid request envelopes', async () => {
      vi.mocked(isGlyphRequestEnvelope).mockReturnValue(false);
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      // @ts-expect-error - invalid request envelope
      await expect(fixture.receive('owner', owner, 'invalid', { type: 'invalid' })).rejects.toThrow(
        'Invalid request envelope.',
      );
    });
  });

  it('rejects new commands as soon as host shutdown starts, before runtime disposal finishes', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    const stopping = fixture.host.dispose();
    await fixture.receive('owner', owner, 'too-late', {
      type: GlyphWorkbenchCommandType.SEND,
      chatId: 'chat',
      runId: 'run',
      text: 'must not start',
      attachments: [],
    });
    await stopping;
    expect(fixture.runtime.handle).not.toHaveBeenCalled();
  });

  it.each(['expiry', 'shutdown'] as const)(
    'does not resurrect a retired runtime through queued attachment after %s',
    async retirement => {
      vi.useFakeTimers();
      const fixture = new HostFixture();
      let release!: () => void;
      const barrier = new Promise<void>(resolve => {
        release = resolve;
      });
      fixture.factory.create.mockImplementationOnce(async () => {
        await barrier;
        return fixture.runtime;
      });
      fixture.connect('owner', owner);
      const first = fixture.receive('owner', owner, 'initial', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: false,
      });
      const second = fixture.receive('owner', owner, 'grant', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
      });
      let shutdown: Promise<void> | undefined;
      try {
        if (retirement === 'expiry') {
          await fixture.host.disconnect('owner');
          await vi.advanceTimersByTimeAsync(30_000);
        } else shutdown = fixture.host.dispose();
        release();
        await Promise.all([first, second, shutdown]);
        expect(fixture.factory.create).toHaveBeenCalledOnce();
        expect(fixture.runtime.dispose).toHaveBeenCalledOnce();
        if (retirement === 'expiry') {
          fixture.connect('replacement', peer);
          await fixture.receive('replacement', peer, 'attach-replacement', {
            type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
            roots,
            trusted: true,
          });
          expect(
            fixture.events('replacement').find(event => event.event.type === GlyphHostEventType.INITIAL_STATE)?.event,
          ).toMatchObject({ state: { ownerWindowId: peer.windowId, readOnly: false } });
        }
      } finally {
        release();
        await Promise.all([first, second, shutdown]);
        await fixture.host.dispose();
        vi.useRealTimers();
      }
    },
  );

  it('blocks runtime commands while an attachment snapshot is still pending', async () => {
    const fixture = new HostFixture();
    const command = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'first', command);
    let release!: (value: GlyphRuntimeSnapshot) => void;
    vi.spyOn(fixture.runtime, 'snapshot').mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = resolve;
        }),
    );
    const attaching = fixture.receive('owner', owner, 'again', command);
    await fixture.receive('owner', owner, 'during', {
      type: GlyphWorkbenchCommandType.SEND,
      chatId: 'chat',
      runId: 'run',
      text: 'blocked',
      attachments: [],
    });
    expect(fixture.runtime.handle).not.toHaveBeenCalled();
    release({ accounts: [], models: [], chats: [], proposals: [], runs: [] });
    await attaching;
    await fixture.receive('owner', owner, 'after', {
      type: GlyphWorkbenchCommandType.SEND,
      chatId: 'chat',
      runId: 'run',
      text: 'allowed',
      attachments: [],
    });
    expect(fixture.runtime.handle).toHaveBeenCalledOnce();
    await fixture.host.dispose();
  });

  it.each([false, true])(
    'serializes an overlapping trust change from %s before allowing runtime commands',
    async initiallyTrusted => {
      const fixture = new HostFixture();
      let release!: () => void;
      const barrier = new Promise<void>(resolve => {
        release = resolve;
      });
      fixture.factory.create.mockImplementationOnce(async () => {
        await barrier;
        return fixture.runtime;
      });
      fixture.connect('owner', owner);
      const first = fixture.receive('owner', owner, 'initial', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: initiallyTrusted,
      });
      await vi.waitFor(() => {
        expect(fixture.factory.create).toHaveBeenCalledOnce();
      });
      const second = fixture.receive('owner', owner, 'changed', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: !initiallyTrusted,
      });
      release();
      await Promise.all([first, second]);
      expect(fixture.factory.create.mock.calls.map(([input]) => (input as { trusted: boolean }).trusted)).toEqual([
        initiallyTrusted,
        !initiallyTrusted,
      ]);
      expect(fixture.runtime.dispose).toHaveBeenCalledOnce();
      await fixture.host.dispose();
    },
  );

  it('passes trust into runtime creation and replaces the deferred runtime before granting mutation authority', async () => {
    const fixture = new HostFixture();
    const create = vi.spyOn(fixture.factory, 'create');
    fixture.connect('owner', owner);
    for (const trusted of [false, true, false]) {
      await fixture.receive('owner', owner, `trust-${create.mock.calls.length}`, {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted,
      });
      expect(create.mock.lastCall?.[0]).toMatchObject({ trusted });
    }
    expect(create).toHaveBeenCalledTimes(3);
    expect(fixture.runtime.dispose).toHaveBeenCalledTimes(2);
    await fixture.host.dispose();
  });

  it('drains the owning runtime when trust is revoked and rejects further mutations', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.receive('owner', owner, 'revoke', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: false,
    });
    expect.soft(fixture.runtime.connectionLost).toHaveBeenCalledWith(owner.windowId);
    expect.soft(fixture.runtime.dispose).toHaveBeenCalledOnce();
    await fixture.receive('owner', owner, 'accept', {
      type: GlyphWorkbenchCommandType.ACCEPT_PROPOSAL_ITEM,
      chatId: 'chat',
      proposalId: 'proposal',
      itemId: 'item',
    });
    expect(errorCodes(fixture.events('owner'))).toContain('UNTRUSTED_WORKSPACE');
    await fixture.host.dispose();
  });

  it.each([
    { type: GlyphWorkbenchCommandType.SIGN_IN_ACCOUNT } as const,
    { type: GlyphWorkbenchCommandType.SIGN_OUT_ACCOUNT, account: { provider: 'fixture', id: 'account' } } as const,
    { type: GlyphWorkbenchCommandType.CANCEL_ACCOUNT_SIGN_IN } as const,
    { type: GlyphWorkbenchCommandType.SELECT_ACCOUNT, accountProvider: 'fixture', accountId: 'account' } as const,
  ])('allows $type in Restricted Mode only from the owning window', async command => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: false } as const;
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    await fixture.receive('owner', owner, 'attach-owner', attach);
    await fixture.receive('peer', peer, 'attach-peer', attach);

    await fixture.receive('owner', owner, 'owner-account-command', command);
    await fixture.receive('peer', peer, 'peer-account-command', command);

    expect(fixture.runtime.handle).toHaveBeenCalledExactlyOnceWith(
      command,
      expect.objectContaining({ windowId: owner.windowId }),
    );
    expect(errorCodes(fixture.events('owner'))).not.toContain('UNTRUSTED_WORKSPACE');
    expect(errorCodes(fixture.events('peer'))).toContain('WORKSPACE_BUSY');
  });

  it('rejects an unclassified wire command before it reaches the runtime', async () => {
    const fixture = new HostFixture();
    onTestFinished(() => fixture.host.dispose());
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });

    // @ts-expect-error - simulate a wire command outside this host's protocol union
    await fixture.receive('owner', owner, 'unknown', { type: 'future_command' });

    expect(fixture.runtime.handle).not.toHaveBeenCalled();
    expect(fixture.events('owner').at(-1)?.event).toMatchObject({
      type: GlyphHostEventType.ERROR,
      requestId: 'unknown',
      error: { code: 'INVALID_REQUEST', message: 'Unknown desktop command.', retryable: false },
    });
  });

  it('never restores an older streaming snapshot over a completed run emitted during capture', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    const run = {
      chatId: 'chat',
      runId: 'run',
      status: GlyphRunStatus.STREAMING,
      text: 'partial',
      reasoning: '',
      tools: [],
    };
    let finish!: (state: GlyphRuntimeSnapshot) => void;
    const stale = { accounts: [], models: [], chats: [], proposals: [], runs: [run] };
    vi.spyOn(fixture.runtime, 'snapshot')
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finish = resolve;
          }),
      )
      .mockResolvedValue({ ...stale, runs: [{ ...run, status: GlyphRunStatus.COMPLETED, text: 'complete' }] });
    const capturing = fixture.receive('owner', owner, 'snapshot', {
      type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT,
      afterSequence: 0,
    });
    fixture.runtime.emit({
      type: GlyphHostEventType.RUN_STATE,
      run: { ...run, status: GlyphRunStatus.COMPLETED, text: 'complete' },
    });
    finish(stale);
    await capturing;
    const snapshots = fixture
      .events('owner')
      .filter(envelope => envelope.event.type === GlyphHostEventType.INITIAL_STATE);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]?.event).toMatchObject({
      state: { runs: [{ status: GlyphRunStatus.COMPLETED, text: 'complete' }] },
    });
    expect(fixture.events('owner').at(-1)?.event).toMatchObject({
      type: GlyphHostEventType.COMMAND_RESULT,
      requestId: 'snapshot',
      ok: true,
    });
    const projection = new GlyphWorkbenchProjection();
    for (const envelope of fixture.events('owner')) projection.accept(envelope.event);
    expect(projection.state.runs[0]).toMatchObject({ status: GlyphRunStatus.COMPLETED, text: 'complete' });
    await fixture.host.dispose();
  });

  it('cleans up an abandoned owner even when runtime initialization outlasts the reconnect grace period', async () => {
    vi.useFakeTimers();
    const fixture = new HostFixture();
    let initialize!: (runtime: GlyphDesktopWorkspaceRuntime) => void;
    fixture.factory.create.mockImplementationOnce(() => {
      return new Promise(resolve => {
        initialize = resolve;
      });
    });
    fixture.connect('owner', owner);
    const attaching = fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    try {
      await fixture.host.disconnect('owner');
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      initialize(fixture.runtime);
      await attaching;
      await vi.advanceTimersByTimeAsync(1);
      expect(fixture.runtime.dispose).toHaveBeenCalledOnce();
      fixture.connect('replacement', peer);
      await fixture.receive('replacement', peer, 'attach-replacement', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
      });
      expect(
        fixture.events('replacement').find(value => value.event.type === GlyphHostEventType.INITIAL_STATE)?.event,
      ).toMatchObject({ state: { readOnly: false, ownerWindowId: peer.windowId } });
    } finally {
      initialize(fixture.runtime);
      await attaching;
      await fixture.host.dispose();
      vi.useRealTimers();
    }
  });

  it('waits for the previous owner’s runtime to stop before allowing a replacement writer', async () => {
    const fixture = new HostFixture();
    let finish!: () => void;
    fixture.runtime.dispose.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
    const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', attach);
    const detached = fixture.receive('owner', owner, 'detach', { type: GlyphWorkbenchCommandType.DETACH });
    fixture.connect('replacement', peer);
    const replacement = fixture.receive('replacement', peer, 'attach-replacement', attach);
    try {
      await vi.waitFor(() => {
        expect(fixture.runtime.dispose).toHaveBeenCalledOnce();
      });
      expect(fixture.factory.create).toHaveBeenCalledOnce();
      expect(fixture.events('replacement')).toEqual([]);
    } finally {
      finish();
      await Promise.all([detached, replacement]);
      await fixture.host.dispose();
    }
    expect(
      fixture.events('replacement').find(event => event.event.type === GlyphHostEventType.INITIAL_STATE)?.event,
    ).toMatchObject({ state: { readOnly: false, ownerWindowId: peer.windowId } });
  });

  it('expires an abandoned connection’s ownership and disposes its runtime so a replacement window can write', async () => {
    vi.useFakeTimers();
    const fixture = new HostFixture();
    try {
      fixture.connect('owner', owner);
      const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
      await fixture.receive('owner', owner, 'attach-owner', attach);
      await fixture.host.disconnect('owner');
      // A reconnect grace period is allowed; indefinite ownership is not.
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      fixture.connect('replacement', peer);
      await fixture.receive('replacement', peer, 'attach-replacement', attach);
      const snapshot = fixture
        .events('replacement')
        .find(value => value.event.type === GlyphHostEventType.INITIAL_STATE);
      expect.soft(snapshot?.event).toMatchObject({ state: { readOnly: false, ownerWindowId: peer.windowId } });
      expect.soft(fixture.runtime.dispose).toHaveBeenCalledOnce();
    } finally {
      await fixture.host.dispose();
      vi.useRealTimers();
    }
  });

  it.each([3, 520])(
    'recovers a renderer missing %s events using replay or an authoritative snapshot',
    async missingCount => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      await fixture.receive('owner', owner, 'attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
      });
      const cursor = new GlyphHostEventCursor();
      for (const event of fixture.events('owner')) expect(cursor.accept(event)).toBe(GlyphHostEventDisposition.APPLY);
      const lastApplied = cursor.watermark;
      for (let index = 0; index < missingCount; index++)
        fixture.runtime.emit({ type: GlyphHostEventType.HOST_STATUS, status: GlyphHostStatus.READY });
      const gap = fixture.events('owner').at(-1)!;
      expect(cursor.accept(gap)).toBe(GlyphHostEventDisposition.RECOVER);
      expect(cursor.watermark).toBe(lastApplied);
      const beforeRecovery = fixture.events('owner').length;
      await fixture.receive('owner', owner, 'recover', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
        ...cursor.resume,
      });
      const recovery = fixture.events('owner').slice(beforeRecovery);
      expect(recovery[0]?.event.type).toBe(
        missingCount > 512 ? GlyphHostEventType.INITIAL_STATE : GlyphHostEventType.HOST_STATUS,
      );
      for (const event of recovery) expect(cursor.accept(event)).toBe(GlyphHostEventDisposition.APPLY);
      expect(cursor.watermark).toBe(recovery.at(-1)!.sequence);
      expect(cursor.accept(gap)).toBe(GlyphHostEventDisposition.DUPLICATE);
      expect(fixture.factory.create).toHaveBeenCalledTimes(1);
    },
  );

  it('shares a single initializing runtime when two windows attach concurrently', async () => {
    const fixture = new HostFixture();
    let ready!: (runtime: GlyphDesktopWorkspaceRuntime) => void;
    fixture.factory.create.mockImplementationOnce(() => {
      return new Promise(resolve => {
        ready = resolve;
      });
    });
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    const command = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    const first = fixture.receive('owner', owner, 'attach-owner', command);
    const second = fixture.receive('peer', peer, 'attach-peer', command);
    expect(fixture.factory.create).toHaveBeenCalledTimes(1);
    ready(fixture.runtime);
    await Promise.all([first, second]);
    const peerSnapshot = fixture
      .events('peer')
      .find(envelope => envelope.event.type === GlyphHostEventType.INITIAL_STATE);
    expect(peerSnapshot?.event).toMatchObject({ state: { readOnly: true, ownerWindowId: owner.windowId } });
  });

  it('releases ownership after initialization fails so another window can retry', async () => {
    const fixture = new HostFixture();
    fixture.factory.create.mockRejectedValueOnce(new Error('Initialization failed'));
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    const command = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
    await fixture.receive('owner', owner, 'attach-owner', command);
    await fixture.receive('peer', peer, 'attach-peer', command);
    expect(fixture.factory.create).toHaveBeenCalledTimes(2);
    const snapshot = fixture.events('peer').find(envelope => envelope.event.type === GlyphHostEventType.INITIAL_STATE);
    expect(snapshot?.event).toMatchObject({ state: { readOnly: false, ownerWindowId: peer.windowId } });
  });

  it('negotiates identity, deduplicates commands, and publishes ordered events', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });

    expect(fixture.factory.create).toHaveBeenCalledTimes(1);
    expect(fixture.events('owner').map(event => event.event.type)).toEqual(['initial_state', 'command_result']);
    expect(fixture.events('owner').map(event => event.sequence)).toEqual([1, 2]);

    const command = { type: GlyphWorkbenchCommandType.LIST_CHATS } as const;
    await fixture.receive('owner', owner, 'list', command);
    await fixture.receive('owner', owner, 'list', command);

    expect(fixture.runtime.handle).toHaveBeenCalledTimes(1);
    expect(fixture.events('owner').map(event => event.event.type)).toEqual([
      'initial_state',
      'command_result',
      'host_status',
      'command_result',
      'command_result',
    ]);
    expect(fixture.events('owner').map(event => event.sequence)).toEqual([1, 2, 3, 4, 5]);
  });

  it.each([1, 2, 999])('rejects spoofed connection authority and incompatible protocol version %s', async version => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    await fixture.host.receive('owner', {
      ...request(owner, 'spoof', { type: GlyphWorkbenchCommandType.LIST_CHATS }),
      windowId: 'other',
    });
    await fixture.host.receive('owner', {
      ...request(owner, 'version', { type: GlyphWorkbenchCommandType.LIST_CHATS }),
      protocolVersion: version,
    });

    expect(errorCodes(fixture.events('owner'))).toEqual(['UNAUTHORIZED', 'PROTOCOL_MISMATCH']);
    expect(fixture.factory.create).not.toHaveBeenCalled();
  });

  it('allows a read-only peer but reserves state-changing commands for the owner', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    fixture.connect('peer', peer);
    await fixture.receive('owner', owner, 'attach-owner', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.receive('peer', peer, 'attach-peer', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.receive('peer', peer, 'read', { type: GlyphWorkbenchCommandType.LIST_CHATS });
    await fixture.receive('peer', peer, 'mutate', {
      type: GlyphWorkbenchCommandType.CANCEL_RUN,
      chatId: 'chat',
      runId: 'run',
    });

    const peerSnapshot = fixture.events('peer').find(
      (
        event,
      ): event is GlyphHostEventEnvelope & {
        event: Extract<GlyphHostEvent, { type: GlyphHostEventType.INITIAL_STATE }>;
      } => event.event.type === GlyphHostEventType.INITIAL_STATE,
    );
    expect(peerSnapshot?.event.state).toMatchObject({ ownerWindowId: 'owner', readOnly: true });
    expect(fixture.runtime.handle).toHaveBeenCalledTimes(1);
    expect(errorCodes(fixture.events('peer'))).toContain('WORKSPACE_BUSY');
  });

  it('journals events while disconnected and replays only within the same host generation', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    const lastSeen = fixture.events('owner').at(-1)!.sequence;
    await fixture.host.disconnect('owner');

    fixture.connect('owner-reloaded', owner);
    await fixture.receive('owner-reloaded', owner, 'resume', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
      resumeHostGeneration: fixture.host.generation,
      resumeAfterSequence: lastSeen,
    });

    expect(fixture.events('owner-reloaded').map(event => event.event.type)).toEqual(['host_status', 'command_result']);
    expect(fixture.factory.create).toHaveBeenCalledTimes(1);

    await fixture.host.disconnect('owner-reloaded');
    fixture.connect('owner-restarted', owner);
    await fixture.receive('owner-restarted', owner, 'snapshot', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
      resumeHostGeneration: 'old-generation',
      resumeAfterSequence: lastSeen,
    });
    expect(fixture.events('owner-restarted').map(event => event.event.type)).toEqual([
      'initial_state',
      'command_result',
    ]);
  });

  it('disposes the workspace runtime on an explicit owner detach', async () => {
    const fixture = new HostFixture();
    fixture.connect('owner', owner);
    await fixture.receive('owner', owner, 'attach', {
      type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
      roots,
      trusted: true,
    });
    await fixture.receive('owner', owner, 'detach', { type: GlyphWorkbenchCommandType.DETACH });
    expect(fixture.runtime.connectionLost).toHaveBeenCalledWith('owner');
    expect(fixture.runtime.dispose).toHaveBeenCalledTimes(1);
  });

  it('names an unknown owner when a read-only window of an unowned workspace tries to change it', async () => {
    const fixture = new HostFixture();
    const connection = {
      identity: peer,
      attached: true,
      ready: true,
      pendingAttachments: 0,
      trusted: true,
      readOnly: true,
    };

    const events = await (
      fixture.host as unknown as {
        dispatch(connection: unknown, requestId: string, command: GlyphRuntimeCommand): Promise<GlyphHostEvent[]>;
      }
    ).dispatch(connection, 'mutate', { type: GlyphWorkbenchCommandType.CANCEL_RUN, chatId: 'chat', runId: 'run' });

    expect(events).toEqual([
      {
        type: GlyphHostEventType.ERROR,
        requestId: 'mutate',
        error: {
          code: 'WORKSPACE_BUSY',
          message: "Window unknown owns this workspace's Glyph session.",
          retryable: true,
        },
      },
    ]);
    expect(fixture.runtime.handle).not.toHaveBeenCalled();
  });

  it('reports an unavailable runtime to an attached window whose workspace has none', async () => {
    const fixture = new HostFixture();
    const connection = {
      identity: owner,
      attached: true,
      ready: true,
      pendingAttachments: 0,
      trusted: true,
      readOnly: false,
    };

    const events = await (
      fixture.host as unknown as {
        dispatch(connection: unknown, requestId: string, command: GlyphRuntimeCommand): Promise<GlyphHostEvent[]>;
      }
    ).dispatch(connection, 'list', { type: GlyphWorkbenchCommandType.LIST_CHATS });

    expect(events).toEqual([
      {
        type: GlyphHostEventType.ERROR,
        requestId: 'list',
        error: {
          code: 'HOST_UNAVAILABLE',
          message: 'The Glyph workspace runtime is unavailable.',
          retryable: true,
        },
      },
    ]);
    expect(fixture.runtime.handle).not.toHaveBeenCalled();
  });

  describe(GlyphDesktopHost.prototype.connect, () => {
    it('refuses connections once the host has stopped', async () => {
      const fixture = new HostFixture();
      await fixture.host.dispose();
      expect(() => {
        fixture.connect('owner', owner);
      }).toThrow('The Glyph desktop host has stopped.');
    });

    it('refuses a connection id that is already registered', () => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      expect(() => {
        fixture.connect('owner', peer);
      }).toThrow('Connection owner is already registered.');
    });

    it('refuses a second live connection for the same window', () => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      expect(() => {
        fixture.connect('owner-again', owner);
      }).toThrow('Window owner already has an active Glyph connection.');
    });
  });

  describe(GlyphDesktopHost.prototype.receive, () => {
    it('rejects requests from an unknown connection', async () => {
      const fixture = new HostFixture();
      await expect(
        fixture.host.receive('missing', request(owner, 'list', { type: GlyphWorkbenchCommandType.LIST_CHATS })),
      ).rejects.toThrow('Unknown desktop connection: missing');
    });

    it.each([
      ['profileId', 'The request profile does not match its connection.'],
      ['workspaceId', 'The request workspace does not match its connection.'],
    ])('rejects a request with a spoofed %s', async (field, message) => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      await fixture.host.receive('owner', {
        ...request(owner, 'spoof', { type: GlyphWorkbenchCommandType.LIST_CHATS }),
        [field]: 'other',
      });
      expect(fixture.events('owner').map(envelope => envelope.event)).toEqual([
        {
          type: GlyphHostEventType.ERROR,
          requestId: 'spoof',
          error: { code: 'UNAUTHORIZED', message, retryable: false },
        },
      ]);
    });

    it('reports a snapshot request made before any workspace is attached', async () => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      await fixture.receive('owner', owner, 'snapshot', {
        type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT,
        afterSequence: 0,
      });
      expect(fixture.events('owner').map(envelope => envelope.event)).toEqual([
        {
          type: GlyphHostEventType.ERROR,
          requestId: 'snapshot',
          error: { code: 'INVALID_REQUEST', message: 'The Glyph workspace runtime is unavailable.', retryable: true },
        },
      ]);
    });

    it('reports non-error runtime failures as text', async () => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      await fixture.receive('owner', owner, 'attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
      });
      fixture.runtime.handle.mockRejectedValueOnce('runtime busy');
      await fixture.receive('owner', owner, 'list', { type: GlyphWorkbenchCommandType.LIST_CHATS });
      expect(fixture.events('owner').at(-1)?.event).toEqual({
        type: GlyphHostEventType.ERROR,
        requestId: 'list',
        error: { code: 'INVALID_REQUEST', message: 'runtime busy', retryable: true },
      });
      await fixture.host.dispose();
    });

    it('lets a command broadcast events to every attached window of its workspace', async () => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      fixture.connect('peer', peer);
      const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
      await fixture.receive('owner', owner, 'attach-owner', attach);
      await fixture.receive('peer', peer, 'attach-peer', attach);
      fixture.runtime.handle.mockImplementationOnce(async (_command, context) => {
        context?.emit({ type: GlyphHostEventType.HOST_STATUS, status: GlyphHostStatus.READY, message: 'from command' });
      });
      await fixture.receive('owner', owner, 'list', { type: GlyphWorkbenchCommandType.LIST_CHATS });
      expect(fixture.runtime.handle).toHaveBeenCalledWith(
        { type: GlyphWorkbenchCommandType.LIST_CHATS },
        { windowId: 'owner', signal: expect.any(AbortSignal), emit: expect.any(Function) },
      );
      for (const connectionId of ['owner', 'peer'])
        expect(fixture.events(connectionId).map(envelope => envelope.event)).toContainEqual({
          type: GlyphHostEventType.HOST_STATUS,
          status: GlyphHostStatus.READY,
          message: 'from command',
        });
      await fixture.host.dispose();
    });

    it('gives up on a snapshot whose state keeps changing during capture', async () => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      await fixture.receive('owner', owner, 'attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
      });
      const snapshot = vi.spyOn(fixture.runtime, 'snapshot').mockImplementation(async () => {
        fixture.runtime.emit({ type: GlyphHostEventType.HOST_STATUS, status: GlyphHostStatus.READY });
        return { accounts: [], models: [], chats: [], runs: [], proposals: [] };
      });
      await fixture.receive('owner', owner, 'snapshot', {
        type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT,
        afterSequence: 0,
      });
      expect(snapshot).toHaveBeenCalledTimes(8);
      expect(fixture.events('owner').at(-1)?.event).toEqual({
        type: GlyphHostEventType.ERROR,
        requestId: 'snapshot',
        error: {
          code: 'INVALID_REQUEST',
          message: 'Workspace state changed during snapshot capture. Retry the snapshot request.',
          retryable: true,
        },
      });
      await fixture.host.dispose();
    });

    it('reports a snapshot interrupted by detaching the workspace', async () => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      await fixture.receive('owner', owner, 'attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
      });
      let finish!: (state: GlyphRuntimeSnapshot) => void;
      vi.spyOn(fixture.runtime, 'snapshot').mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finish = resolve;
          }),
      );
      const capturing = fixture.receive('owner', owner, 'snapshot', {
        type: GlyphWorkbenchCommandType.REQUEST_SNAPSHOT,
        afterSequence: 0,
      });
      await fixture.receive('owner', owner, 'detach', { type: GlyphWorkbenchCommandType.DETACH });
      finish({ accounts: [], models: [], chats: [], runs: [], proposals: [] });
      await capturing;
      expect(fixture.events('owner').at(-1)?.event).toEqual({
        type: GlyphHostEventType.ERROR,
        requestId: 'snapshot',
        error: { code: 'INVALID_REQUEST', message: 'The workspace detached during snapshot capture.', retryable: true },
      });
    });

    it('acknowledges a detach from a window that never attached', async () => {
      const fixture = new HostFixture();
      fixture.connect('peer', peer);
      await fixture.receive('peer', peer, 'detach', { type: GlyphWorkbenchCommandType.DETACH });
      expect(fixture.events('peer').map(envelope => envelope.event)).toEqual([
        { type: GlyphHostEventType.COMMAND_RESULT, requestId: 'detach', ok: true },
      ]);
      expect(fixture.runtime.connectionLost).not.toHaveBeenCalled();
    });

    it('keeps the workspace running when a read-only peer detaches', async () => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      fixture.connect('peer', peer);
      const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
      await fixture.receive('owner', owner, 'attach-owner', attach);
      await fixture.receive('peer', peer, 'attach-peer', attach);
      await fixture.receive('peer', peer, 'detach', { type: GlyphWorkbenchCommandType.DETACH });
      expect(fixture.runtime.connectionLost).toHaveBeenCalledExactlyOnceWith('peer');
      expect(fixture.runtime.dispose).not.toHaveBeenCalled();
      await fixture.receive('owner', owner, 'list', { type: GlyphWorkbenchCommandType.LIST_CHATS });
      expect(fixture.runtime.handle).toHaveBeenCalledOnce();
      await fixture.host.dispose();
    });

    it('only notifies windows of the detached workspace', async () => {
      const fixture = new HostFixture();
      const elsewhere = { ...peer, workspaceId: 'elsewhere' };
      fixture.connect('owner', owner);
      fixture.connect('elsewhere', elsewhere);
      await fixture.receive('owner', owner, 'attach-owner', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
      });
      await fixture.receive('elsewhere', elsewhere, 'attach-elsewhere', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots: [{ name: 'other', uri: 'file:///other', canonicalPath: '/other' }],
        trusted: true,
      });
      await fixture.receive('owner', owner, 'detach', { type: GlyphWorkbenchCommandType.DETACH });
      expect(fixture.events('owner').map(envelope => envelope.event)).toContainEqual({
        type: GlyphHostEventType.HOST_STATUS,
        status: GlyphHostStatus.DISCONNECTED,
        message: 'The owning window detached.',
      });
      expect(
        fixture
          .events('elsewhere')
          .some(
            envelope =>
              envelope.event.type === GlyphHostEventType.HOST_STATUS &&
              envelope.event.status === GlyphHostStatus.DISCONNECTED,
          ),
      ).toBe(false);
      await fixture.host.dispose();
    });

    it('refuses a peer whose attachment completes after the owner abandoned initialization', async () => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const fixture = new HostFixture();
      let initialize!: (runtime: GlyphDesktopWorkspaceRuntime) => void;
      fixture.factory.create.mockImplementationOnce(() => {
        return new Promise(resolve => {
          initialize = resolve;
        });
      });
      let finishStop!: () => void;
      fixture.runtime.dispose.mockImplementationOnce(
        () =>
          new Promise<void>(resolve => {
            finishStop = resolve;
          }),
      );
      fixture.connect('owner', owner);
      fixture.connect('peer', peer);
      const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
      const owning = fixture.receive('owner', owner, 'attach-owner', attach);
      const peering = fixture.receive('peer', peer, 'attach-peer', attach);
      await fixture.host.disconnect('owner');
      await vi.advanceTimersByTimeAsync(30_000);
      initialize(fixture.runtime);
      await Promise.all([owning, peering]);
      expect(fixture.events('peer').map(envelope => envelope.event)).toEqual([
        {
          type: GlyphHostEventType.HOST_STATUS,
          status: GlyphHostStatus.DISCONNECTED,
          message: 'The owning window detached.',
        },
        {
          type: GlyphHostEventType.ERROR,
          requestId: 'attach-peer',
          error: {
            code: 'INVALID_REQUEST',
            message: 'The owning window disconnected during workspace initialization.',
            retryable: true,
          },
        },
      ]);
      await vi.waitFor(() => {
        expect(fixture.runtime.dispose).toHaveBeenCalledOnce();
      });
      finishStop();
      await fixture.host.dispose();
    });

    it('releases an abandoned owner whose runtime initialization then fails', async () => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const fixture = new HostFixture();
      let fail!: (error: Error) => void;
      fixture.factory.create.mockImplementationOnce(() => {
        return new Promise((_resolve, reject) => {
          fail = reject;
        });
      });
      fixture.connect('owner', owner);
      const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
      const owning = fixture.receive('owner', owner, 'attach-owner', attach);
      await fixture.host.disconnect('owner');
      await vi.advanceTimersByTimeAsync(30_000);
      fail(new Error('Initialization failed'));
      await owning;
      await vi.advanceTimersByTimeAsync(0);
      expect(fixture.runtime.dispose).not.toHaveBeenCalled();
      fixture.connect('replacement', peer);
      await fixture.receive('replacement', peer, 'attach-replacement', attach);
      expect(
        fixture.events('replacement').find(envelope => envelope.event.type === GlyphHostEventType.INITIAL_STATE)?.event,
      ).toMatchObject({ state: { ownerWindowId: peer.windowId, readOnly: false } });
      await fixture.host.dispose();
    });

    it('joins the stop already in progress when a detaching owner also expires', async () => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const fixture = new HostFixture();
      let finishStop!: () => void;
      fixture.runtime.dispose.mockImplementationOnce(
        () =>
          new Promise<void>(resolve => {
            finishStop = resolve;
          }),
      );
      fixture.connect('owner', owner);
      await fixture.receive('owner', owner, 'attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
      });
      const detaching = fixture.receive('owner', owner, 'detach', { type: GlyphWorkbenchCommandType.DETACH });
      await vi.waitFor(() => {
        expect(fixture.runtime.dispose).toHaveBeenCalledOnce();
      });
      await fixture.host.disconnect('owner');
      await vi.advanceTimersByTimeAsync(30_000);
      finishStop();
      await detaching;
      expect(fixture.runtime.dispose).toHaveBeenCalledOnce();
      expect(fixture.runtime.connectionLost).toHaveBeenCalledOnce();
      await fixture.host.dispose();
    });

    it('refuses a replacement writer while cleanup of an abandoned window has failed', async () => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const fixture = new HostFixture();
      fixture.runtime.dispose.mockRejectedValueOnce(new Error('Stop failed'));
      fixture.connect('owner', owner);
      const attach = { type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE, roots, trusted: true } as const;
      await fixture.receive('owner', owner, 'attach-owner', attach);
      await fixture.host.disconnect('owner');
      await vi.advanceTimersByTimeAsync(30_000);
      fixture.connect('replacement', peer);
      await fixture.receive('replacement', peer, 'attach-replacement', attach);
      expect(fixture.events('replacement').map(envelope => envelope.event)).toEqual([
        {
          type: GlyphHostEventType.ERROR,
          requestId: 'attach-replacement',
          error: { code: 'INVALID_REQUEST', message: 'Stop failed', retryable: true },
        },
      ]);
      await fixture.host.dispose();
    });
  });

  describe(GlyphDesktopHost.prototype.disconnect, () => {
    it('ignores unknown connections', async () => {
      const fixture = new HostFixture();
      await expect(fixture.host.disconnect('missing')).resolves.toBeUndefined();
    });
  });

  describe(GlyphDesktopHost.prototype.dispose, () => {
    it('cancels reconnect grace periods of disconnected windows', async () => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      await fixture.receive('owner', owner, 'attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
      });
      await fixture.host.disconnect('owner');
      await fixture.host.dispose();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fixture.runtime.connectionLost).toHaveBeenCalledOnce();
      expect(fixture.runtime.dispose).toHaveBeenCalledOnce();
    });

    it('reports every runtime that fails to stop', async () => {
      const fixture = new HostFixture();
      fixture.connect('owner', owner);
      await fixture.receive('owner', owner, 'attach', {
        type: GlyphWorkbenchCommandType.ATTACH_WORKSPACE,
        roots,
        trusted: true,
      });
      const failure = new Error('Stop failed');
      fixture.runtime.dispose.mockRejectedValueOnce(failure);
      await expect(fixture.host.dispose()).rejects.toThrow(
        expect.objectContaining({
          name: 'AggregateError',
          message: 'One or more desktop workspace runtimes failed to stop.',
          errors: [failure],
        }),
      );
    });
  });
});

class HostFixture {
  readonly sent = new Map<string, GlyphHostEventEnvelope[]>();
  readonly runtime = new FakeRuntime();
  readonly factory: GlyphDesktopWorkspaceRuntimeFactory & { create: Mock };
  readonly host: GlyphDesktopHost;

  constructor() {
    const create = vi.fn(async (input: Parameters<GlyphDesktopWorkspaceRuntimeFactory['create']>[0]) => {
      this.runtime.emit = input.emit;
      return this.runtime;
    });
    this.factory = { create };
    this.host = new GlyphDesktopHost(this.factory, 'host-generation');
  }

  connect(connectionId: string, identity: GlyphConnectionIdentity): void {
    const events: GlyphHostEventEnvelope[] = [];
    this.sent.set(connectionId, events);
    this.host.connect(connectionId, identity, event => {
      events.push(event);
    });
  }

  receive(
    connectionId: string,
    identity: GlyphConnectionIdentity,
    requestId: string,
    command: GlyphWorkbenchCommand,
  ): Promise<void> {
    return this.host.receive(connectionId, request(identity, requestId, command));
  }

  events(connectionId: string): readonly GlyphHostEventEnvelope[] {
    return this.sent.get(connectionId) ?? [];
  }
}

class FakeRuntime implements GlyphDesktopWorkspaceRuntime {
  emit: (event: GlyphHostEvent) => void = () => {};
  readonly handle = vi.fn(async (_command: GlyphRuntimeCommand, _context?: GlyphRuntimeContext) => {
    this.emit({ type: GlyphHostEventType.HOST_STATUS, status: GlyphHostStatus.READY });
  });
  readonly connectionLost = vi.fn(async () => {
    this.emit({ type: GlyphHostEventType.HOST_STATUS, status: GlyphHostStatus.RECONNECTING });
  });
  readonly dispose = vi.fn(async () => {});

  snapshot(): Promise<GlyphRuntimeSnapshot> {
    return Promise.resolve({ accounts: [], models: [], chats: [], runs: [], proposals: [] });
  }
}

type GlyphRuntimeContext = Parameters<GlyphDesktopWorkspaceRuntime['handle']>[1];

function request(
  identity: GlyphConnectionIdentity,
  requestId: string,
  command: GlyphWorkbenchCommand,
): GlyphRequestEnvelope {
  return { ...identity, protocolVersion: GLYPH_DESKTOP_PROTOCOL_VERSION, requestId, command };
}

function errorCodes(events: readonly GlyphHostEventEnvelope[]): string[] {
  return events.flatMap(event => (event.event.type === GlyphHostEventType.ERROR ? [event.event.error.code] : []));
}
