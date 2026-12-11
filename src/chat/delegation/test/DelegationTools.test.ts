import { describe, expect, it, vi } from 'vitest';
import { DelegationTools } from '#src/chat/delegation/DelegationTools.js';

describe(DelegationTools, () => {
  describe('tools', () => {
    it('allows transcript search across all children or within a single child', async () => {
      const search = vi.fn().mockReturnValue({ matches: [] });
      const tools = new DelegationTools({ delegate: vi.fn(), send: vi.fn(), discover: vi.fn(), search });
      const transcriptSearch = tools.tools.find(tool => tool.name === 'search_subagent_transcripts')!;
      expect(transcriptSearch.parameters).toMatchObject({
        required: ['query', 'chat_id'],
        properties: {
          chat_id: { anyOf: [expect.objectContaining({ type: 'string' }), { type: 'null' }] },
        },
      });

      const context = { turnId: 'parent-run' };
      const signal = new AbortController().signal;
      for (const chatId of [null, 'child', undefined]) {
        const input = JSON.stringify({ query: 'result', chat_id: chatId });
        transcriptSearch.validateInput(input);
        await expect(transcriptSearch.execute(input, signal, context)).resolves.toBe('{"matches":[]}');
        expect(search).toHaveBeenLastCalledWith(context, { query: 'result', chat_id: chatId ?? undefined }, signal);
      }
    });

    it('starts a task and routes discovery and messages through the host', async () => {
      const delegate = vi.fn().mockResolvedValue({ chatId: 'child' });
      const discover = vi.fn().mockReturnValue([{ chatId: 'child' }]);
      const send = vi.fn().mockReturnValue({ status: 'sent' });
      const tools = new DelegationTools({ delegate, discover, send, search: vi.fn() });
      const context = { turnId: 'parent-run' };
      const signal = new AbortController().signal;

      const task = { title: 'Check usage', instruction: 'Collect the totals', mode: 'background', model: null };
      const delegateTool = tools.tools.find(tool => tool.name === 'delegate')!;
      delegateTool.validateInput(JSON.stringify(task));
      await expect(delegateTool.execute(JSON.stringify(task), signal, context)).resolves.toBe('{"chatId":"child"}');
      expect(delegate).toHaveBeenCalledWith(context, task, signal);

      const discoverTool = tools.tools.find(tool => tool.name === 'discover_chats')!;
      discoverTool.validateInput('{}');
      await expect(discoverTool.execute('{}', signal, context)).resolves.toBe('[{"chatId":"child"}]');
      expect(discover).toHaveBeenCalledWith(context, signal);

      const sendTool = tools.tools.find(tool => tool.name === 'send_message')!;
      const message = JSON.stringify({ chat_id: 'child', text: 'Include reasoning totals.' });
      sendTool.validateInput(message);
      await expect(sendTool.execute(message, signal, context)).resolves.toBe('{"status":"sent"}');
      expect(send).toHaveBeenCalledWith(context, 'child', 'Include reasoning totals.', signal);
    });
  });
});
