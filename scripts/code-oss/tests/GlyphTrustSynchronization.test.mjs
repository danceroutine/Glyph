import { build } from 'esbuild';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { importBundle } from '#scripts/code-oss/tests/support/bundle.mjs';
import { GlyphHostEventType } from '#src/desktop/protocol/events/GlyphHostEvent.ts';

// Keep service, client, coordinator, and Code OSS events real. Only Electron's
// port acquisition, editor services, and the provider runtime are fixture ports.
/**
 * @typedef {{ type: string, trusted?: boolean }} PortCommand
 * @typedef {Parameters<import('#src/desktop/host/GlyphDesktopWorkspaceRuntimeFactory.js').GlyphDesktopWorkspaceRuntimeFactory['create']>[0]} RuntimeConfiguration
 * @typedef {'selectModel' | 'answerQuestion' | 'writeShellInput' | 'stopShell' | 'decideApproval' | 'acceptProposalItem' | 'rejectProposalItem' | 'cancel'} ServiceAction
 * @typedef {'name' | 'state' | 'folders' | 'trust' | 'profile'} ListenerKind
 * @typedef {InstanceType<Awaited<ReturnType<typeof modules>>['NativeGlyphWorkbenchService']>} WorkbenchService
 * @typedef {{
 *   phase: string,
 *   event: ListenerKind | 'pending notification',
 *   change?: string,
 *   action?: ServiceAction,
 *   invoke?: (service: WorkbenchService) => unknown,
 *   type?: string,
 *   boundary?: string,
 *   description?: string,
 * }} TrustScenario
 */
/**
 * @returns {Promise<{
 *   NativeGlyphWorkbenchService: typeof import('#vs/workbench/contrib/glyph/browser/NativeGlyphWorkbenchService.js').NativeGlyphWorkbenchService,
 *   GlyphDesktopHost: typeof import('#src/desktop/host/GlyphDesktopHost.js').GlyphDesktopHost,
 * }>}
 */
