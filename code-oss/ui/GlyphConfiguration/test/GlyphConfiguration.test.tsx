import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GlyphConfiguration } from '../GlyphConfiguration.presentational.tsx';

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
  });

  it('lets users explore an MCP draft without saving or connecting it', () => {
    render(<GlyphConfiguration view={{ skills: [], sources: [], openSkill: vi.fn(), openSource: vi.fn() }} />);
    fireEvent.change(screen.getByLabelText('Filter by scope'), { target: { value: 'project' } });
    const newServer = screen.getByRole('button', { name: 'New MCP server' });
    fireEvent.click(newServer);
    expect(screen.getByLabelText('Server URL')).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Source').value).toBe('project');
    fireEvent.change(screen.getByLabelText('Transport'), { target: { value: 'stdio' } });
    expect(screen.queryByLabelText('Server URL')).toBeNull();
    expect(screen.getByLabelText('Command')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save server' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(screen.getByRole('button', { name: 'New MCP server' })).toBe(document.activeElement);
    expect(screen.getByText('No MCP servers configured')).toBeTruthy();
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
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: /Documentation/u })).toBe(document.activeElement);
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
});
