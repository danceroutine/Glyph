import { describe, expect, it } from 'vitest';
import { AgentCollaboration } from '#src/chat/delegation/AgentCollaboration.js';
import type { AgentDelegation } from '#src/chat/delegation/AgentDelegation.js';

describe(AgentCollaboration, () => {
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
