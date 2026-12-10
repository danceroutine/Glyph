import { describe, expect, it, vi } from 'vitest';
import { Deferred } from '#src/shared/Deferred.js';
import type { GlyphFolderListing } from '#src/desktop/protocol/connection/GlyphContextAttachment.js';
import { GlyphWorkbenchCommandType as Command } from '#src/desktop/protocol/GlyphWorkbenchCommand.js';
import { DesktopCommandAdmission } from '#src/desktop/host/DesktopCommandAdmission.js';

const identity = { profileId: 'profile', workspaceId: 'workspace', windowId: 'owner' };
const listChats = { type: Command.LIST_CHATS } as const;
const lookupFolder = {
  type: Command.RESOLVE_ATTACHMENT_RESOURCE,
  lookupId: 'folder',
  resource: { uri: 'file:///workspace', path: '.', folder: true },
} as const;

function fixture() {
  const admission = new DesktopCommandAdmission({ getOwnerWindowId: () => identity.windowId });
  const controller = new AbortController();
  const attachment = {
    identity,
    ready: true,
    attached: true,
    pendingAttachments: 0,
    readOnly: false,
    trusted: true,
    commands: { signal: controller.signal },
  };
  const adapter = {
    handle: vi.fn(async () => {}),
    attachmentAccess: {
      admit: vi.fn(async () => {}),
      resolve: vi.fn(async (): Promise<GlyphFolderListing> => ({ files: [], truncated: false })),
    },
    snapshot: vi.fn(async () => ({ accounts: [], models: [], chats: [], runs: [], proposals: [] })),
    connectionLost: vi.fn(async () => {}),
    dispose: vi.fn(async () => {}),
  };
  const runtime = admission.bind(adapter);

  function grant(command: Parameters<DesktopCommandAdmission['admit']>[0]) {
    const result = admission.admit(command, attachment, runtime);
    if ('error' in result) throw new Error(result.error.message);
    return result.grant;
  }

  return { admission, adapter, runtime, controller, grant };
}

describe(DesktopCommandAdmission, () => {
  describe(DesktopCommandAdmission.prototype.bind, () => {
    it('rejects copied grants and grants presented for a different command or runtime', async () => {
      const { admission, adapter, grant, runtime } = fixture();
      const otherRuntime = admission.bind(adapter);
      const admitted = grant(listChats);
      const emit = () => {};

      expect(() => runtime.handle(listChats, { ...admitted }, emit)).toThrow('matching desktop command grant');
      expect(() => runtime.handle({ ...listChats }, admitted, emit)).toThrow('matching desktop command grant');
      expect(() => otherRuntime.handle(listChats, admitted, emit)).toThrow('matching desktop command grant');
      expect(adapter.handle).not.toHaveBeenCalled();

      await runtime.handle(listChats, admitted, emit);
      expect(adapter.handle).toHaveBeenCalledOnce();
      expect(() => runtime.handle(listChats, admitted, emit)).toThrow('matching desktop command grant');
    });

    it('rejects a grant revoked before the runtime starts', () => {
      const { adapter, controller, grant, runtime } = fixture();
      const admitted = grant(listChats);

      controller.abort(new Error('Window detached'));

      expect(() => runtime.handle(listChats, admitted, () => {})).toThrow('Window detached');
      expect(adapter.handle).not.toHaveBeenCalled();
    });

    it('rejects a change to the admitted command type on the same object', () => {
      const { adapter, grant, runtime } = fixture();
      const command = { ...listChats };
      const admitted = grant(command);

      Object.assign(command, { type: Command.REFRESH_CONTEXT_CATALOGS });

      expect(() => runtime.handle(command, admitted, () => {})).toThrow('matching desktop command grant');
      expect(adapter.handle).not.toHaveBeenCalled();
    });

    it('discards a folder lookup that finishes after its attachment is revoked', async () => {
      const { adapter, controller, grant, runtime } = fixture();
      const pending = new Deferred<GlyphFolderListing>();
      adapter.attachmentAccess.resolve.mockReturnValueOnce(pending.promise);
      const lookup = runtime.resolveAttachment(lookupFolder, grant(lookupFolder), resource => resource);
      const assertion = expect(lookup).rejects.toThrow('Window detached');
      expect(adapter.attachmentAccess.resolve).toHaveBeenCalledWith(lookupFolder.resource, controller.signal);

      controller.abort(new Error('Window detached'));
      pending.resolve({ files: [], truncated: false });

      await assertion;
    });
  });
});