async function modules() {
  const result = await build({
    stdin: {
      contents: `
      export { NativeGlyphWorkbenchService } from '#vs/workbench/contrib/glyph/browser/NativeGlyphWorkbenchService.js';
      export { GlyphDesktopHost } from '#src/desktop/host/GlyphDesktopHost.js';
    `,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
    plugins: [
      {
        name: 'trust-fixture',
        setup(builder) {
          builder.onResolve({ filter: /GlyphShellTerminals\.js$/ }, args => ({
            path: args.path,
            namespace: 'terminals',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'terminals' }, () => ({
            contents: 'export class GlyphShellTerminals {}',
          }));
          builder.onResolve({ filter: /GlyphPlanEditor\.js$/ }, args => ({ path: args.path, namespace: 'plan' }));
          builder.onLoad({ filter: /.*/, namespace: 'plan' }, () => ({ contents: 'export class GlyphPlanInput {}' }));
          builder.onResolve({ filter: /GlyphContextController\.js$/ }, args => ({
            path: args.path,
            namespace: 'context',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'context' }, () => ({
            contents: 'export class GlyphContextController {}',
          }));
          builder.onResolve({ filter: /GlyphProposalEditor\.js$/ }, args => ({
            path: args.path,
            namespace: 'proposal',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'proposal' }, () => ({
            contents: 'export class GlyphProposalEditor {}',
          }));
          builder.onResolve({ filter: /GlyphEditorAdapter\.js$/ }, args => ({ path: args.path, namespace: 'editor' }));
          builder.onLoad({ filter: /.*/, namespace: 'editor' }, () => ({
            contents: 'export class GlyphEditorAdapter {}',
          }));
          builder.onResolve({ filter: /GlyphAccountManagement\.js$/ }, args => ({
            path: args.path,
            namespace: 'accounts',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'accounts' }, () => ({
            contents: 'export class GlyphAccountManagement {}',
          }));
          builder.onResolve(
            {
              filter:
                /^(#vs\/base\/parts\/ipc\/electron-browser\/ipc.mp.js|#vs\/base\/parts\/sandbox\/electron-browser\/globals.js)$/,
            },
            args => ({ path: args.path, namespace: 'transport' }),
          );
          builder.onLoad({ filter: /.*/, namespace: 'transport' }, args => ({
            contents: args.path.endsWith('ipc.mp.js')
              ? 'export const acquirePort = async () => globalThis.glyphTrustPort;'
              : 'export const ipcRenderer = { on() {}, removeListener() {}, send() {} };',
          }));
          builder.onResolve({ filter: /^#vs\// }, args => {
            if (args.path.endsWith('/SubagentLimit.js')) return { path: resolve('src/chat/SubagentLimit.ts') };
            if (args.path.endsWith('/SubagentModelPreference.js'))
              return { path: resolve('src/chat/SubagentModelPreference.ts') };
            if (args.path.endsWith('/resolveInstructionId.js'))
              return { path: resolve('src/instructions/resolveInstructionId.ts') };
            if (args.path.startsWith('#vs/base/') || args.path.endsWith('/browserViewUri.js'))
              return { path: resolve('.code-oss/src/src/vs', args.path.slice(4).replace(/\.js$/, '.ts')) };
            if (/\/(NativeGlyphWorkbenchService|GlyphDesktopClient)\.js$/.test(args.path))
              return { path: resolve('code-oss/overlay/src/vs', args.path.slice(4).replace(/\.js$/, '.ts')) };
            return { path: args.path, namespace: 'services' };
          });
          builder.onLoad({ filter: /.*/, namespace: 'services' }, () => ({
            contents:
              'const service = () => {}; export { service as IClipboardService, service as IConfigurationService, service as IEditorService, service as IOpenerService, service as IStorageService, service as IInstantiationService, service as IWorkspaceContextService, service as IWorkspaceTrustManagementService, service as IUserDataProfileService, service as IViewsService, service as GlyphWorkbenchService }; export const StorageScope = { WORKSPACE: 1, PROFILE: 0 }; export const StorageTarget = { MACHINE: 1, USER: 0 }; export const ConfigurationTarget = { USER_LOCAL: 3 }; export const GLYPH_VIEW_ID = "workbench.view.glyph";',
          }));
          builder.onResolve({ filter: /^#(glyph|src)\// }, args => ({
            path: resolve(
              args.path.startsWith('#glyph/') ? 'src/desktop' : 'src',
              args.path.replace(/^#(glyph|src)\//, '').replace(/\.js$/, '.ts'),
            ),
          }));
        },
      },
    ],
  });
  return importBundle(result.outputFiles[0].text, ['NativeGlyphWorkbenchService', 'GlyphDesktopHost']);
}

it('loads saved history through the latest untrusted attachment when revocation invalidates initial recovery', async () => {
  const { NativeGlyphWorkbenchService, GlyphDesktopHost } = await modules();
  const identity = { profileId: 'profile', workspaceId: 'workspace', windowId: 'window' };
  /** @type {RuntimeConfiguration[]} */
  const configurations = [];
  let denyRecovery;
  const handle = vi.fn(async () => {});
  const host = new GlyphDesktopHost({
    create: async configuration => {
      configurations.push(configuration);
      if (configurations.length === 1)
        await new Promise((_resolve, reject) => {
          denyRecovery = () => {
            reject(new Error('Workspace trust is required to recover this review.'));
          };
        });
      return {
        snapshot: async () => ({ accounts: [], models: [], chats: [{ id: 'saved-chat' }], runs: [], proposals: [] }),
        handle,
        connectionLost: async () => {},
        dispose: async () => {},
      };
    },
  });
  const tasks = [];
  class Port extends EventTarget {
    start() {
      this.emit({ type: 'glyph_connection_ready', identity, hostGeneration: host.generation });
    }
    close() {}
    /** @param {{ command: PortCommand }} request */
    postMessage(request) {
      tasks.push(host.receive('connection', request));
    }
    /** @param {unknown} data */
    emit(data) {
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
  }
  const port = new Port();
  globalThis.glyphTrustPort = port;
  host.connect('connection', identity, envelope => {
    port.emit(envelope);
  });
  let trusted = true;
  let onTrust;
  const service = new NativeGlyphWorkbenchService(
    {
      get: () => undefined,
      getObject: (_key, _scope, fallback) => fallback,
      store: () => {},
      onDidChangeValue: () => () => ({ dispose() {} }),
    },
    {
      getWorkspace: () => ({
        folders: [{ name: 'project', uri: { scheme: 'file', fsPath: '/project', toString: () => 'file:///project' } }],
      }),
      onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
      onDidChangeWorkspaceName: () => ({ dispose() {} }),
      onDidChangeWorkbenchState: () => ({ dispose() {} }),
    },
    {
      isWorkspaceTrusted: () => trusted,
      onDidChangeTrust: listener => {
        onTrust = listener;
        return { dispose() {} };
      },
    },
    {
      createInstance: () => ({
        setSkillSources() {},
        setInstructionRefresh() {},
        notifyInstructionsChanged() {},
        invalidate() {},
        rebindWorkspace() {},
        rebindAttachment: (/** @type {unknown} */ value) => value,
        dispose() {},
        handle() {},
        changed() {},
        onDidChange: () => ({ dispose() {} }),
        update() {},
        refresh: async () => {},
      }),
    },
    { currentProfile: { id: 'profile' }, onDidChangeCurrentProfile: () => ({ dispose() {} }) },
    {},
    {},
    {},
    { openView: vi.fn() },
    { getValue: () => undefined, onDidChangeConfiguration: () => ({ dispose() {} }) },
  );
  const connecting = service.connect().catch((/** @type {unknown} */ error) => error);
  try {
    await vi.waitFor(() => {
      expect(denyRecovery).toBeTypeOf('function');
    });
    trusted = false;
    onTrust();
    denyRecovery();
    expect(await connecting).toBeUndefined();
    expect(configurations.map(configuration => configuration.trusted)).toEqual([true, false]);
    expect(service.state.chats.map(chat => chat.id)).toEqual(['saved-chat']);
    await expect(
      service.client.request({
        type: 'send',
        chatId: 'saved-chat',
        runId: 'forbidden',
        text: 'not authorized',
        attachments: [],
      }),
    ).rejects.toThrow('UNTRUSTED_WORKSPACE');
    expect(handle.mock.calls.filter(([command]) => command.type === 'send')).toEqual([]);
  } finally {
    denyRecovery?.();
    service.dispose();
    await Promise.allSettled(tasks);
    await host.dispose();
    delete globalThis.glyphTrustPort;
  }
});

it.each(['handshake', 'attach acknowledgement'])(
  'revokes host authorization when trust changes during %s',
  async phase => {
    const { NativeGlyphWorkbenchService, GlyphDesktopHost } = await modules();
    const identity = { profileId: 'profile', workspaceId: 'workspace', windowId: 'window' };
    const handle = vi.fn(async () => {});
    const host = new GlyphDesktopHost({
      create: async () => ({
        snapshot: async () => ({ accounts: [], models: [], chats: [{ id: 'chat' }], runs: [], proposals: [] }),
        handle,
        connectionLost: async () => {},
        dispose: async () => {},
      }),
    });
    /** @type {PortCommand[]} */
    const commands = [];
    const tasks = [];
    /** @type {(() => void) | undefined} */
    /** @type {(() => void) | undefined} */
    let releaseAcknowledgement;
    let started = false;
    let ready;
    class Port extends EventTarget {
      start() {
        started = true;
      }
      close() {}
      /** @param {{ command: PortCommand }} request */
      postMessage(request) {
        commands.push(request.command);
        tasks.push(host.receive('connection', request));
      }
      /** @param {unknown} data */
      emit(data) {
        this.dispatchEvent(new MessageEvent('message', { data }));
      }
    }
    const port = new Port();
    globalThis.glyphTrustPort = port;
    host.connect('connection', identity, envelope => {
      if (
        phase === 'attach acknowledgement' &&
        releaseAcknowledgement === undefined &&
        envelope.event.type === GlyphHostEventType.COMMAND_RESULT
      ) {
        releaseAcknowledgement = () => {
          port.emit(envelope);
        };
      } else port.emit(envelope);
    });
    ready = () => {
      port.emit({ type: 'glyph_connection_ready', identity, hostGeneration: host.generation });
    };
    let trusted = true;
    let onTrust;
    const service = new NativeGlyphWorkbenchService(
      {
        get: () => undefined,
        getObject: (_key, _scope, fallback) => fallback,
        store: () => {},
        onDidChangeValue: () => () => ({ dispose() {} }),
      },
      {
        getWorkspace: () => ({
          folders: [
            { name: 'project', uri: { scheme: 'file', fsPath: '/project', toString: () => 'file:///project' } },
          ],
        }),
        onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
        onDidChangeWorkspaceName: () => ({ dispose() {} }),
        onDidChangeWorkbenchState: () => ({ dispose() {} }),
      },
      {
        isWorkspaceTrusted: () => trusted,
        onDidChangeTrust: listener => {
          onTrust = listener;
          return { dispose() {} };
        },
      },
      {
        createInstance: () => ({
          setSkillSources() {},
          setInstructionRefresh() {},
          notifyInstructionsChanged() {},
          invalidate() {},
          rebindWorkspace() {},
          rebindAttachment: (/** @type {unknown} */ value) => value,
          dispose() {},
          handle() {},
          changed() {},
          onDidChange: () => ({ dispose() {} }),
          update() {},
          refresh: async () => {},
        }),
      },
      { currentProfile: { id: 'profile' }, onDidChangeCurrentProfile: () => ({ dispose() {} }) },
      {},
      {},
      {},
      { openView: vi.fn() },
      { getValue: () => undefined, onDidChangeConfiguration: () => ({ dispose() {} }) },
    );
    try {
      await vi.waitFor(() => {
        expect(started).toBe(true);
      });
      if (phase === 'attach acknowledgement') {
        ready();
        await vi.waitFor(() => {
          expect(releaseAcknowledgement).toBeTypeOf('function');
        });
      }
      trusted = false;
      onTrust();
      const direct = service.client
        .request({ type: 'send', chatId: 'chat', runId: 'direct', text: 'direct port command', attachments: [] })
        .then(
          () => undefined,
          (/** @type {unknown} */ error) => error,
        );
      const sent = service.send('must not reach the runtime').then(
        () => undefined,
        (/** @type {unknown} */ error) => error,
      );
      if (phase === 'handshake') ready();
      else releaseAcknowledgement();
      await sent;
      expect(await direct).toBeInstanceOf(Error);
      expect(handle.mock.calls.filter(([command]) => command.type === 'send')).toEqual([]);
      expect(commands.findLast(command => command.type === 'attach_workspace')?.trusted).toBe(false);
      // A later action must not quietly reuse the stale trusted attachment either.
      await service.send('still untrusted').catch(() => {});
      expect(handle.mock.calls.filter(([command]) => command.type === 'send')).toEqual([]);
      trusted = true;
      onTrust();
      await service.send('restored trust');
      expect(handle.mock.calls.filter(([command]) => command.type === 'send')).toHaveLength(1);
    } finally {
      service.dispose();
      await Promise.allSettled(tasks);
      await host.dispose();
      delete globalThis.glyphTrustPort;
    }
  },
);

/** @type {[ServiceAction, (service: WorkbenchService) => unknown, string][]} */
const blockedCommands = [
  ['selectModel', service => service.selectModel('other'), 'select_model'],
  ['answerQuestion', service => service.answerQuestion('chat', 'run', 'question', {}), 'answer_question'],
  ['writeShellInput', service => service.writeShellInput('chat', 'session', 'input', true), 'write_shell_input'],
  ['stopShell', service => service.stopShell('chat', 'session'), 'stop_shell_session'],
  ['decideApproval', service => service.decideApproval('chat', 'run', 'approval', 'allow_once'), 'decide_approval'],
  ['acceptProposalItem', service => service.acceptProposalItem('chat', 'proposal', 'item'), 'accept_proposal_item'],
  ['rejectProposalItem', service => service.rejectProposalItem('chat', 'proposal', 'item'), 'reject_proposal_item'],
  [
    'cancel',
    service => {
      service.cancel();
    },
    'cancel_run',
  ],
];
/** @type {TrustScenario[]} */
const scenarios = [
  { phase: 'port acquisition', event: 'name' },
  { phase: 'handshake', event: 'name' },
  { phase: 'attachment acknowledgement', event: 'name' },
  { phase: 'ready', event: 'name' },
  { phase: 'ready', event: 'state' },
  { phase: 'ready', event: 'name', change: 'configuration' },
  { phase: 'ready', event: 'name', change: 'display only' },
  { phase: 'streaming', event: 'name' },
  { phase: 'waiting_for_question', event: 'name' },
  { phase: 'waiting_for_approval', event: 'name' },
  ...blockedCommands.map(([action, invoke, type]) => ({
    phase: 'streaming',
    event: 'pending notification',
    action,
    invoke,
    type,
    description: `blocks ${type} under the old identity before the workspace change notification arrives`,
  })),
  {
    phase: 'attachment acknowledgement',
    event: 'pending notification',
    action: 'selectModel',
    invoke: service => service.selectModel('other'),
    type: 'select_model',
    description: 'rechecks workspace identity before dispatching a command that waited for attachment acknowledgement',
  },
];

it.each(
  scenarios
    .flatMap(scenario => [scenario, { ...scenario, boundary: 'profile' }])
    .map(scenario => {
      if (scenario.boundary === 'profile') {
        if (scenario.change === 'display only')
          return {
            ...scenario,
            description: 'keeps Glyph connected when profile metadata changes but its identity is unchanged',
          };
        if (scenario.action)
          return {
            ...scenario,
            description: `blocks ${scenario.type} under the previous profile while ${scenario.phase} before the profile notification arrives`,
          };
        return {
          ...scenario,
          description: `disconnects Glyph with a reload instruction when profiles switch during ${scenario.phase} with unchanged workspace ${scenario.change ?? scenario.event}`,
        };
      }
      return {
        ...scenario,
        description:
          scenario.description ??
          (scenario.change === 'display only'
            ? 'keeps Glyph connected when a display-name notification leaves its workspace binding unchanged'
            : `rebinds Glyph without reloading when the workspace ${scenario.change ?? 'identity'} changes during ${scenario.phase} through its ${scenario.event} event`),
      };
    }),
)('$description', async ({ phase, event, change, action, invoke: call, type, boundary }) => {
  const { NativeGlyphWorkbenchService, GlyphDesktopHost } = await modules();
  const identity = { profileId: 'profile', workspaceId: 'workspace', windowId: 'window' };
  const active = ['streaming', 'waiting_for_question', 'waiting_for_approval'].includes(phase);
  const handle = vi.fn(async () => {});
  const dispose = vi.fn(async () => {});
  const host = new GlyphDesktopHost({
    create: async () => ({
      snapshot: async () => ({
        accounts: [],
        models: [],
        chats: [{ id: 'chat' }],
        proposals: [],
        runs: active
          ? [{ chatId: 'chat', runId: 'run', status: phase, text: 'Partial answer', reasoning: '', tools: [] }]
          : [],
      }),
      handle,
      dispose,
      connectionLost: async () => {},
    }),
  });
  /** @type {PortCommand[]} */
  const commands = [];
  const tasks = [];
  let started = false;
  /** @type {(() => void) | undefined} */
  let releaseAcknowledgement;
  class Port extends EventTarget {
    start() {
      started = true;
    }
    close() {}
    /** @param {{ command: PortCommand }} request */
    postMessage(request) {
      commands.push(request.command);
      tasks.push(host.receive('connection', request));
    }
    /** @param {unknown} data */
    emit(data) {
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
  }
  const port = new Port();
  let releasePort;
  globalThis.glyphTrustPort =
    phase === 'port acquisition'
      ? new Promise(settle => {
          releasePort = () => {
            settle(port);
          };
        })
      : port;
  host.connect('connection', identity, envelope => {
    if (
      phase === 'attachment acknowledgement' &&
      releaseAcknowledgement === undefined &&
      envelope.event.type === GlyphHostEventType.COMMAND_RESULT
    ) {
      releaseAcknowledgement = () => {
        port.emit(envelope);
      };
    } else port.emit(envelope);
  });
  const ready = () => {
    port.emit({ type: 'glyph_connection_ready', identity, hostGeneration: host.generation });
  };
  let workspaceId = identity.workspaceId;
  let profileId = identity.profileId;
  let configuration = 'file:///original.code-workspace';
  /** @type {Record<ListenerKind, Set<() => unknown>>} */
  const listeners = { name: new Set(), state: new Set(), folders: new Set(), trust: new Set(), profile: new Set() };
  /** @param {ListenerKind} kind */
  const subscribe = kind => (/** @type {() => unknown} */ listener) => {
    listeners[kind].add(listener);
    return {
      dispose: () => {
        listeners[kind].delete(listener);
      },
    };
  };
  const invalidate = vi.fn();
  const service = new NativeGlyphWorkbenchService(
    {
      get: () => undefined,
      getObject: (_key, _scope, fallback) => fallback,
      store: () => {},
      onDidChangeValue: () => () => ({ dispose() {} }),
    },
    {
      getWorkspace: () => ({
        id: workspaceId,
        configuration: { toString: () => configuration },
        folders: [{ name: 'project', uri: { scheme: 'file', fsPath: '/project', toString: () => 'file:///project' } }],
      }),
      onDidChangeWorkspaceFolders: subscribe('folders'),
      onDidChangeWorkspaceName: subscribe('name'),
      onDidChangeWorkbenchState: subscribe('state'),
    },
    { isWorkspaceTrusted: () => true, onDidChangeTrust: subscribe('trust') },
    {
      createInstance: () => ({
        setSkillSources() {},
        setInstructionRefresh() {},
        notifyInstructionsChanged() {},
        invalidate,
        rebindWorkspace() {},
        rebindAttachment: (/** @type {unknown} */ value) => value,
        dispose() {},
        handle() {},
        changed() {},
        onDidChange: () => ({ dispose() {} }),
        update() {},
        refresh: async () => {},
      }),
    },
    {
      get currentProfile() {
        return { id: profileId };
      },
      onDidChangeCurrentProfile: subscribe('profile'),
    },
    {},
    {},
    {},
    { openView: vi.fn() },
    { getValue: () => undefined, onDidChangeConfiguration: () => ({ dispose() {} }) },
  );
  const connecting = service.connect().catch((/** @type {unknown} */ error) => error);
  try {
    if (phase !== 'port acquisition')
      await vi.waitFor(() => {
        expect(started).toBe(true);
      });
    if (phase !== 'port acquisition' && phase !== 'handshake') {
      ready();
      if (phase === 'attachment acknowledgement')
        await vi.waitFor(() => {
          expect(releaseAcknowledgement).toBeTypeOf('function');
        });
      else await connecting;
    }
    service.composer.setDraft('Keep my unsent prompt.');
    const invoke = () => Promise.resolve(call?.(service)).catch((/** @type {unknown} */ error) => error);
    const waitingCommand = action && phase === 'attachment acknowledgement' ? invoke() : undefined;
    if (boundary === 'profile') {
      if (change !== 'display only') profileId = 'replacement-profile';
    } else if (change === 'configuration') configuration = 'file:///saved.code-workspace';
    else if (change !== 'display only') workspaceId = 'saved-workspace';
    const eventKind = boundary === 'profile' && event !== 'pending notification' ? 'profile' : event;
    for (const listener of eventKind === 'pending notification' ? [] : listeners[eventKind]) listener();
    releasePort?.();
    if (phase === 'port acquisition')
      await vi.waitFor(() => {
        expect(started || service.sessionChanged).toBe(true);
      });
    if (phase === 'port acquisition' || phase === 'handshake') ready();
    releaseAcknowledgement?.();
    if (action) {
      const result = await (waitingCommand ?? invoke());
      await Promise.allSettled(tasks);
      expect.soft(handle.mock.calls.filter(([command]) => command.type === type)).toEqual([]);
      if (boundary === 'profile') expect.soft(service.state.status).toBe('disconnected');
      if (action !== 'cancel') expect(result).toBeInstanceOf(Error);
    }
    await connecting;
    if (change === 'display only') {
      expect(service.state.status).toBe('ready');
      expect(invalidate).not.toHaveBeenCalled();
      await service.connect();
      await service.selectModel('other');
      expect(handle.mock.calls.filter(([command]) => command.type === 'select_model')).toHaveLength(1);
      expect(dispose).not.toHaveBeenCalled();
      return;
    }
    if (boundary !== 'profile') {
      await vi.waitFor(() => {
        expect(service.state.workspaceMessage).toMatch(/Workspace updated/);
      });
      expect(service.state.workspaceMessage).toMatch(/Workspace updated/);
      expect(invalidate).toHaveBeenCalled();
      expect(service.composer.snapshot.draft).toBe('Keep my unsent prompt.');
      await service.selectModel('new-workspace-model');
      expect(handle.mock.calls.filter(([command]) => command.type === 'select_model')).toHaveLength(1);
      expect(commands.filter(command => command.type === 'attach_workspace').length).toBeGreaterThanOrEqual(1);
      return;
    }
    expect.soft(service.state.status).toBe('disconnected');
    const reloadMessage = boundary === 'profile' ? /profile.*changed.*reload/i : /workspace.*changed.*reload/i;
    expect.soft(service.state.transcript.some(entry => reloadMessage.test(entry.text))).toBe(true);
    expect.soft(invalidate).toHaveBeenCalled();
    expect(service.composer.snapshot.draft).toBe('Keep my unsent prompt.');
    await service.composer.submit(text => service.send(text));
    expect(service.composer.snapshot.draft).toBe('Keep my unsent prompt.');
    await expect(service.connect()).rejects.toThrow(reloadMessage);
    await expect(service.selectModel('other')).rejects.toThrow();
    for (const listener of listeners.trust) listener();
    await Promise.allSettled(tasks);
    expect(handle.mock.calls.filter(([command]) => command.type === 'select_model')).toEqual([]);
    expect(commands.filter(command => command.type === 'attach_workspace')).toHaveLength(
      ['port acquisition', 'handshake'].includes(phase) ? 0 : 1,
    );
    if (!['port acquisition', 'handshake'].includes(phase)) expect(dispose).toHaveBeenCalledOnce();
    if (boundary === 'profile') {
      // Returning to the old profile must not revive its retired port or tokens.
      profileId = identity.profileId;
      for (const listener of listeners.profile) listener();
      await expect(service.connect()).rejects.toThrow(reloadMessage);
      expect(service.state.status).toBe('disconnected');
    }
  } finally {
    releasePort?.();
    releaseAcknowledgement?.();
    service.dispose();
    await Promise.allSettled(tasks);
    await host.dispose();
    delete globalThis.glyphTrustPort;
  }
});

it('drains the old runtime before rebinding, coalesces folder changes, and preserves paused drafts through an empty workspace', async () => {
  const { NativeGlyphWorkbenchService, GlyphDesktopHost } = await modules();
  const identity = { profileId: 'profile', workspaceId: 'workspace', windowId: 'window' };
  /** @type {RuntimeConfiguration[]} */
  const configurations = [];
  let release;
  let finishReplacement;
  let cleanup = false;
  let failNext = false;
  const handle = vi.fn(async () => {});
  const host = new GlyphDesktopHost({
    create: async configuration => {
      configurations.push(configuration);
      if (failNext) {
        failNext = false;
        throw new Error('Temporary initialization failure');
      }
      const first = configurations.length === 1;
      if (configuration.roots.some(root => root.name === 'latest'))
        await new Promise(settle => {
          finishReplacement = settle;
        });
      return {
        snapshot: async () => ({ accounts: [], models: [], chats: [], runs: [], proposals: [] }),
        handle,
        connectionLost: async () => {},
        dispose: async () => {
          if (first && !cleanup)
            await new Promise(settle => {
              release = settle;
            });
        },
      };
    },
  });
  const tasks = [];
  class Port extends EventTarget {
    start() {
      this.emit({ type: 'glyph_connection_ready', identity, hostGeneration: host.generation });
    }
    close() {}
    /** @param {{ command: PortCommand }} request */
    postMessage(request) {
      tasks.push(host.receive('connection', request));
    }
    /** @param {unknown} data */
    emit(data) {
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
  }
  const port = new Port();
  globalThis.glyphTrustPort = port;
  host.connect('connection', identity, envelope => {
    port.emit(envelope);
  });
  let names = ['original'];
  let changed;
  /** @type {Map<string, string>} */
  const profile = new Map();
  let savedPreference;
  const preferenceKey = 'glyph.agents.subagentModel.openai';
  const rebind = vi.fn();
  const service = new NativeGlyphWorkbenchService(
    {
      get: key => profile.get(key),
      getObject: (_key, _scope, fallback) => fallback,
      store() {},
      onDidChangeValue: () => listener => {
        savedPreference = listener;
        return { dispose() {} };
      },
    },
    {
      getWorkspace: () => ({
        id: 'workspace',
        folders: names.map(name => ({
          name,
          uri: { scheme: 'file', fsPath: `/${name}`, toString: () => `file:///${name}` },
        })),
      }),
      onDidChangeWorkspaceFolders: listener => {
        changed = listener;
        return { dispose() {} };
      },
      onDidChangeWorkspaceName: () => ({ dispose() {} }),
      onDidChangeWorkbenchState: () => ({ dispose() {} }),
    },
    { isWorkspaceTrusted: () => true, onDidChangeTrust: () => ({ dispose() {} }) },
    {
      createInstance: () => ({
        setSkillSources() {},
        setInstructionRefresh() {},
        notifyInstructionsChanged() {},
        invalidate() {},
        rebindWorkspace: rebind,
        rebindAttachment: (/** @type {unknown} */ value) => value,
        dispose() {},
        handle() {},
        changed() {},
        onDidChange: () => ({ dispose() {} }),
        update() {},
        refresh: async () => {},
      }),
    },
    { currentProfile: { id: 'profile' }, onDidChangeCurrentProfile: () => ({ dispose() {} }) },
    {},
    {},
    {},
    { openView: vi.fn() },
    { getValue: () => undefined, onDidChangeConfiguration: () => ({ dispose() {} }) },
  );
  try {
    await service.connect();
    service.composer.setDraft('Queued message');
    service.composer.enqueueDraft();
    service.composer.setDraft('Editable draft');
    names = ['intermediate'];
    changed();
    await vi.waitFor(() => {
      expect(release).toBeTypeOf('function');
    });
    expect(service.state.readOnly).toBe(true);
    expect(rebind).not.toHaveBeenCalled();
    expect(configurations).toHaveLength(1);
    service.composer.setDraft('Edited while refreshing');
    await expect(service.selectModel('forbidden')).rejects.toThrow(/Updating workspace/);
    names = ['latest'];
    changed();
    release();
    await vi.waitFor(() => {
      expect(finishReplacement).toBeTypeOf('function');
    });
    expect(configurations[1]?.readSubagentModel?.('openai')).toBeUndefined();
    profile.set(preferenceKey, JSON.stringify({ kind: 'disabled' }));
    savedPreference({ key: preferenceKey });
    finishReplacement();
    await vi.waitFor(() => {
      expect(service.state.workspaceMessage).toContain('Workspace updated: latest.');
      expect(configurations[1]?.readSubagentModel?.('openai')).toEqual({ kind: 'disabled' });
    });
    expect(configurations.map(value => value.roots.map(root => root.name))).toEqual([['original'], ['latest']]);
    expect(service.composer.snapshot.draft).toBe('Edited while refreshing');
    expect(service.composer.snapshot.queued).toHaveLength(1);
    expect(service.composer.snapshot.queuePaused).toBe(true);
    expect(handle.mock.calls).toEqual([]);
    let finishConnection;
    vi.spyOn(service.client, 'connect').mockImplementationOnce(() => {
      return new Promise(settle => {
        finishConnection = settle;
      });
    });
    const staleAction = service.stopShell('chat', 'old-shell').catch((/** @type {unknown} */ error) => error);
    names = ['interleaved'];
    changed();
    await vi.waitFor(() => {
      expect(service.state.workspaceMessage).toContain('Workspace updated: interleaved.');
    });
    finishConnection();
    expect(await staleAction).toBeInstanceOf(Error);
    expect(handle.mock.calls).toEqual([]);
    names = [];
    changed();
    await vi.waitFor(() => {
      expect(service.state.workspaceMessage).toMatch(/Add a local workspace folder/);
    });
    expect(service.state.readOnly).toBe(true);
    expect(service.composer.snapshot.draft).toBe('Edited while refreshing');
    failNext = true;
    names = ['returned'];
    changed();
    await vi.waitFor(() => {
      expect(service.state.workspaceRetryable).toBe(true);
    });
    expect(service.state.workspaceMessage).toContain('Temporary initialization failure');
    await service.connect();
    expect(service.state.readOnly).toBe(false);
    expect(service.state.workspaceMessage).toContain('Workspace updated: returned.');
    expect(service.composer.snapshot.queuePaused).toBe(true);
    expect(handle.mock.calls).toEqual([]);
  } finally {
    cleanup = true;
    release?.();
    finishReplacement?.();
    service.dispose();
    await Promise.allSettled(tasks);
    await host.dispose();
    delete globalThis.glyphTrustPort;
  }
});
