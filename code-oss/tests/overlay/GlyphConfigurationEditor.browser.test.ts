import { GlyphCatalogManagement } from '#vs/workbench/contrib/glyph/browser/GlyphCatalogManagement.js';
import { fireEvent, within } from '@testing-library/preact';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Dimension } from '#vs/base/browser/dom.js';
import { CancellationToken } from '#vs/base/common/cancellation.js';
import { Emitter, Event } from '#vs/base/common/event.js';
import {
  GlyphConfigurationEditor,
  GlyphConfigurationInput,
} from '#vs/workbench/contrib/glyph/browser/GlyphConfigurationEditor.js';

describe(GlyphConfigurationEditor, () => {
  it('renders the catalogs from the active window and updates when host authority changes', async () => {
    const updates = new Emitter();
    const state = {
      readOnly: false,
      instructionSources: [
        { id: 'root', kind: 'agents_md', label: 'AGENTS.md', path: 'AGENTS.md', scope: '.', status: 'active' },
      ],
    };
    const openLink = vi.fn(async () => {});
    const refreshInstructionSources = vi.fn(async () => {});
    const glyph = { state, openLink, refreshInstructionSources, onDidChangeState: updates.event } as never;
    const editor = new GlyphConfigurationEditor(
      {} as never,
      {} as never,
      { getColorTheme: () => ({}), onDidColorThemeChange: Event.None } as never,
      { onWillSaveState: Event.None } as never,
      glyph,
      new GlyphCatalogManagement(glyph, {} as never),
      { error: vi.fn() } as never,
    );
    const parent = document.createElement('div');
    document.body.append(parent);
    onTestFinished(() => {
      editor.dispose();
      updates.dispose();
      parent.remove();
    });
    const input = new GlyphConfigurationInput();
    editor.create(parent);
    editor.layout(new Dimension(900, 600));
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

    input.dispose();
    expect(ui.queryByRole('navigation')).toBeNull();
  });
});
