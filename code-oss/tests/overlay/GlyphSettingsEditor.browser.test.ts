import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { GlyphFollowUpBehavior } from '#glyph/workbench/GlyphFollowUpBehavior.js';
import type { GlyphSettingsActions, GlyphSettingsState } from '#glyph/workbench/GlyphSettingsView.js';
import { GlyphWorkbenchStatus, type GlyphWorkbenchState } from '#glyph/workbench/GlyphWorkbenchState.js';
import { Dimension } from '#vs/base/browser/dom.js';
import { CancellationToken } from '#vs/base/common/cancellation.js';
import { Emitter, Event } from '#vs/base/common/event.js';
import { CommandsRegistry } from '#vs/platform/commands/common/commands.js';
import { TestConfigurationService } from '#vs/platform/configuration/test/common/testConfigurationService.js';
import { InMemoryStorageService } from '#vs/platform/storage/common/storage.js';
import { EditorInputCapabilities } from '#vs/workbench/common/editor.js';
import { EditorInput } from '#vs/workbench/common/editor/editorInput.js';
import { GlyphSettingsEditor, GlyphSettingsInput } from '#vs/workbench/contrib/glyph/browser/GlyphSettingsEditor.js';

const mounts = vi.hoisted(() => ({ mountGlyphSettings: vi.fn() }));
vi.mock('#code-oss/ui/mountGlyphWorkbench.tsx', () => mounts);

function editorOf(create = true) {
  const storage = new InMemoryStorageService();
  const config = new TestConfigurationService();
  const changed = new Emitter<GlyphWorkbenchState>();
  const glyph = {
    state: {
      accounts: [],
      status: GlyphWorkbenchStatus.DISCONNECTED,
      readOnly: false,
    } as unknown as GlyphWorkbenchState,
    onDidChangeState: changed.event,
    listAccountModels: vi.fn(async () => [{ slug: 'example', name: 'Example' }]),
  };
  const preferences = { openSettings: vi.fn(async () => {}) };
  const commands = { executeCommand: vi.fn(async () => {}) };
  const notifications = { error: vi.fn() };
  const editor = new GlyphSettingsEditor(
    {} as never,
    {} as never,
    { getColorTheme: () => ({}), onDidColorThemeChange: Event.None } as never,
    storage,
    config,
    preferences as never,
    commands as never,
    notifications as never,
    glyph as never,
  );
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = { update: vi.fn(), dispose: vi.fn() };
  mounts.mountGlyphSettings.mockReturnValue(view);
  onTestFinished(() => {
    editor.dispose();
    storage.dispose();
    changed.dispose();
    config.onDidChangeConfigurationEmitter.dispose();
    parent.remove();
    mounts.mountGlyphSettings.mockReset();
  });
  if (create) editor.create(parent);
  return {
    editor,
    parent,
    view,
    glyph,
    preferences,
    commands,
    notifications,
    config,
    publish(update: Partial<GlyphWorkbenchState>) {
      glyph.state = { ...glyph.state, ...update };
      changed.fire(glyph.state);
    },
    mounted() {
      const [element, state, actions] = mounts.mountGlyphSettings.mock.lastCall!;
      return {
        element: element as HTMLDivElement,
        state: state as GlyphSettingsState,
        actions: actions as GlyphSettingsActions,
      };
    },
  };
}

class OtherInput extends EditorInput {
  readonly typeId = 'other';
  readonly resource = undefined;
}

describe(GlyphSettingsInput, () => {
  it('identifies the singleton settings tab', () => {
    const input = new GlyphSettingsInput();
    expect(input.capabilities).toBe(EditorInputCapabilities.Singleton);
    expect(input.typeId).toBe(GlyphSettingsInput.ID);
    expect(input.getName()).toBe('Glyph Settings');
    expect(input.matches(input)).toBe(true);
    expect(input.matches(new GlyphSettingsInput())).toBe(true);
    expect(input.matches(new OtherInput())).toBe(false);
  });
});

