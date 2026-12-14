import { describe, expect, it } from 'vitest';
import { AgentCollaboration } from '#src/chat/delegation/AgentCollaboration.js';
import type { AgentDelegation } from '#src/chat/delegation/AgentDelegation.js';

describe(AgentCollaboration, () => {
  it('restores settled history and routes only live children and explicitly linked peers', () => {
    const occupied: AgentDelegation = {
      id: 'first',
      parentChatId: 'parent',
      parentRunId: 'turn',
      childChatId: 'child',
      title: 'Inspect output',
      instruction: 'Read the output.',
      model: 'Review',
      mode: 'background',
      status: 'completed',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const delivered = {
      id: 'message',
      fromChatId: 'parent',
      fromRunId: 'turn',
      toChatId: 'child',
      text: 'Thanks.',
      createdAt: occupied.createdAt,
      status: 'sent' as const,
    };
    const collaboration = new AgentCollaboration(undefined, [occupied], [delivered], () => -1);
    expect(collaboration.get('first')).toBe(occupied);
    expect(collaboration.message('message')).toEqual(delivered);
    expect(collaboration.canExchange('parent', 'child')).toBe(false);
    expect(collaboration.canExchange('child', 'parent')).toBe(true);
    expect(collaboration.canExchange('child', 'stranger')).toBe(false);

    expect(() => {
      collaboration.reserve(occupied);
    }).toThrow('ID is already in use');
    expect(() => {
      collaboration.reserve({ ...occupied, id: 'copy' });
    }).toThrow('ID is already in use');
    expect(() => {
      collaboration.reserve({ ...occupied, id: 'nested', parentChatId: 'child', childChatId: 'nested-child' });
    }).toThrow('Only a parent conversation');
    const live = { ...occupied, id: 'second', childChatId: 'live', status: 'running' as const };
    collaboration.reserve(live);
    expect(collaboration.canExchange('live', 'parent')).toBe(true);
    expect(collaboration.canExchange('parent', 'live')).toBe(true);
    expect(collaboration.canExchange('stranger', 'live')).toBe(false);
    collaboration.update({ ...live, status: 'failed' });
    expect(collaboration.canExchange('live', 'parent')).toBe(false);

    collaboration.setGrant('parent', ['peer']);
    expect(collaboration.canExchange('parent', 'peer')).toBe(true);
    expect(collaboration.canExchange('peer', 'parent')).toBe(true);
    expect(collaboration.peers('parent')).toEqual(['peer']);
    expect(collaboration.peers('peer')).toEqual(['parent']);
    expect(collaboration.peers('stranger')).toEqual([]);
    collaboration.setGrant('parent', []);
    expect(collaboration.canExchange('parent', 'peer')).toBe(false);
  });

  it('shares thirty live slots across parent chats and releases one when a task settles', () => {
    const collaboration = new AgentCollaboration();
    const tasks = Array.from({ length: 31 }, (_, index): AgentDelegation => ({
      id: `task-${index}`,
      parentChatId: index % 2 === 0 ? 'first-parent' : 'second-parent',
      parentRunId: `turn-${index}`,
      childChatId: `child-${index}`,
      title: 'Inspect test results',
      instruction: 'Summarize the fixture results.',
      model: 'Fixture model',
      mode: index % 2 === 0 ? 'blocking' : 'background',
      status: index === 0 ? 'stopping' : 'starting',
      createdAt: '2026-12-10T20:00:00Z',
    }));

    for (const task of tasks.slice(0, 30)) collaboration.reserve(task);
    expect(() => {
      collaboration.reserve(tasks[30]!);
    }).toThrow('30 live sub-agents');

    collaboration.update({ ...tasks[0]!, status: 'stopped' });
    collaboration.reserve(tasks[30]!);
    expect(collaboration.child('child-30')).toEqual(tasks[30]);
  });

  it('uses the current limit for new tasks while previously admitted tasks remain live', () => {
    let limit = 2;
    const collaboration = new AgentCollaboration(undefined, [], [], () => limit);
    const task: AgentDelegation = {
      id: 'first',
      parentChatId: 'parent',
      parentRunId: 'turn',
      childChatId: 'first-child',
      title: 'Inspect output',
      instruction: 'Summarize the fixture output.',
      model: 'Fixture',
      mode: 'background',
      status: 'running',
      createdAt: '2026-12-10T20:00:00Z',
    };
    const second: AgentDelegation = { ...task, id: 'second', childChatId: 'second-child' };
    collaboration.reserve(task);

    limit = 1;
    expect(() => {
      collaboration.reserve(second);
    }).toThrow('limit of 1 live sub-agents');
    limit = 0;
    expect(() => {
      collaboration.reserve(second);
    }).toThrow('Sub-agents are disabled');
    expect(collaboration.child(task.childChatId)?.status).toBe('running');
    limit = 2;
    collaboration.reserve(second);
    expect(collaboration.delegations).toHaveLength(2);
  });
});
