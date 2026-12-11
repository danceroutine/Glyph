import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGlyphCollaboration } from '#code-oss/ui/GlyphCollaboration/GlyphCollaboration.wired.tsx';
import type { GlyphAgentMessageDelivery, GlyphDelegation } from '#src/desktop/protocol/events/GlyphDelegation.js';
import { GlyphRunStatus } from '#src/desktop/protocol/events/GlyphRunProjection.js';
import { aGlyphChatSummary } from '#src/desktop/tests/fixtures/aGlyphChatSummary.ts';
import { aGlyphRunProjection } from '#src/desktop/tests/fixtures/aGlyphRunProjection.ts';
import { aGlyphWorkbenchState } from '#src/desktop/tests/fixtures/aGlyphWorkbenchState.ts';
import { GlyphTranscriptRole } from '#src/desktop/workbench/GlyphTranscriptEntry.js';
import type { GlyphWorkbenchState } from '#src/desktop/workbench/GlyphWorkbenchState.js';
import type { GlyphWorkbenchViewActions } from '#src/desktop/workbench/GlyphWorkbenchView.js';

afterEach(cleanup);

const createdAt = '2026-12-10T20:40:00Z';

function delegation(overrides: Partial<GlyphDelegation> = {}): GlyphDelegation {
  return {
    id: 'task',
    parentChatId: 'parent',
    parentRunId: 'parent-run',
    parentToolCallId: 'tool',
    childChatId: 'child',
    title: 'Inspect usage',
    instruction: 'Inspect the usage guide.',
    model: 'Model',
    mode: 'background',
    status: 'running',
    createdAt,
    ...overrides,
  };
}

function message(overrides: Partial<GlyphAgentMessageDelivery> = {}): GlyphAgentMessageDelivery {
  return {
    id: 'note',
    fromChatId: 'parent',
    fromRunId: 'parent-run',
    toChatId: 'child',
    toRunId: 'child-run',
    text: 'Check the latest fixture.',
    status: 'sent',
    createdAt,
    ...overrides,
  };
}

function Conversation({
  state,
  actions,
}: {
  state: GlyphWorkbenchState;
  actions: Pick<GlyphWorkbenchViewActions, 'openChat' | 'stopDelegation'>;
}) {
  const collaboration = useGlyphCollaboration(state, actions as GlyphWorkbenchViewActions);
  return (
    <>
      {collaboration.header}
      {collaboration.error && <div role="alert">{collaboration.error}</div>}
      {state.transcript.map(entry => (
        <article key={entry.id} aria-label={entry.id}>
          {collaboration.transcript.before.get(entry.id)}
          <p>{entry.text}</p>
          {collaboration.transcript.cards.get(entry.id)}
        </article>
      ))}
      <section aria-label="Unattached activity">{collaboration.transcript.unattached}</section>
      {collaboration.drawer}
      <button
        onClick={() => {
          collaboration.transcript.openSubagent('child');
        }}
      >
        Child link
      </button>
      <button
        onClick={() => {
          collaboration.transcript.openSubagent('unlinked');
        }}
      >
        Unlinked chat
      </button>
    </>
  );
}

const parentTurn = { id: 'parent-run', role: GlyphTranscriptRole.ASSISTANT, text: 'Parent turn' };
const chats = [
  aGlyphChatSummary({ id: 'parent', title: 'Parent task' }),
  aGlyphChatSummary({ id: 'child', title: 'Child task' }),
];