describe(GlyphSettingsEditor, () => {
  describe(GlyphSettingsEditor.prototype.setInput, () => {
    it('waits for a valid settings input and a live editor before mounting', async () => {
      const { editor } = editorOf(false);
      editor.layout(new Dimension(350, 550));
      editor.focus();
      await editor.setInput(new GlyphSettingsInput(), undefined, {}, CancellationToken.None);
      editor.create(document.createElement('div'));
      await editor.setInput(new OtherInput(), undefined, {}, CancellationToken.None);
      await editor.setInput(new GlyphSettingsInput(), undefined, {}, CancellationToken.Cancelled);
      expect(mounts.mountGlyphSettings).not.toHaveBeenCalled();
    });

    it('refreshes the account catalog on connection and hides accounts without inference access', async () => {
      const fixture = editorOf();
      await fixture.editor.setInput(new GlyphSettingsInput(), undefined, {}, CancellationToken.None);
      expect(fixture.mounted().state).toMatchObject({
        canLoadModels: false,
        providers: [{ id: 'openai', accounts: [] }],
      });
      expect(fixture.mounted().actions.openConfiguration).toBeUndefined();
      expect(fixture.mounted().actions.openImport).toBeUndefined();
      fixture.publish({ status: GlyphWorkbenchStatus.DISCONNECTED });
      expect(fixture.view.update).not.toHaveBeenCalled();
      const account = { id: 'usable', provider: 'openai', connected: true, inferenceAccess: true };
      fixture.publish({
        accounts: [
          account,
          { ...account, id: 'no-access', inferenceAccess: false },
          { ...account, id: 'offline', connected: false },
          { ...account, id: 'other', provider: 'elsewhere' },
        ] as never,
        providers: [{ id: 'openai', name: 'OpenAI' }],
        status: GlyphWorkbenchStatus.READY,
      });
      expect(fixture.view.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          canLoadModels: true,
          providers: [{ id: 'openai', name: 'OpenAI', accounts: [account] }],
        }),
      );
      await expect(fixture.mounted().actions.loadAccountModels('openai', 'usable')).resolves.toEqual([
        { slug: 'example', name: 'Example' },
      ]);
      expect(fixture.glyph.listAccountModels).toHaveBeenCalledWith('openai', 'usable');
      fixture.publish({ readOnly: true });
      expect(fixture.view.update).toHaveBeenLastCalledWith(expect.objectContaining({ canLoadModels: false }));
      fixture.editor.clearInput();
      fixture.publish({ readOnly: false });
      expect(fixture.view.dispose).toHaveBeenCalledOnce();
      expect(fixture.view.update).toHaveBeenCalledTimes(2);
    });

    it('saves its controls, opens adjacent settings, and restores focus to the active section', async () => {
      const fixture = editorOf();
      const route = CommandsRegistry.registerCommand('glyph.openConfiguration', () => {});
      const importRoute = CommandsRegistry.registerCommand('glyph.importConfiguration', () => {});
      onTestFinished(() => {
        route.dispose();
        importRoute.dispose();
      });
      await fixture.editor.setInput(new GlyphSettingsInput(), undefined, {}, CancellationToken.None);
      const { actions, element } = fixture.mounted();
      const update = vi.spyOn(fixture.config, 'updateValue');
      actions.setSubagentModel('openai', { kind: 'disabled' });
      expect(fixture.view.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ providers: [expect.objectContaining({ subagentModel: { kind: 'disabled' } })] }),
      );
      actions.setMaxLiveSubagents(20);
      expect(fixture.view.update).toHaveBeenLastCalledWith(expect.objectContaining({ maxLiveSubagents: 20 }));
      actions.setFollowUpBehavior(GlyphFollowUpBehavior.SEND_IMMEDIATELY);
      actions.setPreferIntegratedBrowser(true);
      actions.setModeSwitchAutoApprove(true);
      actions.setModeSwitchTimeoutSeconds(32);
      expect(update.mock.calls.map(([key, value]) => [key, value])).toEqual([
        ['glyph.chat.followUpBehavior', GlyphFollowUpBehavior.SEND_IMMEDIATELY],
        ['glyph.preferOpeningWebLinksInGlyph', true],
        ['glyph.modeSwitch.autoApprove', true],
        ['glyph.modeSwitch.timeoutSeconds', 32],
      ]);
      const error = new Error('Editor settings unavailable');
      fixture.preferences.openSettings.mockRejectedValueOnce(error);
      fixture.commands.executeCommand.mockRejectedValueOnce('Customization unavailable');
      actions.openEditorSettings();
      actions.openConfiguration!();
      actions.openImport!();
      expect(fixture.commands.executeCommand).toHaveBeenCalledWith('glyph.importConfiguration');
      await vi.waitFor(() => {
        expect(fixture.notifications.error.mock.calls).toEqual([[error], ['Customization unavailable']]);
      });

      fixture.editor.layout(new Dimension(350, 550));
      expect(element.style.height).toBe('550px');
      fixture.editor.focus();
      expect(document.activeElement).toBe(element);
      const navigation = document.createElement('nav');
      const selected = document.createElement('button');
      selected.setAttribute('aria-current', 'page');
      navigation.append(selected);
      element.append(navigation);
      fixture.editor.focus();
      expect(document.activeElement).toBe(selected);
    });
  });
});
