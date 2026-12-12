import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GlyphFollowUpBehavior } from '#src/desktop/workbench/GlyphFollowUpBehavior.js';
import { GlyphSettings } from '#code-oss/ui/GlyphSettings/GlyphSettings.presentational.tsx';

import type { GlyphSettingsActions, GlyphSettingsState } from '#src/desktop/workbench/GlyphSettingsView.js';
import { GlyphSubagentModelPicker } from '#code-oss/ui/GlyphSettings/GlyphSubagentModelPicker.presentational.tsx';

afterEach(cleanup);

function settingsState(update: Partial<GlyphSettingsState> = {}): GlyphSettingsState {
  return {
    providers: [],
    canLoadModels: true,
    maxLiveSubagents: 30,
    followUpBehavior: GlyphFollowUpBehavior.QUEUE,
    preferIntegratedBrowser: false,
    modeSwitchPolicy: { autoApprove: false, timeoutSeconds: 15 },
    ...update,
  };
}

function settingsActions(update: Partial<GlyphSettingsActions> = {}) {
  return {
    loadAccountModels: vi.fn(async () => []),
    setSubagentModel: vi.fn(),
    setMaxLiveSubagents: vi.fn(),
    setFollowUpBehavior: vi.fn(),
    setPreferIntegratedBrowser: vi.fn(),
    setModeSwitchAutoApprove: vi.fn(),
    setModeSwitchTimeoutSeconds: vi.fn(),
    openEditorSettings: vi.fn(),
    ...update,
  };
}

