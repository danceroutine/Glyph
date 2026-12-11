import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GlyphConfiguration } from '#code-oss/ui/GlyphConfiguration/GlyphConfiguration.presentational.tsx';

afterEach(cleanup);

describe(GlyphConfiguration, () => {
  it('filters and opens skills and rules through the supplied catalog actions', () => {
    const openSkill = vi.fn();
    const openSource = vi.fn(async () => {});
    const refreshCatalog = vi.fn(async () => {});
    render(
      <GlyphConfiguration
        view={{
          openSkill,
          openSource,
          refreshCatalog,
          skills: [
            {
              id: 'notes',
              name: 'release-notes',
              description: 'Summarize the changes.',
              status: 'active',
              enabled: true,
              directory: 'notes',
              path: 'notes/SKILL.md',
              scope: '.',
              uri: 'file:///notes/SKILL.md',
              allowedTools: [],
              origin: { id: 'user', label: 'User skill', scope: 'user', compatibility: 'glyph' },
            },
          ],
          sources: [
            { id: 'root', kind: 'agents_md', label: 'AGENTS.md', path: 'AGENTS.md', scope: '.', status: 'active' },
            {
              id: 'notes-rule',
              kind: 'glyph_user_rule',
              label: 'Glyph user rule',
              path: '~/.glyph/rules/release.mdc',
              scope: '.',
              status: 'active',
            },
          ],
        }}
      />,
    );
    const navigation = within(screen.getByRole('navigation', { name: 'Configuration sections' }));
    fireEvent.click(navigation.getByRole('button', { name: 'Skills' }));
    expect(refreshCatalog).toHaveBeenCalledWith('skills');
    const query = screen.getByRole('searchbox');
    fireEvent.input(query, { target: { value: 'absent' } });
    expect(screen.queryByText('release-notes')).toBeNull();
    fireEvent.input(query, { target: { value: 'summarize' } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit release-notes · User skill' }));
    expect(openSkill).toHaveBeenCalledWith(expect.objectContaining({ id: 'notes' }));

    fireEvent.input(query, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Filter by scope'), { target: { value: 'project' } });
    expect(screen.queryByText('release-notes')).toBeNull();
    fireEvent.click(navigation.getByRole('button', { name: 'Rules' }));
    expect(refreshCatalog).toHaveBeenCalledWith('rules');
    fireEvent.click(screen.getByRole('button', { name: 'AGENTS.md' }));
    expect(openSource).toHaveBeenCalledWith(expect.objectContaining({ id: 'root' }));
    fireEvent.change(screen.getByLabelText('Filter by scope'), { target: { value: 'user' } });
    expect(screen.queryByRole('button', { name: 'AGENTS.md' })).toBeNull();
    expect(screen.getByRole('button', { name: '~/.glyph/rules/release.mdc' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Filter by scope'), { target: { value: '' } });
    expect(screen.queryByRole('button', { name: 'AGENTS.md' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Filter by scope'), { target: { value: 'all' } });
    expect(screen.getByRole('button', { name: 'AGENTS.md' })).toBeTruthy();
  });

  it.each([
    [new Error('Catalog unavailable'), 'Catalog unavailable'],
    ['Unavailable', 'The catalog could not be refreshed.'],
  ])('reports catalog refresh failures in the current section', async (failure, message) => {
    const refreshCatalog = vi.fn().mockRejectedValue(failure);
    render(
      <GlyphConfiguration
        initialSection="skills"
        view={{ skills: [], sources: [], openSkill: vi.fn(), openSource: vi.fn(), refreshCatalog }}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe(message);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Skills' }));
    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(refreshCatalog).toHaveBeenCalledOnce();
  });

  it('keeps stale catalog failures out of other sections', async () => {
    let rejectRefresh!: (error: Error) => void;
    const refresh = new Promise<void>((_resolve, reject) => {
      rejectRefresh = reject;
    });
    render(
      <GlyphConfiguration
        initialSection="skills"
        view={{
          skills: [],
          sources: [],
          openSkill: vi.fn(),
          openSource: vi.fn(),
          refreshCatalog: () => refresh,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Commands' }));
    await act(async () => {
      rejectRefresh(new Error('Skills catalog unavailable'));
    });
    expect(screen.getByRole('heading', { name: 'Commands' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lets users explore an MCP draft without saving or connecting it', () => {
    render(<GlyphConfiguration view={{ skills: [], sources: [], openSkill: vi.fn(), openSource: vi.fn() }} />);
    fireEvent.change(screen.getByLabelText('Filter by scope'), { target: { value: 'project' } });
    const newServer = screen.getByRole('button', { name: 'New MCP server' });
    fireEvent.click(newServer);
    expect(screen.getByLabelText('Server URL')).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Source').value).toBe('project');
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'user' } });
    expect(screen.getByLabelText<HTMLSelectElement>('Source').value).toBe('user');
    fireEvent.change(screen.getByLabelText('Transport'), { target: { value: 'stdio' } });
    expect(screen.queryByLabelText('Server URL')).toBeNull();
    expect(screen.getByLabelText('Command')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save server' }).disabled).toBe(true);
    expect(fireEvent.submit(screen.getByLabelText('Server name').closest('form')!)).toBe(false);
    expect(screen.getByRole('heading', { name: 'New MCP server' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(screen.getByRole('button', { name: 'New MCP server' })).toBe(document.activeElement);
    expect(screen.getByText('No MCP servers configured')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Filter by scope'), { target: { value: 'all' } });
    fireEvent.click(screen.getByRole('button', { name: 'New MCP server' }));
    expect(screen.getByLabelText<HTMLSelectElement>('Source').value).toBe('user');
  });

  it('shows MCP discovery and permission details in the configuration preview', () => {
    render(
      <GlyphConfiguration
        view={{ skills: [], sources: [], openSkill: vi.fn(), openSource: vi.fn() }}
        mcpServers={[
          {
            id: 'docs',
            name: 'Documentation',
            scope: 'project',
            source: '.glyph/mcp.json',
            transport: 'Streamable HTTP',
            status: 'connected',
            enabled: true,
            authentication: 'signed-in',
            tools: [{ name: 'list_docs', enabled: true }],
          },
        ]}
      />,
    );
    const connected = within(screen.getByRole('region', { name: 'Connected' }));
    fireEvent.click(connected.getByRole('button', { name: /Documentation/u }));
    expect(screen.getByText('.glyph/mcp.json')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('list_docs').checked).toBe(true);
    expect(screen.getByLabelText<HTMLSelectElement>('Tool permissions').disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Sign out' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: /Documentation/u })).toBe(document.activeElement);
  });

  it('shows attention details and restores focus when a server no longer matches the filter', () => {
    render(
      <GlyphConfiguration
        view={{ skills: [], sources: [], openSkill: vi.fn(), openSource: vi.fn() }}
        mcpServers={[
          {
            id: 'tasks',
            name: 'Task catalog',
            scope: 'user',
            source: '~/.glyph/mcp.json',
            transport: 'stdio',
            status: 'attention',
            enabled: false,
            authentication: 'sign-in-required',
            message: 'The server could not authenticate.',
            tools: [],
          },
          {
            id: 'local',
            name: 'Local docs',
            scope: 'user',
            source: '~/.glyph/mcp.json',
            transport: 'stdio',
            status: 'disconnected',
            enabled: false,
            tools: [],
          },
        ]}
      />,
    );
    fireEvent.change(screen.getByLabelText('Filter by scope'), { target: { value: 'user' } });
    const disconnected = within(screen.getByRole('region', { name: 'Disconnected' }));
    fireEvent.click(disconnected.getByRole('button', { name: /Local docs/u }));
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const attention = within(screen.getByRole('region', { name: 'Needs attention' }));
    fireEvent.click(attention.getByRole('button', { name: /Task catalog/u }));
    expect(screen.getByText('The server could not authenticate.')).toBeTruthy();
    expect(screen.getByText('Tool details appear after discovery.')).toBeTruthy();
    for (const name of ['Connect', 'Sign in', 'Show output']) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
    fireEvent.change(screen.getByLabelText('Filter by scope'), { target: { value: 'project' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('heading', { name: 'MCP Servers' })).toBe(document.activeElement);
    expect(screen.getByRole('heading', { name: 'No matching servers' })).toBeTruthy();
    expect(screen.getByText('Change your search or scope filter.')).toBeTruthy();
  });

  it('exposes a hook draft and execution log before hook support is available', () => {
    render(
      <GlyphConfiguration
        initialSection="hooks"
        view={{ skills: [], sources: [], openSkill: vi.fn(), openSource: vi.fn() }}
      />,
    );
    fireEvent.change(screen.getByLabelText('Filter by scope'), { target: { value: 'project' } });
    screen.getByRole('button', { name: 'New hook' }).focus();
    fireEvent.click(document.activeElement!);
    expect(screen.getByRole('heading', { name: 'New hook' })).toBe(document.activeElement);
    expect(screen.getByLabelText('Event')).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Source').value).toBe('project');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save hook' }).disabled).toBe(true);
    expect(screen.getByRole('region', { name: 'Execution log' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(screen.queryByLabelText('Event')).toBeNull();
    expect(screen.getByRole('button', { name: 'New hook' })).toBe(document.activeElement);
  });

  it('lets users change the source of a command draft without saving it', () => {
    render(
      <GlyphConfiguration
        initialSection="commands"
        view={{ skills: [], sources: [], openSkill: vi.fn(), openSource: vi.fn() }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'New command' }));
    const source = screen.getByLabelText<HTMLSelectElement>('Source');
    expect(source.value).toBe('user');
    fireEvent.change(source, { target: { value: 'project' } });
    expect(source.value).toBe('project');
    const prompt = screen.getByRole('textbox', { name: 'Prompt' });
    fireEvent.input(prompt, { target: { value: 'Summarize the work.' } });
    expect(fireEvent.submit(prompt.closest('form')!)).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save command' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Prompt' }).value).toBe('Summarize the work.');
  });
});
