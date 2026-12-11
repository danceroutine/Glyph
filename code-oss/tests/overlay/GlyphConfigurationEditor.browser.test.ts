import { GlyphCatalogManagement } from '#vs/workbench/contrib/glyph/browser/GlyphCatalogManagement.js';
import { fireEvent, waitFor, within } from '@testing-library/preact';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Dimension } from '#vs/base/browser/dom.js';
import { CancellationToken } from '#vs/base/common/cancellation.js';
import { Emitter, Event } from '#vs/base/common/event.js';
import { EditorInputCapabilities } from '#vs/workbench/common/editor.js';
import {
  GlyphConfigurationEditor,
  GlyphConfigurationInput,
} from '#vs/workbench/contrib/glyph/browser/GlyphConfigurationEditor.js';
import type { GlyphWorkbenchState } from '#glyph/workbench/GlyphWorkbenchState.js';

describe(GlyphConfigurationEditor, () => {
  it('renders the catalogs from the active window and updates when host authority changes', async () => {
    const updates = new Emitter();
    const state: {
      readOnly: boolean;
      instructionSources?: GlyphWorkbenchState['instructionSources'];
      skills?: GlyphWorkbenchState['skills'];
      skillTargets?: GlyphWorkbenchState['skillTargets'];
    } = {
      readOnly: false,
      instructionSources: [
        { id: 'root', kind: 'agents_md', label: 'AGENTS.md', path: 'AGENTS.md', scope: '.', status: 'active' },
      ],
    };
    const openLink = vi.fn(async () => {});
    const refreshInstructionSources = vi.fn(async () => {});
    const refreshSkills = vi.fn(async () => {});
    const error = vi.fn();
    const glyph = {
      state,
      openLink,
      refreshInstructionSources,
      refreshSkills,
      onDidChangeState: updates.event,
    } as never;
    const editor = new GlyphConfigurationEditor(
      {} as never,
      {} as never,
      { getColorTheme: () => ({}), onDidColorThemeChange: Event.None } as never,
      { onWillSaveState: Event.None } as never,
      glyph,
      new GlyphCatalogManagement(glyph, {} as never),
      { error } as never,
    );
    const parent = document.createElement('div');
    document.body.append(parent);
    const input = new GlyphConfigurationInput();
    onTestFinished(() => {
      input.dispose();
      editor.dispose();
      updates.dispose();
      parent.remove();
    });
    expect(input.getName()).toBe('Glyph Configuration');
    expect(input.typeId).toBe('workbench.input.glyphConfiguration');
    expect(input.hasCapability(EditorInputCapabilities.Singleton)).toBe(true);
    editor.layout(new Dimension(900, 600));
    editor.clearInput();
    editor.create(parent);
    editor.layout(new Dimension(900, 600));
    await editor.setInput(input, undefined, {}, CancellationToken.Cancelled);
    expect(within(parent).queryByRole('navigation')).toBeNull();
    expect(updates.hasListeners()).toBe(false);
    await editor.setInput(input, undefined, {}, CancellationToken.None);
    editor.focus();
    expect(document.activeElement).toBe(parent.firstElementChild);
    const ui = within(parent);
    fireEvent.click(ui.getByRole('button', { name: 'Rules' }));
    expect(refreshInstructionSources).toHaveBeenCalledOnce();
    expect(ui.getByLabelText('New user rule name')).toBeTruthy();
    state.readOnly = true;
    updates.fire(undefined);
    expect(ui.queryByLabelText('New user rule name')).toBeNull();
    fireEvent.click(ui.getByRole('button', { name: 'AGENTS.md' }));
    expect(openLink).toHaveBeenCalledWith('glyph-instruction:root');
    state.readOnly = false;
    updates.fire(undefined);
    fireEvent.input(ui.getByRole('searchbox'), { target: { value: 'AGENTS' } });
    fireEvent.input(ui.getByLabelText('New user rule name'), { target: { value: 'Keep my draft' } });
    editor.clearInput();
    expect(ui.queryByRole('navigation')).toBeNull();
    expect(updates.hasListeners()).toBe(false);

    await editor.setInput(input, undefined, {}, CancellationToken.None);
    expect(ui.getByRole('button', { name: 'Rules' }).getAttribute('aria-current')).toBe('true');
    expect(ui.getByRole<HTMLInputElement>('searchbox').value).toBe('AGENTS');
    expect(ui.getByLabelText<HTMLInputElement>('New user rule name').value).toBe('Keep my draft');

    delete state.instructionSources;
    state.skillTargets = [{ id: 'user:glyph', label: 'User skills' }];
    state.skills = [
      {
        id: 'release:notes',
        name: 'release-notes',
        description: 'Summarize the last release.',
        status: 'active',
        enabled: true,
        directory: 'notes',
        path: 'notes/SKILL.md',
        scope: '.',
        uri: 'file:///notes/SKILL.md',
        allowedTools: [],
        origin: { id: 'user:glyph', label: 'User skill', scope: 'user', compatibility: 'glyph' },
      },
    ];
    updates.fire(undefined);
    expect(ui.queryByText('AGENTS.md')).toBeNull();
    fireEvent.input(ui.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(ui.getByRole('button', { name: 'Skills' }));
    expect(refreshSkills).toHaveBeenCalledOnce();
    expect(ui.getByRole('button', { name: 'Create skill' })).toBeTruthy();
    openLink.mockRejectedValueOnce(new Error('The skill is unavailable.'));
    fireEvent.click(ui.getByRole('button', { name: 'Edit release-notes · User skill' }));
    await waitFor(() => {
      expect(error).toHaveBeenCalledWith('The skill is unavailable.');
    });
    expect(openLink).toHaveBeenLastCalledWith('glyph-skill:release%3Anotes');

    input.dispose();
    expect(ui.queryByRole('navigation')).toBeNull();
  });
});
