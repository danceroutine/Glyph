import { ToolInputKind } from '#src/tools/ToolInputKind.js';
import { z } from 'zod';
import { AgentModeID } from '#src/chat/AgentMode.js';
import type { Tool } from '#src/tools/Tool.js';
import type { ToolExecutionContext } from '#src/tools/ToolExecutionContext.js';

export interface CollaborationActions {
  delegate(context: ToolExecutionContext, input: DelegationRequest, signal: AbortSignal): Promise<unknown>;
  send(context: ToolExecutionContext, targetChatId: string, text: string, signal: AbortSignal): unknown;
  search(
    context: ToolExecutionContext,
    input: { query: string; chat_id?: string | undefined },
    signal: AbortSignal,
  ): unknown;
  discover(context: ToolExecutionContext, signal: AbortSignal): unknown;
}

const task = z
  .object({
    title: z.string().trim().min(1).max(120),
    instruction: z.string().trim().min(1).max(16_000),
    mode: z.enum(['blocking', 'background']),
    model: z.string().trim().min(1).max(256).nullable(),
  })
  .strict();
const delegationRequest = task.partial({ model: true });
export type DelegationRequest = z.infer<typeof delegationRequest>;

const message = z
  .object({
    chat_id: z.string().min(1).max(256),
    text: z.string().trim().min(1).max(16_000),
  })
  .strict();
const search = z
  .object({
    query: z.string().trim().min(1).max(240),
    chat_id: z.string().min(1).max(256).nullable(),
  })
  .strict();
const searchRequest = search.partial({ chat_id: true });
const empty = z.object({}).strict();
const modes = [AgentModeID.AGENT, AgentModeID.PLAN] as const;

/** Tool schemas expose task operations; the host supplies identity and grants. */
export class DelegationTools {
  readonly tools: readonly Tool[];

  constructor(actions: CollaborationActions) {
    this.tools = [
      {
        name: 'delegate',
        namespace: 'collaboration',
        description:
          'Start a scoped sub-agent. If the user explicitly asks for a model for this task, copy the model name or slug from the user’s instruction into model, including any shorthand. Otherwise set model to null to use Glyph Settings. Blocking waits for its result. Background returns its chat ID and reports completion later. Use the returned href to link the task by title in your response.',
        allowedModes: modes,
        inputKind: ToolInputKind.JSON,
        parameters: z.toJSONSchema(task),
        validateInput: value => {
          delegationRequest.parse(JSON.parse(value));
        },
        execute: async (value, signal, context) =>
          JSON.stringify(await actions.delegate(context, delegationRequest.parse(JSON.parse(value)), signal)),
      },
      {
        name: 'discover_chats',
        namespace: 'collaboration',
        description:
          'List active child chats and independent chats the user has explicitly linked to this conversation.',
        allowedModes: modes,
        inputKind: ToolInputKind.JSON,
        parameters: z.toJSONSchema(empty),
        validateInput: value => {
          empty.parse(JSON.parse(value));
        },
        execute: async (_value, signal, context) => JSON.stringify(actions.discover(context, signal)),
      },
      {
        name: 'search_subagent_transcripts',
        namespace: 'collaboration',
        description:
          'Find text in current or past child transcripts belonging to this chat. Set chat_id to a child chat ID to limit the search, or null to search all child chats. Returns excerpts and read-only transcript links.',
        allowedModes: modes,
        inputKind: ToolInputKind.JSON,
        parameters: z.toJSONSchema(search),
        validateInput: value => {
          searchRequest.parse(JSON.parse(value));
        },
        execute: async (value, signal, context) => {
          const { query, chat_id } = searchRequest.parse(JSON.parse(value));
          return JSON.stringify(actions.search(context, { query, chat_id: chat_id ?? undefined }, signal));
        },
      },
      {
        name: 'send_message',
        namespace: 'collaboration',
        description:
          'Send an attributed follow-up to a running child or a user-authorized independent chat. Use its exact chat ID.',
        allowedModes: modes,
        inputKind: ToolInputKind.JSON,
        parameters: z.toJSONSchema(message),
        validateInput: value => {
          message.parse(JSON.parse(value));
        },
        execute: async (value, signal, context) => {
          const input = message.parse(JSON.parse(value));
          return JSON.stringify(actions.send(context, input.chat_id, input.text, signal));
        },
      },
    ];
  }
}