describe(GlyphSettings, () => {
  it('opens the import wizard from General settings', () => {
    const openImport = vi.fn();
    render(<GlyphSettings state={settingsState()} actions={settingsActions({ openImport })} />);
    fireEvent.click(screen.getByRole('button', { name: 'General' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Import Wizard' }));
    expect(openImport).toHaveBeenCalledOnce();
  });

  it('offers searchable account models and delegates preference changes to the selected provider settings', async () => {
    const saveModel = vi.fn();
    const loadModels = vi.fn(async () => [
      { slug: 'quick', name: 'Quick model' },
      { slug: 'deep', name: 'Deep model' },
    ]);
    render(
      <GlyphSettings
        state={{
          providers: [
            {
              id: 'fixture',
              name: 'Provider One',
              accounts: [
                { provider: 'fixture', id: 'personal', label: 'Personal', connected: true, inferenceAccess: true },
              ],
            },
            { id: 'fixture-two', name: 'Provider Two', accounts: [], subagentModel: { kind: 'disabled' } },
          ],
          canLoadModels: true,
          maxLiveSubagents: 30,
          followUpBehavior: GlyphFollowUpBehavior.QUEUE,
          preferIntegratedBrowser: false,
          modeSwitchPolicy: { autoApprove: false, timeoutSeconds: 15 },
        }}
        actions={{
          loadAccountModels: loadModels,
          setSubagentModel: saveModel,
          setMaxLiveSubagents: vi.fn(),
          setFollowUpBehavior: vi.fn(),
          setPreferIntegratedBrowser: vi.fn(),
          setModeSwitchAutoApprove: vi.fn(),
          setModeSwitchTimeoutSeconds: vi.fn(),
          openEditorSettings: vi.fn(),
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Provider One' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sub-agent model: Inherit from parent' }));
    expect(await screen.findByRole('option', { name: 'Quick model' })).toBeDefined();
    const search = screen.getByRole('combobox', { name: 'Search models' });
    fireEvent.input(search, { target: { value: 'deep' } });
    expect(screen.queryByRole('option', { name: 'Quick model' })).toBeNull();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(saveModel).toHaveBeenLastCalledWith('fixture', { kind: 'model', slug: 'deep' });
    expect(loadModels).toHaveBeenCalledExactlyOnceWith('fixture', 'personal');

    fireEvent.click(screen.getByRole('button', { name: 'Provider Two' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sub-agent model: Disabled' }));
    expect(screen.getByRole('option', { name: 'Disable' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('option', { name: 'Inherit from parent' }));
    expect(saveModel).toHaveBeenLastCalledWith('fixture-two', { kind: 'inherit' });
    fireEvent.click(screen.getByRole('button', { name: 'Sub-agent model: Disabled' }));
    fireEvent.click(screen.getByRole('option', { name: 'Reset to default' }));
    expect(saveModel).toHaveBeenLastCalledWith('fixture-two', undefined);
  });

  it('keeps the previous catalog hidden until the reconnected account’s lookup resolves', async () => {
    const account = { provider: 'fixture', id: 'account', label: 'Personal', connected: true, inferenceAccess: true };
    let finish!: (models: { slug: string; name: string }[]) => void;
    const discovery = new Promise<{ slug: string; name: string }[]>(resolve => {
      finish = resolve;
    });
    const loadAccountModels = vi
      .fn()
      .mockResolvedValueOnce([{ slug: 'retired', name: 'Retired model' }])
      .mockReturnValueOnce(discovery);
    const props = {
      state: {
        providers: [{ id: 'fixture', name: 'Provider', accounts: [account] }],
        canLoadModels: true,
        maxLiveSubagents: 30,
        followUpBehavior: GlyphFollowUpBehavior.QUEUE,
        preferIntegratedBrowser: false,
        modeSwitchPolicy: { autoApprove: false, timeoutSeconds: 15 },
      },
      actions: {
        loadAccountModels,
        setSubagentModel: vi.fn(),
        setMaxLiveSubagents: vi.fn(),
        setFollowUpBehavior: vi.fn(),
        setPreferIntegratedBrowser: vi.fn(),
        setModeSwitchAutoApprove: vi.fn(),
        setModeSwitchTimeoutSeconds: vi.fn(),
        openEditorSettings: vi.fn(),
      },
    };
    const { rerender } = render(<GlyphSettings {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Provider' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sub-agent model: Inherit from parent' }));
    expect(await screen.findByRole('option', { name: 'Retired model' })).toBeDefined();

    rerender(<GlyphSettings {...props} state={{ ...props.state, canLoadModels: false }} />);
    rerender(<GlyphSettings {...props} />);
    expect(screen.queryByRole('option', { name: 'Retired model' })).toBeNull();
    expect(screen.getByRole('option', { name: 'Disable' })).toBeDefined();
    finish([{ slug: 'new', name: 'New model' }]);
    expect(await screen.findByRole('option', { name: 'New model' })).toBeDefined();
  });

  it('validates the workspace limit and accepts zero to disable new sub-agents', () => {
    const save = vi.fn();
    render(
      <GlyphSettings
        state={{
          providers: [],
          canLoadModels: true,
          maxLiveSubagents: 30,
          followUpBehavior: GlyphFollowUpBehavior.QUEUE,
          preferIntegratedBrowser: false,
          modeSwitchPolicy: { autoApprove: false, timeoutSeconds: 15 },
        }}
        actions={{
          loadAccountModels: vi.fn(async () => []),
          setSubagentModel: vi.fn(),
          setMaxLiveSubagents: save,
          setFollowUpBehavior: vi.fn(),
          setPreferIntegratedBrowser: vi.fn(),
          setModeSwitchAutoApprove: vi.fn(),
          setModeSwitchTimeoutSeconds: vi.fn(),
          openEditorSettings: vi.fn(),
        }}
      />,
    );

    const field = screen.getByRole('spinbutton', { name: 'Maximum live sub-agents' });
    const form = field.closest('form')!;
    fireEvent.input(field, { target: { value: '-1' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toContain('whole number');
    expect(save).not.toHaveBeenCalled();

    fireEvent.input(field, { target: { value: '0' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(save).toHaveBeenCalledWith(0);
  });

  it('edits general and agent preferences independently', () => {
    const openConfiguration = vi.fn();
    const actions = settingsActions({ openConfiguration });
    render(<GlyphSettings state={settingsState({ maxLiveSubagents: 12 })} actions={actions} />);
    const behavior = screen.getByRole('combobox', { name: 'Follow-up messages' });
    fireEvent.change(behavior, { target: { value: '' } });
    expect(actions.setFollowUpBehavior).not.toHaveBeenCalled();
    fireEvent.change(behavior, { target: { value: GlyphFollowUpBehavior.SEND_IMMEDIATELY } });
    expect(actions.setFollowUpBehavior).toHaveBeenCalledExactlyOnceWith(GlyphFollowUpBehavior.SEND_IMMEDIATELY);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Automatically approve mode switches' }));
    expect(actions.setModeSwitchAutoApprove).toHaveBeenCalledExactlyOnceWith(true);
    const countdown = screen.getByRole('spinbutton', { name: 'Mode switch countdown' });
    const form = countdown.closest('form')!;
    for (const invalid of ['', '2', '301']) {
      fireEvent.input(countdown, { target: { value: invalid } });
      fireEvent.submit(form);
      expect(screen.getByRole('alert').textContent).toContain('between 5 and 300');
    }
    expect(actions.setModeSwitchTimeoutSeconds).not.toHaveBeenCalled();
    fireEvent.input(countdown, { target: { value: '45' } });
    fireEvent.submit(form);
    expect(actions.setModeSwitchTimeoutSeconds).toHaveBeenCalledExactlyOnceWith(45);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(actions.setMaxLiveSubagents).toHaveBeenCalledExactlyOnceWith(30);

    const general = screen.getByRole('button', { name: 'General' });
    fireEvent.click(general);
    expect(general.getAttribute('aria-current')).toBe('page');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Open web links in Glyph' }));
    expect(actions.setPreferIntegratedBrowser).toHaveBeenCalledExactlyOnceWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Open VS Code Settings' }));
    expect(actions.openEditorSettings).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Open Configuration' }));
    expect(openConfiguration).toHaveBeenCalledOnce();
    const agents = screen.getByRole('button', { name: 'Agents' });
    fireEvent.click(agents);
    expect(agents.getAttribute('aria-current')).toBe('page');
  });

  it('allows a failed catalog request to retry and switches catalogs when the account changes', async () => {
    const first = { provider: 'fixture', id: 'first', label: 'Personal', connected: true, inferenceAccess: true };
    const second = { ...first, id: 'second', label: 'Work' };
    const loadAccountModels = vi
      .fn()
      .mockRejectedValueOnce(new Error('Catalog unavailable'))
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ slug: 'work', name: 'Work model' }]);
    const actions = settingsActions({ loadAccountModels });
    const state = settingsState({
      providers: [
        { id: 'fixture', name: 'Provider', accounts: [first, second], subagentModel: { kind: 'model', slug: 'work' } },
      ],
    });
    render(<GlyphSettings state={state} actions={actions} />);
    fireEvent.click(screen.getByRole('button', { name: 'Provider' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry loading models' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sub-agent model: work' }));
    expect((await screen.findByRole('status')).textContent).toContain('no available models');
    fireEvent.change(screen.getByRole('combobox', { name: 'Browse models from' }), { target: { value: 'second' } });
    expect(loadAccountModels.mock.calls).toEqual([
      ['fixture', 'first'],
      ['fixture', 'first'],
      ['fixture', 'second'],
    ]);
    expect(await screen.findByRole('button', { name: 'Sub-agent model: Work model' })).toBeTruthy();
  });

  it.each(['resolve', 'reject'])(
    'ignores a stale catalog that settles with %s after an account switch',
    async outcome => {
      const first = { provider: 'fixture', id: 'first', label: 'Personal', connected: true, inferenceAccess: true };
      let resolve!: (models: Array<{ slug: string; name: string }>) => void;
      let reject!: (error: Error) => void;
      const pending = new Promise<Array<{ slug: string; name: string }>>((done, fail) => {
        resolve = done;
        reject = fail;
      });
      const loadAccountModels = vi
        .fn()
        .mockReturnValueOnce(pending)
        .mockResolvedValueOnce([{ slug: 'new', name: 'New model' }]);
      const state = settingsState({
        providers: [{ id: 'fixture', name: 'Provider', accounts: [first, { ...first, id: 'second', label: 'Work' }] }],
      });
      const actions = settingsActions({ loadAccountModels });
      render(<GlyphSettings state={state} actions={actions} />);
      fireEvent.click(screen.getByRole('button', { name: 'Provider' }));
      fireEvent.change(screen.getByRole('combobox', { name: 'Browse models from' }), { target: { value: 'second' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sub-agent model: Inherit from parent' }));
      expect(await screen.findByRole('option', { name: 'New model' })).toBeTruthy();
      await act(async () => {
        if (outcome === 'resolve') resolve([{ slug: 'old', name: 'Retired model' }]);
        else reject(new Error('Retired account'));
        await pending.catch(() => {});
      });
      expect(screen.queryByRole('option', { name: 'Retired model' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Retry loading models' })).toBeNull();
    },
  );
});

describe(GlyphSubagentModelPicker, () => {
  it('supports keyboard navigation, dismissal, and a search with no matching models', () => {
    const select = vi.fn();
    render(
      <>
        <GlyphSubagentModelPicker
          preference={{ kind: 'inherit' }}
          models={[{ slug: 'test-model', name: 'Fast' }]}
          status=""
          onSelect={select}
        />
        <button>Outside</button>
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'Sub-agent model: Inherit from parent' });
    fireEvent.keyDown(trigger, { key: 'q' });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const search = screen.getByRole('combobox', { name: 'Search models' });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowUp' });
    fireEvent.keyDown(search, { key: 'A' });
    fireEvent.input(search, { target: { value: 'test-model' } });
    expect(screen.getByRole('option', { name: 'Fast' })).toBeTruthy();
    fireEvent.input(search, { target: { value: 'no-match' } });
    expect(screen.getByText('No matching options.')).toBeTruthy();
    expect(search.getAttribute('aria-activedescendant')).toBeNull();
    fireEvent.keyDown(search, { key: 'Enter' });
    fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
    expect(select).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();

    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    const reopened = screen.getByRole('combobox', { name: 'Search models' });
    fireEvent.pointerDown(reopened);
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.blur(screen.getByRole('combobox', { name: 'Search models' }), {
      relatedTarget: screen.getByRole('button', { name: 'Outside' }),
    });
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
