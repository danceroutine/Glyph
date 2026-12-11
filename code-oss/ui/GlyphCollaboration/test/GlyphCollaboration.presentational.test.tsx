import { fireEvent, render, screen, within } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import type { GlyphDelegation } from '#src/desktop/protocol/events/GlyphDelegation.js';
import {
  GlyphAgentDelivery,
  GlyphDelegationCard,
  GlyphDelegationDrawer,
} from '#code-oss/ui/GlyphCollaboration/GlyphCollaboration.presentational.tsx';

describe(GlyphDelegationCard, () => {
  it('opens the child transcript and stops the task through separate actions', () => {
    const task: GlyphDelegation = {
      id: 'task',
      parentChatId: 'parent',
      parentRunId: 'run',
      childChatId: 'child',
      title: 'Read the usage guide',
      instruction: 'Check the usage guide.',
      model: 'Model',
      mode: 'background',
      status: 'running',
      createdAt: '2026-12-10T20:40:00Z',
    };
    const open = vi.fn();
    const stop = vi.fn();
    render(<GlyphDelegationCard task={task} open={open} stop={stop} />);
    fireEvent.click(screen.getByRole('button', { name: /read the usage guide model/iu }));
    expect(open).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Stop Read the usage guide' }));
    expect(stop).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledOnce();
  });
});

describe(GlyphDelegationDrawer, () => {
  it('keeps task rows collapsed until the user opens the drawer', () => {
    render(
      <GlyphDelegationDrawer
        tasks={[
          {
            task: {
              id: 'task',
              parentChatId: 'parent',
              parentRunId: 'run',
              childChatId: 'child',
              title: 'Check the fixtures',
              instruction: 'Check the fixtures and report back.',
              model: 'Model',
              mode: 'background',
              status: 'running',
              createdAt: '2026-12-10T20:40:00Z',
            },
            open: vi.fn(),
          },
        ]}
      />,
    );
    const button = screen.getByRole('button', { name: '1 background sub-agent' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(
      within(screen.getByRole('list')).getByRole('button', { name: 'Check the fixtures and report back.' }),
    ).toBeDefined();
  });
});

describe(GlyphAgentDelivery, () => {
  it('shows a queued follow-up without claiming it has been delivered', () => {
    render(
      <GlyphAgentDelivery
        message={{
          id: 'note',
          fromChatId: 'parent',
          fromRunId: 'run',
          toChatId: 'child',
          text: 'Check the latest fixture first.',
          status: 'queued',
          createdAt: '2026-12-10T20:40:00Z',
        }}
        sending
        title="Fixture review"
      />,
    );
    expect(screen.getByText(/queued for/iu).textContent).toContain('Fixture review');
    expect(screen.queryByRole('button', { name: 'Open message' })).toBeNull();
  });
});
