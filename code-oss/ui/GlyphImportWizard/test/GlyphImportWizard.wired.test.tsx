import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Deferred } from '#src/shared/Deferred.ts';
import type { GlyphImportActions } from '#src/desktop/workbench/GlyphImportWizard.js';
import { WiredGlyphImportWizard } from '#code-oss/ui/GlyphImportWizard/GlyphImportWizard.wired.tsx';

afterEach(cleanup);

describe(WiredGlyphImportWizard, () => {
  it('reviews each source before copying only the selected items', async () => {
    const apply = vi.fn<GlyphImportActions['apply']>(async selection =>
      selection.map(({ id }) => ({ id, label: id, status: 'imported' })),
    );
    const close = vi.fn();
    const scan: GlyphImportActions['scan'] = async () => [
      {
        id: 'source',
        app: 'vscode',
        label: 'Visual Studio Code',
        notes: [],
        items: [
          { id: 'settings', kind: 'settings', label: 'Editor settings' },
          { id: 'extension', kind: 'extension', label: 'Fixture extension', icon: 'data:image/png;base64,broken' },
          { id: 'other-extension', kind: 'extension', label: 'Another extension' },
          { id: 'mcp', kind: 'mcp', label: 'Docs server' },
        ],
      },
    ];
    render(<WiredGlyphImportWizard actions={{ scan, apply, close }} />);
    const modal = await screen.findByRole('dialog', { name: 'We found your setup from other harnesses' });
    const progress = within(screen.getByRole('list', { name: 'Import progress' }));
    expect(modal.matches(':modal')).toBe(true);
    expect(progress.getByText('Sources').getAttribute('aria-current')).toBe('step');
    const review = screen.getByRole<HTMLButtonElement>('button', { name: 'Review selection' });
    expect(review.disabled).toBe(true);
    fireEvent.click(review);
    expect(progress.getByText('Sources').getAttribute('aria-current')).toBe('step');
    const source = await within(modal).findByRole('checkbox', { name: 'Visual Studio Code' });
    fireEvent.click(source);
    fireEvent.click(source);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Review selection' }).disabled).toBe(true);
    fireEvent.click(source);
    fireEvent.click(screen.getByRole('button', { name: 'Review selection' }));
    expect(progress.getByText('Review').getAttribute('aria-current')).toBe('step');
    expect(apply).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Import Editor settings' }).checked).toBe(true);
    expect(screen.queryByRole('checkbox', { name: 'Import Fixture extension' })).toBeNull();
    const extensions = screen.getByRole('button', { name: 'Extensions 2 of 2 selected' });
    fireEvent.click(extensions);
    expect(screen.getByRole('dialog', { name: 'Select extensions' })).toBe(modal);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Select extensions' }));
    expect(screen.queryByRole('checkbox', { name: 'Import Editor settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Import 1 item' })).toBeNull();
    const extension = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Import Fixture extension' });
    expect(extension.checked).toBe(true);
    const icon = extension.closest('label')!.querySelector('img')!;
    fireEvent.error(icon);
    expect(icon.hidden).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Import Another extension' }));
    expect(screen.getByText('Visual Studio Code · 1 of 2 selected')).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Import Another extension' }).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('dialog', { name: 'Review what to import' })).toBe(modal);
    expect(screen.queryByRole('checkbox', { name: 'Import Fixture extension' })).toBeNull();
    const selectedExtensions = screen.getByRole('button', { name: 'Extensions 1 of 2 selected' });
    expect(document.activeElement).toBe(selectedExtensions);
    fireEvent.click(selectedExtensions);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Import Fixture extension' }).checked).toBe(true);
    fireEvent(modal, new Event('cancel', { cancelable: true }));
    expect(document.activeElement).toBe(selectedExtensions);
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Import Docs server' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review selection' }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Import Docs server' }).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Import 3 items' }));
    expect(apply).toHaveBeenCalledExactlyOnceWith(
      [{ id: 'settings' }, { id: 'extension' }, { id: 'mcp' }],
      expect.any(Function),
    );
    expect(await screen.findByRole('heading', { name: 'Import complete' })).toBeTruthy();
    expect(progress.getByText('Complete').getAttribute('aria-current')).toBe('step');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('reviews named profiles under one app and keeps their extension and shortcut choices independent', async () => {
    const apply = vi.fn<GlyphImportActions['apply']>(async () => [
      {
        id: 'Django/extension',
        label: 'fixture.formatter',
        status: 'queued',
        detail: 'Installs when you open the Django profile.',
      },
    ]);
    render(
      <WiredGlyphImportWizard
        actions={{
          scan: async () => [
            {
              id: 'cursor',
              app: 'cursor',
              label: 'Cursor',
              items: [],
              notes: [],
              profiles: ['Django', 'TypeScript'].map(name => ({
                id: name,
                label: name,
                notes: [],
                items: [
                  { id: `${name}/profile`, kind: 'profile', label: name },
                  { id: `${name}/extension`, kind: 'extension', label: 'fixture.formatter' },
                  {
                    id: `${name}/settings`,
                    kind: 'settings',
                    label: 'Editor settings',
                    choices: [{ id: `${name}/tab-size`, label: 'editor.tabSize' }],
                  },
                  {
                    id: `${name}/shortcuts`,
                    kind: 'keybindings',
                    label: 'Keyboard shortcuts',
                    choices: [
                      { id: `${name}/find`, label: 'cmd+f' },
                      { id: `${name}/open`, label: 'cmd+p' },
                    ],
                  },
                ],
              })),
            },
          ],
          apply,
          close: vi.fn(),
        }}
      />,
    );
    const app = await screen.findByRole('checkbox', { name: 'Cursor' });
    expect(within(screen.getByRole('list', { name: 'Detected apps' })).getAllByRole('checkbox')).toEqual([app]);
    fireEvent.click(app);
    fireEvent.click(screen.getByRole('button', { name: 'Review selection' }));
    const django = within(screen.getByRole('region', { name: 'Django' }));
    const typescript = within(screen.getByRole('region', { name: 'TypeScript' }));
    expect(django.queryByRole('button', { name: /Extensions/u })).toBeNull();
    fireEvent.click(django.getByRole('checkbox', { name: 'Import Django' }));
    fireEvent.click(django.getByRole('button', { name: 'Extensions 1 of 1 selected' }));
    expect(screen.getByText(/Cursor · Django · 1 of 1 selected/u)).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Import fixture.formatter' }).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(django.getByRole('button', { name: 'Keyboard shortcuts 2 of 2 selected' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Import cmd+f' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(django.getByRole('button', { name: 'Editor settings 1 of 1 selected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Import editor.tabSize' }).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    fireEvent.click(typescript.getByRole('checkbox', { name: 'Import TypeScript' }));
    fireEvent.click(typescript.getByRole('button', { name: 'Extensions 1 of 1 selected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Import fixture.formatter' }).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Import fixture.formatter' }).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(django.getByRole('button', { name: 'Extensions 1 of 1 selected' })).toBeTruthy();
    expect(typescript.getByRole('button', { name: 'Keyboard shortcuts 2 of 2 selected' })).toBeTruthy();
    fireEvent.click(typescript.getByRole('checkbox', { name: 'Import TypeScript' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review selection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import 3 items' }));
    expect(apply).toHaveBeenCalledExactlyOnceWith(
      [{ id: 'Django/profile' }, { id: 'Django/extension' }, { id: 'Django/shortcuts', choices: ['Django/open'] }],
      expect.any(Function),
    );
    expect(await screen.findByText('Queued')).toBeTruthy();
  });

  it('keeps the wizard available after a failed scan so it can be retried or dismissed', async () => {
    const scan = vi
      .fn<GlyphImportActions['scan']>()
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValue([]);
    const close = vi.fn();
    render(<WiredGlyphImportWizard actions={{ scan, apply: vi.fn(), close }} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No supported apps or user configuration found.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('describes a detected app with no importable entries and returns focus on dismissal', async () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const close = vi.fn();
    const { unmount } = render(
      <WiredGlyphImportWizard
        actions={{
          scan: async () => [
            { id: 'cursor', app: 'cursor', label: 'Cursor', items: [], notes: ['Couldn’t read settings.json.'] },
          ],
          apply: vi.fn(),
          close,
        }}
      />,
    );
    const checkbox = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Cursor' });
    expect(checkbox.disabled).toBe(true);
    expect(screen.getByText('No importable items found')).toBeTruthy();
    expect(screen.getByText('Couldn’t read settings.json.')).toBeTruthy();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(close).toHaveBeenCalledOnce();
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('keeps the review open for native prompts and shows the results when the import settles', async () => {
    const pending = new Deferred<Awaited<ReturnType<GlyphImportActions['apply']>>>();
    const apply = vi.fn<GlyphImportActions['apply']>(async (_ids, allowNativePrompts) => {
      allowNativePrompts();
      allowNativePrompts();
      return pending.promise;
    });
    const close = vi.fn();
    render(
      <WiredGlyphImportWizard
        actions={{
          scan: async () => [
            {
              id: 'profile',
              app: 'vscode',
              label: 'Visual Studio Code · Work',
              notes: ['Review your server credentials.'],
              items: [
                { id: 'profile', kind: 'profile', label: 'Work', detail: 'Separate Glyph profile' },
                { id: 'snippet', kind: 'snippet', label: 'typescript.json' },
                { id: 'shortcuts', kind: 'keybindings', label: 'Shortcuts' },
              ],
            },
          ],
          apply,
          close,
        }}
      />,
    );
    const dialog = await screen.findByRole<HTMLDialogElement>('dialog');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Visual Studio Code · Work' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review selection' }));
    expect(screen.getByText('Review your server credentials.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import 3 items' }));
    expect(dialog.open).toBe(true);
    expect(dialog.matches(':modal')).toBe(false);
    const importing = screen.getByRole<HTMLButtonElement>('button', { name: 'Importing…' });
    expect(importing.disabled).toBe(true);
    fireEvent.click(importing);
    expect(apply).toHaveBeenCalledOnce();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(close).not.toHaveBeenCalled();
    pending.resolve([
      { id: 'profile', label: 'Work', status: 'imported' },
      { id: 'snippet', label: 'typescript.json', status: 'skipped', detail: 'Already exists' },
      { id: 'shortcuts', label: 'Shortcuts', status: 'failed' },
    ]);
    expect(await screen.findByText('Already exists')).toBeTruthy();
    expect(screen.getByText('Skipped')).toBeTruthy();
    expect(screen.getByText('Needs attention')).toBeTruthy();
    expect(dialog.matches(':modal')).toBe(true);
  });

  it('shows a per-item failure when a confirmed import is interrupted', async () => {
    render(
      <WiredGlyphImportWizard
        actions={{
          scan: async () => [
            {
              id: 'code',
              app: 'vscode',
              label: 'Code',
              items: [{ id: 'settings', kind: 'settings', label: 'Settings' }],
              notes: [],
            },
          ],
          apply: async () => {
            throw new Error('Revoked review');
          },
          close: vi.fn(),
        }}
      />,
    );
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Code' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review selection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 item' }));
    expect(await screen.findByText('The import could not finish. Open the wizard to try again.')).toBeTruthy();
  });

  it.each(['success', 'failure'] as const)('ignores a %s response once the scan has been replaced', async outcome => {
    const old = new Deferred<Awaited<ReturnType<GlyphImportActions['scan']>>>();
    const oldScan = vi.fn(() => old.promise);
    const actions = { scan: oldScan, apply: vi.fn(), close: vi.fn() };
    const view = render(<WiredGlyphImportWizard actions={actions} />);
    expect(oldScan).toHaveBeenCalledOnce();
    view.rerender(<WiredGlyphImportWizard actions={{ ...actions, scan: async () => [] }} />);
    await screen.findByText('No supported apps or user configuration found.');
    await act(async () => {
      if (outcome === 'success') old.resolve([{ id: 'codex', app: 'codex', label: 'Codex', items: [], notes: [] }]);
      else old.reject(new Error('Stale scan'));
    });
    expect(screen.queryByText('Codex')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(['success', 'failure'] as const)(
    'ignores a %s result after the workbench closes the wizard',
    async outcome => {
      const opener = document.createElement('button');
      document.body.append(opener);
      opener.focus();
      const pending = new Deferred<Awaited<ReturnType<GlyphImportActions['apply']>>>();
      const close = vi.fn();
      const view = render(
        <WiredGlyphImportWizard
          actions={{
            scan: async () => [
              {
                id: 'code',
                app: 'vscode',
                label: 'Code',
                items: [{ id: 'settings', kind: 'settings', label: 'Settings' }],
                notes: [],
              },
            ],
            apply: () => pending.promise,
            close,
          }}
        />,
      );
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Code' }));
      fireEvent.click(screen.getByRole('button', { name: 'Review selection' }));
      fireEvent.click(screen.getByRole('button', { name: 'Import 1 item' }));
      opener.remove();
      const focus = vi.spyOn(opener, 'focus');
      view.unmount();
      await act(async () => {
        if (outcome === 'success') pending.resolve([{ id: 'settings', label: 'Settings', status: 'imported' }]);
        else pending.reject(new Error('Window closed'));
      });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(focus).not.toHaveBeenCalled();
      expect(close).not.toHaveBeenCalled();
    },
  );
});
