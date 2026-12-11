import { fireEvent, render, screen, within } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import { GlyphFollowUpBehavior } from '#src/desktop/workbench/GlyphFollowUpBehavior.js';
import { GlyphSettings } from '#code-oss/ui/GlyphSettings/GlyphSettings.presentational.tsx';

describe(GlyphSettings, () => {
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
});