describe(useGlyphCollaboration, () => {
  it('attaches child activity to the parent turn and keeps controls scoped to linked chats', async () => {
    const openChat = vi.fn(async () => {});
    const stopDelegation = vi.fn(async () => {});
    const state = aGlyphWorkbenchState({
      selectedChatId: 'parent',
      chats,
      transcript: [parentTurn],
      delegations: [
        delegation(),
        delegation({ id: 'missing', childChatId: 'missing', title: 'Missing child', mode: 'blocking' }),
      ],
      runs: [
        aGlyphRunProjection({
          chatId: 'child',
          status: GlyphRunStatus.WAITING_FOR_QUESTION,
          question: { id: 'confirm', title: 'Confirm', prompt: 'Which guide?' },
        }),
      ],
      agentMessages: [
        message({ status: 'queued' }),
        message({ id: 'done', status: 'undelivered', fromRunId: 'missing-run', toChatId: 'unknown' }),
      ],
    });
    render(<Conversation state={state} actions={{ openChat, stopDelegation }} />);
    const turn = within(screen.getByRole('article', { name: 'parent-run' }));
    expect(turn.getByText('Waiting for your answer')).toBeTruthy();
    expect(turn.getByRole('form', { name: 'Questions' })).toBeTruthy();
    const answer = turn.getByRole<HTMLTextAreaElement>('textbox', { name: 'Your answer' });
    fireEvent.input(answer, { target: { value: 'The current guide' } });
    expect(answer.value).toBe('The current guide');
    expect(turn.getByText('Queued for', { exact: false })).toBeTruthy();
    expect(turn.getByRole<HTMLButtonElement>('button', { name: 'Missing child Model' }).disabled).toBe(true);
    expect(
      within(screen.getByRole('region', { name: 'Unattached activity' })).getByText('Undelivered to', { exact: false }),
    ).toBeTruthy();
    fireEvent.click(turn.getByRole('button', { name: 'Inspect usage Model' }));
    fireEvent.click(screen.getByRole('button', { name: 'Child link' }));
    fireEvent.click(screen.getByRole('button', { name: 'Unlinked chat' }));
    expect(openChat.mock.calls).toEqual([['child'], ['child']]);
    fireEvent.click(turn.getByRole('button', { name: 'Stop Inspect usage' }));
    expect(stopDelegation).toHaveBeenCalledExactlyOnceWith('parent', 'task');
  });

  it('restores stop after an error and keeps read-only activity free of mutation controls', async () => {
    const openChat = vi.fn(async () => {});
    let fail!: (error: Error) => void;
    const stopDelegation = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const actions = { openChat, stopDelegation };
    const state = aGlyphWorkbenchState({
      selectedChatId: 'parent',
      chats,
      transcript: [parentTurn],
      delegations: [delegation()],
      runs: [
        aGlyphRunProjection({
          chatId: 'child',
          status: GlyphRunStatus.WAITING_FOR_APPROVAL,
          approval: {
            id: 'approval',
            title: 'Inspect directory',
            detail: 'Read fixture directory',
            command: 'ls',
            sandboxed: true,
          },
        }),
      ],
    });
    const { rerender } = render(<Conversation state={state} actions={actions} />);
    expect(screen.getByText('Waiting for your approval')).toBeTruthy();
    const stop = within(screen.getByRole('article', { name: 'parent-run' })).getByRole('button', {
      name: 'Stop Inspect usage',
    });
    fireEvent.click(stop);
    fireEvent.click(stop);
    expect(stopDelegation).toHaveBeenCalledOnce();
    fail(new Error('Stop unavailable'));
    expect((await screen.findByRole('alert')).textContent).toContain('Stop unavailable');
    fireEvent.click(stop);
    expect(stopDelegation).toHaveBeenCalledTimes(2);
    rerender(<Conversation state={{ ...state, readOnly: true }} actions={actions} />);
    expect(screen.queryByRole('button', { name: 'Stop Inspect usage' })).toBeNull();
  });

  it('shows a later background result alongside the new parent turn', () => {
    const openChat = vi.fn(async () => {});
    const state = aGlyphWorkbenchState({
      selectedChatId: 'parent',
      chats,
      transcript: [parentTurn, { ...parentTurn, id: 'delegation-result:result:task' }],
      delegations: [delegation({ status: 'completed', settledAt: createdAt, result: 'The child report' })],
    });
    render(<Conversation state={state} actions={{ openChat }} />);
    const result = within(screen.getByRole('article', { name: 'delegation-result:result:task' }));
    expect(result.getByText('The child report')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Background sub-agents' })).toBeNull();
    const details = result.getByText('The child report').closest('details')!;
    details.open = true;
    fireEvent.click(within(details).getByRole('button', { name: 'Inspect usage' }));
    expect(openChat).toHaveBeenCalledExactlyOnceWith('child');
  });

  it('shows delivered parent messages in the read-only child and opens the matching parent activity', async () => {
    const openChat = vi.fn(async () => {});
    const state = aGlyphWorkbenchState({
      selectedChatId: 'child',
      chats,
      transcript: [{ ...parentTurn, id: 'child-run' }],
      delegations: [delegation()],
      agentMessages: [
        message(),
        message({ id: 'queued', status: 'queued' }),
        message({ id: 'outside', fromChatId: 'another', toChatId: 'other' }),
        message({ id: 'separate', fromChatId: 'unknown', toRunId: 'other-run' }),
      ],
    });
    const { container } = render(<Conversation state={state} actions={{ openChat }} />);
    expect(screen.getByLabelText('Read-only sub-agent transcript').textContent).toContain(
      'Model · Read-only · Working…',
    );
    const childTurn = within(screen.getByRole('article', { name: 'child-run' }));
    expect(childTurn.getByText('From parent ·', { exact: false })).toBeTruthy();
    const details = container.querySelector<HTMLDetailsElement>('#glyph-delivery-note')!;
    details.open = true;
    const summary = details.querySelector('summary')!;
    fireEvent.click(within(details).getByRole('button', { name: 'Open message' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(summary);
    });
    expect(openChat).toHaveBeenLastCalledWith('parent');
    fireEvent.click(screen.getByRole('button', { name: 'Parent task' }));
    expect(openChat).toHaveBeenCalledTimes(2);
    expect(container.querySelector('#glyph-delivery-queued')).toBeNull();
    expect(container.querySelector('#glyph-delivery-outside')).toBeNull();
    const separate = container.querySelector<HTMLDetailsElement>('#glyph-delivery-separate')!;
    expect(separate.textContent).toContain('From Chat');
    separate.open = true;
    fireEvent.click(within(separate).getByRole('button', { name: 'Open message' }));
    separate.remove();
    await waitFor(() => {
      expect(openChat).toHaveBeenLastCalledWith('unknown');
    });
  });

  it('shows a navigation failure without losing the parent transcript', async () => {
    const openChat = vi.fn(async () => {
      throw new Error('Chat unavailable');
    });
    const state = aGlyphWorkbenchState({
      selectedChatId: 'parent',
      chats,
      transcript: [parentTurn],
      delegations: [delegation({ parentToolCallId: '' })],
    });
    render(<Conversation state={state} actions={{ openChat }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Child link' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Chat unavailable');
    expect(screen.getByText('Parent turn')).toBeTruthy();
  });

  it('shows no delegation controls for a chat without collaboration history', () => {
    render(<Conversation state={aGlyphWorkbenchState()} actions={{ openChat: vi.fn(async () => {}) }} />);
    expect(screen.queryByLabelText('Read-only sub-agent transcript')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Background sub-agents' })).toBeNull();
  });
});
