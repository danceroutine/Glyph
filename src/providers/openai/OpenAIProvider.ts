import type { TurnContextEnvelope } from '#src/context/turns/TurnContextEnvelope.js';
import type { TurnContextCoordinator } from '#src/context/turns/TurnContextCoordinator.js';
import { ToolRegistry } from '#src/tools/ToolRegistry.js';
import OpenAI from 'openai';
import { z } from 'zod';
import { toResponseInputItems } from 'openai/lib/responses/ResponseInputItems';
import type {
  Response,
  ResponseCreateParamsStreaming,
  ResponseCustomToolCall,
  ResponseFunctionToolCall,
  ResponseInputItem,
  ResponseOutputItem,
  NamespaceTool,
} from 'openai/resources/responses/responses';
import type { ChatConfiguration } from '#src/configuration/ChatConfiguration.js';
import { ProviderError } from '#src/errors/ProviderError.js';
import type { ToolSource } from '#src/tools/ToolSource.js';
import { ToolInputKind } from '#src/tools/ToolInputKind.js';
import type { ChatProviderState } from '#src/chat/ChatProviderState.js';
import type { ChatRequest } from '#src/chat/ChatRequest.js';
import type { ChatContextEvent } from '#src/chat/ChatContextEvent.js';
import { AgentRuntime } from '#src/chat/runtime/AgentRuntime.js';
import { ContextCompactionUnavailableError } from '#src/chat/runtime/ContextCompactionUnavailableError.js';
import type {
  AgentContextCompaction,
  AgentModelAdapter,
  AgentToolResult,
  AgentTurnContext,
  AgentTurnStep,
  AuthorizeModelRequest,
} from '#src/chat/runtime/AgentModelAdapter.js';
import { isRecord } from '#src/shared/validators/isRecord.js';
import type { AgentHistoryProjection } from '#src/chat/runtime/AgentHistoryProjection.js';
import type { OpenAIContextBudget } from './OpenAIModelCatalog.ts';

interface OpenAIInputWindow {
  readonly input: ResponseInputItem[];
  /** Number of leading items returned together by the last standalone compaction. */
  readonly compactedPrefixLength?: number;
  /** Retained human prompts returned in the provider's string shorthand. */
  readonly compactedUserTextIndices?: readonly number[];
  /** Host event receipts whose original items may now be inside an opaque compaction item. */
  readonly compactedEventIds?: readonly string[];
}

interface OpenAITurn extends OpenAIInputWindow {
  /** Boundary of history committed before this live turn. The active suffix is never compacted. */
  readonly historyLength: number;
}

const reservedToolNamespaces = new Set(['web', 'collaboration']);
const toolNamespacePrefix = 'glyph_';

/** OpenAI Responses protocol adapter hosted by the provider-independent runtime. */
class OpenAIModelAdapter implements AgentModelAdapter<OpenAITurn> {
  private contextCompactionDenied = false;

  constructor(
    readonly model: string,
    private readonly configuration: ChatConfiguration,
    private readonly token: () => Promise<string>,
    private readonly client: OpenAI | undefined,
    private readonly tools: ToolRegistry,
    private readonly contextBudget?: (signal: AbortSignal) => Promise<OpenAIContextBudget | undefined>,
  ) {}

  async resolveContextCompaction(signal: AbortSignal): Promise<AgentContextCompaction<OpenAITurn> | undefined> {
    if (this.contextCompactionDenied) return undefined;
    const budget = await this.contextBudget?.(signal);
    if (budget === undefined) return undefined;
    return {
      ...budget,
      // Count up to one token per serialized UTF-8 byte. A prose average can miss dense code or restored inputs.
      estimateInputTokens: (turn, context) => Buffer.byteLength(JSON.stringify(this.modelInput(turn, context))),
      countInputTokens: (turn, context, authorize) => this.countInputTokens(turn, context, authorize),
      compactHistory: (state, context, authorize) => this.compactHistory(state, context, authorize),
      replaceHistory: (turn, state) => this.replaceHistory(turn, state),
    };
  }

  emptyState(): ChatProviderState {
    return stateFrom({ input: [] });
  }

  restoreState(state: ChatProviderState): ChatProviderState {
    return stateFrom(windowFrom(state));
  }

  projectHistory(state: ChatProviderState, projection: AgentHistoryProjection): ChatProviderState {
    const history = windowFrom(state);
    return stateFrom({ ...history, input: this.projectInput(history, projection) });
  }

  projectTurn(turn: OpenAITurn, projection: AgentHistoryProjection): OpenAITurn {
    const history = this.projectInput({ ...turn, input: turn.input.slice(0, turn.historyLength) }, projection);
    const suffix = this.projectInput({ input: turn.input.slice(turn.historyLength) }, projection);
    return { ...turn, input: [...history, ...suffix], historyLength: history.length };
  }

  recoverInterruptedToolCalls(state: ChatProviderState) {
    const turn = windowFrom(state);
    const history = turn.input;
    const settled = new Set(
      history.flatMap(item =>
        (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') && 'call_id' in item
          ? [item.call_id]
          : [],
      ),
    );
    const results: ResponseInputItem[] = [];
    for (const item of history) {
      if ((item.type !== 'function_call' && item.type !== 'custom_tool_call') || settled.has(item.call_id)) continue;
      const output = JSON.stringify({
        error: {
          code: 'TOOL_EXECUTION_INTERRUPTED',
          message: 'Glyph restarted before this tool reported an outcome; side effects may have occurred.',
          outcome: 'unknown',
        },
      });
      results.push(
        item.type === 'custom_tool_call'
          ? { type: 'custom_tool_call_output', call_id: item.call_id, output }
          : { type: 'function_call_output', call_id: item.call_id, output },
      );
    }
    return {
      state: results.length === 0 ? state : stateFrom({ ...turn, input: [...history, ...results] }),
      recoveredCallCount: results.length,
    };
  }

  recordContext(state: ChatProviderState, events: readonly ChatContextEvent[]): ChatProviderState {
    const turn = windowFrom(state);
    const seen = new Set(turn.compactedEventIds);
    const compactedUserText = new Set(turn.compactedUserTextIndices);
    for (const [index, item] of turn.input.entries()) {
      if (compactedUserText.has(index)) continue;
      const id = contextEventId(item);
      if (id !== undefined) seen.add(id);
    }
    for (const event of events) {
      if (seen.has(event.id)) continue;
      turn.input.push(toContextEventInput(event));
      seen.add(event.id);
    }
    return stateFrom(turn);
  }

  async beginTurn(state: ChatProviderState, request: ChatRequest, context: AgentTurnContext): Promise<OpenAITurn> {
    const previous = windowFrom(state);
    const instructions = context.instructionContext;
    return {
      ...previous,
      historyLength: previous.input.length,
      input: [
        ...previous.input,
        ...(instructions ? [toInstructionContextInput(instructions)] : []),
        ...(request.contextEvent ? [toContextEventInput(request.contextEvent)] : []),
        toUserInput(request),
      ],
    };
  }

  /** HTTP transport appends user input for the next request; WebSocket delivery belongs behind this seam. */
  async steerTurn(turn: OpenAITurn, request: ChatRequest, context: AgentTurnContext): Promise<OpenAITurn> {
    return {
      ...turn,
      input: [
        ...turn.input,
        ...(context.instructionContext ? [toInstructionContextInput(context.instructionContext)] : []),
        request.contextEvent ? toContextEventInput(request.contextEvent) : toUserInput(request),
      ],
    };
  }

  async prepareStep(turn: OpenAITurn, context: AgentTurnContext) {
    const client = await this.requestClient(context);
    return (assertCurrent: () => void, authorize: () => Promise<() => void>) =>
      this.streamStep(turn, context, client, assertCurrent, authorize);
  }

  appendToolResults(turn: OpenAITurn, results: readonly AgentToolResult[]): OpenAITurn {
    const outputs: ResponseInputItem[] = results.map(result =>
      result.call.protocolData === 'custom_tool_call'
        ? { type: 'custom_tool_call_output', call_id: result.call.id, output: result.output }
        : { type: 'function_call_output', call_id: result.call.id, output: result.output },
    );
    return { ...turn, input: [...turn.input, ...outputs] };
  }

  snapshot(turn: OpenAITurn): ChatProviderState {
    return stateFrom(turn);
  }

  private projectInput(window: OpenAIInputWindow, projection: AgentHistoryProjection): ResponseInputItem[] {
    const compactedUserText = new Set(window.compactedUserTextIndices);
    return window.input.flatMap((item, index): ResponseInputItem[] => {
      const preserve = (original: string, projected: string | undefined) => {
        if (index < (window.compactedPrefixLength ?? 0) && original !== projected)
          throw new ProviderError('A compacted window contains context that cannot be replayed.');
      };
      switch (item.type) {
        case 'function_call_output':
        case 'custom_tool_call_output': {
          if (typeof item.output === 'string') {
            const output = projection.toolOutput(item.output);
            preserve(item.output, output);
            return [{ ...item, output }];
          }
          break;
        }
        case undefined:
        case 'message':
          if ('role' in item && item.role === 'user' && 'content' in item && typeof item.content === 'string') {
            if (compactedUserText.has(index)) return [item];
            const content = projection.userMessage(item.content);
            preserve(item.content, content);
            if (content !== undefined) return [{ ...item, content }];
            return [];
          }
          break;
        default:
          return [item];
      }
      return [item];
    });
  }

  private modelInput(turn: OpenAITurn, context: AgentTurnContext) {
    return {
      model: this.model,
      instructions: [this.configuration.instructions, context.mode.instructions].filter(Boolean).join('\n\n'),
      input: toWireHistory(turn),
      tools: toOpenAITools(context.canUseTool ? this.tools.tools.filter(context.canUseTool) : this.tools.tools),
      parallel_tool_calls: false,
    };
  }

  private async countInputTokens(turn: OpenAITurn, context: AgentTurnContext, authorize: AuthorizeModelRequest) {
    const count = await this.requestContextMaintenance(context, authorize, client =>
      client.responses.inputTokens.count(this.modelInput(turn, context), { signal: context.signal }),
    ).catch((error: unknown) => {
      if (error instanceof OpenAI.APIError && error.code === 'context_length_exceeded')
        return { input_tokens: Infinity };
      throw error;
    });
    if (count.input_tokens === Infinity) return Infinity;
    if (!Number.isSafeInteger(count.input_tokens) || count.input_tokens <= 0)
      throw new ProviderError('The provider returned an invalid context token count.');
    return count.input_tokens;
  }

  private async compactHistory(state: ChatProviderState, context: AgentTurnContext, authorize: AuthorizeModelRequest) {
    const previous = windowFrom(state);
    const compactedUserText = new Set(previous.compactedUserTextIndices);
    // Keep messages about just-completed host work until the agent has a chance to see them verbatim.
    let boundary = previous.input.length;
    while (
      boundary > 0 &&
      !compactedUserText.has(boundary - 1) &&
      contextEventId(previous.input[boundary - 1]!) !== undefined
    )
      boundary--;
    if (boundary === 0) return undefined;
    const prefix = previous.input.slice(0, boundary);
    const compacted = await this.requestContextMaintenance(context, authorize, client =>
      client.responses.compact(
        { model: this.model, input: toWireHistory({ ...previous, input: prefix }) },
        { signal: context.signal },
      ),
    );
    // The endpoint returns a replayable window. Keep all of its items in order and preserve unknown fields.
    const window = responseInputItemsSchema.safeParse(compacted.output);
    if (
      !window.success ||
      !window.data.some(
        item =>
          item.type === 'compaction' && typeof item.encrypted_content === 'string' && item.encrypted_content !== '',
      )
    )
      throw new ProviderError('The provider did not return a compacted conversation.');
    const compactedEventIds = new Set(previous.compactedEventIds);
    const literalUserText = new Set<string>();
    for (const [index, item] of prefix.entries()) {
      const text = compactedUserText.has(index) ? userString(item) : typedUserText(item);
      if (text !== undefined) {
        literalUserText.add(text);
        continue;
      }
      const id = contextEventId(item);
      if (id !== undefined) compactedEventIds.add(id);
    }
    return {
      history: stateFrom({
        input: [
          ...window.data.map(item => mapToolCallNamespace(item, fromOpenAINamespace)),
          ...previous.input.slice(boundary),
        ],
        compactedPrefixLength: window.data.length,
        compactedUserTextIndices: window.data.flatMap((item, index) => {
          const text = userString(item);
          return text !== undefined && literalUserText.has(text) ? [index] : [];
        }),
        compactedEventIds: [...compactedEventIds],
      }),
      usage: usageFrom(compacted.usage),
    };
  }

  private async requestContextMaintenance<T>(
    context: AgentTurnContext,
    authorize: AuthorizeModelRequest,
    request: (client: OpenAI) => Promise<T>,
  ): Promise<T> {
    if (this.contextCompactionDenied)
      throw new ContextCompactionUnavailableError('Context maintenance is unavailable for this conversation.');
    const client = await this.requestClient(context);
    this.guardTransport(client, authorize);
    try {
      return await request(client);
    } catch (error) {
      if (!(error instanceof OpenAI.AuthenticationError) || error.code !== 'hardened_oauth_rule_missing') throw error;
      context.signal.throwIfAborted();
      this.contextCompactionDenied = true;
      context.trace('context.compaction.unavailable', { code: error.code }, context.round);
      throw new ContextCompactionUnavailableError('The signed-in account cannot use context maintenance.', {
        cause: error,
      });
    }
  }

  private replaceHistory(turn: OpenAITurn, state: ChatProviderState): OpenAITurn {
    const history = windowFrom(state);
    return {
      ...history,
      historyLength: history.input.length,
      input: [...history.input, ...turn.input.slice(turn.historyLength)],
    };
  }

  /** Repeat authorization after asynchronous credential resolution and immediately before each SDK request. */
  private guardTransport(client: OpenAI, authorize: AuthorizeModelRequest, check?: () => void): void {
    const send = client.fetchWithTimeout.bind(client);
    client.fetchWithTimeout = async (...args) => {
      const current = await authorize();
      check?.();
      current();
      return send(...args);
    };
  }

  private async streamStep(
    turn: OpenAITurn,
    context: AgentTurnContext,
    client: OpenAI,
    check: () => void,
    authorize: AuthorizeModelRequest,
  ): Promise<AgentTurnStep<OpenAITurn>> {
    const request = {
      ...this.modelInput(turn, context),
      stream: true,
      // Keep state client-side; complete response items are replayed in `input`.
      store: false,
      // Reasoning summaries are model-authored explanations, not raw chain of thought.
      reasoning: { summary: 'auto' },
      // Preserve opaque reasoning state for stateless multi-turn reasoning models.
      include: ['reasoning.encrypted_content'],
    } satisfies ResponseCreateParamsStreaming;
    // Credential resolution and SDK retries are asynchronous. The request-local client verifies
    // trust and policy again when the SDK is about to invoke its configured HTTP transport.
    this.guardTransport(client, authorize, check);
    context.trace('request.body', request, context.round);
    const {
      data: stream,
      response: httpResponse,
      request_id: requestId,
    } = await client.responses.create(request, { signal: context.signal }).withResponse();
    context.trace(
      'response.http',
      {
        requestId,
        status: httpResponse.status,
        statusText: httpResponse.statusText,
        headers: responseHeaders(httpResponse.headers),
      },
      context.round,
    );
    let response: Response | undefined;
    const completedOutputItems = new Map<number, ResponseOutputItem>();
    let streamedText = '';
    let reportedReasoningSummary = '';
    const reasoningSummaryParts = new Map<string, string>();
    const reportReasoningSummary = (delta: string): void => {
      if (!delta) return;
      reportedReasoningSummary += delta;
      context.onReasoningSummary?.(delta);
    };
    const beginReasoningSummaryPart = (key: string): string => {
      const part = reasoningSummaryParts.get(key);
      if (part !== undefined) return part;
      if (reasoningSummaryParts.size > 0) reportReasoningSummary('\n\n');
      reasoningSummaryParts.set(key, '');
      return '';
    };
    const completeReasoningSummaryPart = (key: string, text: string): void => {
      const streamedPart = beginReasoningSummaryPart(key);
      if (!text.startsWith(streamedPart)) return;
      reasoningSummaryParts.set(key, text);
      reportReasoningSummary(text.slice(streamedPart.length));
    };
    for await (const event of stream) {
      context.trace('response.stream_event', event, context.round);
      switch (event.type) {
        case 'response.output_text.delta':
        case 'response.refusal.delta':
          streamedText += event.delta;
          context.onText(event.delta);
          break;
        case 'response.reasoning_summary_text.delta': {
          const key = `${event.item_id}:${event.summary_index}`;
          const streamedPart = beginReasoningSummaryPart(key);
          reasoningSummaryParts.set(key, `${streamedPart}${event.delta}`);
          reportReasoningSummary(event.delta);
          break;
        }
        case 'response.reasoning_summary_text.done':
          completeReasoningSummaryPart(`${event.item_id}:${event.summary_index}`, event.text);
          break;
        case 'response.reasoning_summary_part.done':
          completeReasoningSummaryPart(`${event.item_id}:${event.summary_index}`, event.part.text);
          break;
        case 'response.completed':
          response = event.response;
          break;
        case 'response.output_item.done':
          completedOutputItems.set(event.output_index, event.item);
          break;
        case 'response.incomplete':
          throw new ProviderError(
            `Response incomplete (${event.response.incomplete_details?.reason ?? 'unknown'}). Try a shorter request.`,
          );
        case 'response.failed':
          throw new ProviderError(
            `Response failed: ${event.response.error?.code ?? 'unknown'}: ${event.response.error?.message ?? 'unknown error'}`,
          );
        case 'error':
          throw new ProviderError(`API stream error: ${event.message}`);
        default:
          break;
      }
    }
    context.signal.throwIfAborted();
    if (!response) throw new ProviderError('Connection ended before the response completed.');

    const output = mergeOutputItems(response.output, completedOutputItems);
    for (const item of output) {
      if (item.type !== 'reasoning') continue;
      item.summary.forEach((part, index) => {
        completeReasoningSummaryPart(`${item.id}:${index}`, part.text);
      });
    }
    const usage = usageFrom(response.usage);
    context.trace(
      'response.completed',
      {
        terminalResponse: response,
        collectedOutput: output,
        usage,
      },
      context.round,
    );
    const canonicalOutput = output.map(item => mapToolCallNamespace(item, fromOpenAINamespace));
    const nextTurn = { ...turn, input: [...turn.input, ...toResponseInputItems(canonicalOutput)] };
    const calls = canonicalOutput.filter(
      (item): item is ResponseFunctionToolCall | ResponseCustomToolCall =>
        item.type === 'function_call' || item.type === 'custom_tool_call',
    );
    const completedText = visibleTextFrom(output);
    const completedReasoningSummary = reasoningSummaryFrom(output);
    context.trace(
      'response.interpreted',
      {
        terminalOutputTypes: response.output.map(item => item.type),
        collectedOutputTypes: output.map(item => item.type),
        streamedText,
        completedText,
        reportedReasoningSummary,
        completedReasoningSummary,
        toolCalls: calls,
      },
      context.round,
    );
    // Completed output items are authoritative. Some routes omit text deltas.
    if (completedText.startsWith(streamedText)) {
      const missingText = completedText.slice(streamedText.length);
      if (missingText) context.onText(missingText);
    }
    return {
      turn: nextTurn,
      responseId: response.id,
      usage,
      hasVisibleOutput: Boolean(streamedText.trim() || completedText.trim()),
      toolCalls: calls.map(call => ({
        id: call.call_id,
        ...(call.namespace === undefined ? {} : { namespace: call.namespace }),
        name: call.name,
        input: call.type === 'function_call' ? call.arguments : call.input,
        protocolData: call.type,
      })),
    };
  }

  /** Tool execution and human decisions can outlive a token, so authenticate every model request. */
  private async requestClient(context: AgentTurnContext): Promise<OpenAI> {
    const accessToken = await this.awaitCredentials(context.signal);
    context.trace('authentication.resolved', { accessToken: '[REDACTED]' }, context.round);
    context.signal.throwIfAborted();
    // Never mutate an injected transport's credentials: another conversation may share it.
    return (
      this.client?.withOptions({ apiKey: accessToken }) ??
      new OpenAI({
        apiKey: accessToken,
        baseURL: 'https://api.openai.com/v1',
        organization: null,
        project: null,
        maxRetries: 0,
        logLevel: 'off',
      })
    );
  }

  /** Cancel this turn's wait, not the refresh shared by other conversations. */
  private awaitCredentials(signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const abort = () => {
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      void Promise.resolve()
        .then(() => {
          signal.throwIfAborted();
          return this.token();
        })
        .then(resolve, reject)
        .finally(() => {
          signal.removeEventListener('abort', abort);
        });
    });
  }
}

/** Compatibility entry point for the currently configured OpenAI backend. */
export class OpenAIProvider extends AgentRuntime<OpenAITurn> {
  constructor(
    model: string,
    configuration: ChatConfiguration,
    token: () => Promise<string>,
    client: OpenAI | undefined,
    tools: ToolSource,
    initialState?: ChatProviderState,
    turnContexts?: TurnContextCoordinator,
    contextBudget?: (signal: AbortSignal) => Promise<OpenAIContextBudget | undefined>,
  ) {
    const registry = tools instanceof ToolRegistry ? tools : new ToolRegistry(tools.tools);
    super(
      new OpenAIModelAdapter(model, configuration, token, client, registry, contextBudget),
      configuration,
      registry,
      initialState,
      turnContexts,
    );
  }
}

const responseInputItemsSchema = z.array(z.custom<ResponseInputItem>(value => isRecord(value)));

const openAIProviderStateSchema = z
  .object({
    provider: z.literal('openai-responses'),
    version: z.literal(1),
    data: z
      .object({
        history: responseInputItemsSchema,
        compactedPrefixLength: z.number().int().nonnegative().optional(),
        compactedUserTextIndices: z.array(z.number().int().nonnegative()).optional(),
        compactedEventIds: z.array(z.string()).optional(),
      })
      .strict()
      .refine(data => {
        const prefix = data.compactedPrefixLength ?? 0;
        return (
          prefix <= data.history.length &&
          (data.compactedUserTextIndices ?? []).every(index => {
            const item = data.history[index];
            return index < prefix && item !== undefined && userString(item) !== undefined;
          })
        );
      }),
  })
  .strict();

function stateFrom(turn: OpenAIInputWindow): ChatProviderState {
  return {
    provider: 'openai-responses',
    version: 1,
    data: structuredClone({
      history: turn.input,
      ...(turn.compactedPrefixLength ? { compactedPrefixLength: turn.compactedPrefixLength } : {}),
      ...(turn.compactedUserTextIndices?.length ? { compactedUserTextIndices: turn.compactedUserTextIndices } : {}),
      ...(turn.compactedEventIds?.length ? { compactedEventIds: turn.compactedEventIds } : {}),
    }),
  };
}

function windowFrom(state: ChatProviderState): OpenAIInputWindow {
  const parsed = openAIProviderStateSchema.safeParse(state);
  if (!parsed.success) throw new ProviderError('Saved conversation state is not compatible with OpenAI Responses.');
  const { history, compactedPrefixLength, compactedUserTextIndices, compactedEventIds } = structuredClone(
    parsed.data.data,
  );
  return {
    input: history,
    ...(compactedPrefixLength ? { compactedPrefixLength } : {}),
    ...(compactedUserTextIndices ? { compactedUserTextIndices } : {}),
    ...(compactedEventIds ? { compactedEventIds } : {}),
  };
}

function toUserInput(request: ChatRequest): ResponseInputItem {
  // Human input uses a typed text part in live turns and checkpoints. Instruction envelopes and
  // legacy single-string records pass through the host history projection.
  if (request.attachments.length === 0) return { role: 'user', content: [{ type: 'input_text', text: request.text }] };
  const context = JSON.stringify({
    schema: 'glyph.workspace-context.v1',
    files: request.attachments.map(attachment => {
      const { folderListing: _listing, projectFile: _projectFile, ...source } = attachment.source ?? {};
      return {
        path: attachment.path,
        revision: attachment.revision,
        byteOrderMark: attachment.byteOrderMark,
        ...(attachment.source && { source }),
        text: attachment.text,
      };
    }),
  });
  return {
    role: 'user',
    content: [
      { type: 'input_text', text: context },
      { type: 'input_text', text: request.text },
    ],
  };
}

/** Restore transport names on replay and retain the compact endpoint's original message shapes. */
function toWireHistory(turn: OpenAIInputWindow): ResponseInputItem[] {
  return turn.input.map((item, index) =>
    mapToolCallNamespace(index < (turn.compactedPrefixLength ?? 0) ? item : toWireInput(item), toOpenAINamespace),
  );
}

function userString(item: ResponseInputItem): string | undefined {
  return (item.type === undefined || item.type === 'message') &&
    'role' in item &&
    item.role === 'user' &&
    'content' in item &&
    typeof item.content === 'string'
    ? item.content
    : undefined;
}

function typedUserText(item: ResponseInputItem): string | undefined {
  if (!('role' in item) || item.role !== 'user' || !('content' in item) || !Array.isArray(item.content))
    return undefined;
  const [part] = item.content;
  return item.content.length === 1 && part?.type === 'input_text' ? part.text : undefined;
}

/** Keep the Responses shorthand for a plain prompt at transport. The stored turn retains its typed origin. */
function toWireInput(item: ResponseInputItem): ResponseInputItem {
  if (
    item.type === undefined &&
    'role' in item &&
    item.role === 'user' &&
    Array.isArray(item.content) &&
    item.content.length === 1
  ) {
    const part = item.content[0]!;
    if (part.type === 'input_text') return { ...item, content: part.text };
  }
  return item;
}

function toInstructionContextInput(context: TurnContextEnvelope): ResponseInputItem {
  return {
    role: 'user',
    content: JSON.stringify(context),
  };
}

const USER_CONTEXT_EVENT_TYPES: ReadonlySet<unknown> = new Set(['shell_wake', 'shell_exit', 'goal_continuation']);
const AGENT_CONTEXT_EVENT_TYPES: ReadonlySet<unknown> = new Set(['agent_message', 'delegation_result']);

function contextEventRole(type: unknown): 'user' | 'assistant' | 'developer' {
  if (AGENT_CONTEXT_EVENT_TYPES.has(type)) return 'assistant';
  return USER_CONTEXT_EVENT_TYPES.has(type) ? 'user' : 'developer';
}

function toContextEventInput(event: ChatContextEvent): ResponseInputItem {
  return {
    role: contextEventRole(event.type),
    content: JSON.stringify({ schema: 'glyph.context-event.v1', event }),
  };
}

function contextEventId(item: ResponseInputItem): string | undefined {
  if (
    (item.type !== undefined && item.type !== 'message') ||
    !('role' in item) ||
    (item.role !== 'developer' && item.role !== 'user' && item.role !== 'assistant') ||
    !('content' in item) ||
    typeof item.content !== 'string'
  )
    return undefined;
  try {
    const value: unknown = JSON.parse(item.content);
    if (
      !isRecord(value) ||
      value.schema !== 'glyph.context-event.v1' ||
      !isRecord(value.event) ||
      typeof value.event.id !== 'string'
    )
      return undefined;
    if (item.role !== contextEventRole(value.event.type)) return undefined;
    return value.event.id;
  } catch {
    return undefined;
  }
}

function responseHeaders(headers: Headers): Record<string, string> {
  const sensitive = new Set(['authorization', 'proxy-authenticate', 'set-cookie', 'www-authenticate']);
  return Object.fromEntries(
    [...headers].map(([name, value]) => [name, sensitive.has(name.toLowerCase()) ? '[REDACTED]' : value]),
  );
}

function mergeOutputItems(
  terminalOutput: ResponseOutputItem[],
  streamedOutput: ReadonlyMap<number, ResponseOutputItem>,
): ResponseOutputItem[] {
  const byIndex = new Map(terminalOutput.map((item, index) => [index, item]));
  for (const [index, item] of streamedOutput) byIndex.set(index, item);
  return [...byIndex.entries()].toSorted(([left], [right]) => left - right).map(([, item]) => item);
}

function visibleTextFrom(output: ResponseOutputItem[]): string {
  return output
    .flatMap(item =>
      item.type === 'message' ? item.content.map(part => (part.type === 'output_text' ? part.text : part.refusal)) : [],
    )
    .join('');
}

function reasoningSummaryFrom(output: ResponseOutputItem[]): string {
  return output.flatMap(item => (item.type === 'reasoning' ? item.summary.map(part => part.text) : [])).join('\n\n');
}

function usageFrom(usage: Response['usage']): AgentTurnStep<OpenAITurn>['usage'] {
  if (!usage) return null;
  const {
    input_tokens: inputTokens,
    input_tokens_details: { cached_tokens: cachedInputTokens },
    output_tokens: outputTokens,
    output_tokens_details: { reasoning_tokens: reasoningTokens },
    total_tokens: totalTokens,
  } = usage;
  return { inputTokens, cachedInputTokens, outputTokens, reasoningTokens, totalTokens };
}

function toOpenAITools(tools: ToolRegistry['tools']): NamespaceTool[] {
  const namespaces = new Map<string, NamespaceTool>();
  for (const tool of tools) {
    let namespace = namespaces.get(tool.namespace);
    if (!namespace) {
      namespace = {
        type: 'namespace',
        name: toOpenAINamespace(tool.namespace),
        description: `${tool.namespace} tools supplied by the host runtime.`,
        tools: [],
      };
      namespaces.set(tool.namespace, namespace);
    }
    namespace.tools.push(
      tool.inputKind === ToolInputKind.TEXT
        ? { type: 'custom', name: tool.name, description: tool.description }
        : {
            type: 'function',
            name: tool.name,
            description: tool.description,
            strict: true,
            parameters: tool.parameters ?? {
              type: 'object',
              properties: {},
              required: [],
              additionalProperties: false,
            },
          },
    );
  }
  return [...namespaces.values()];
}

function toOpenAINamespace(namespace: string): string {
  // Escape the prefix itself so every registered namespace has a distinct transport name.
  return reservedToolNamespaces.has(namespace) || namespace.startsWith(toolNamespacePrefix)
    ? toolNamespacePrefix + namespace
    : namespace;
}

function fromOpenAINamespace(namespace: string): string {
  if (!namespace.startsWith(toolNamespacePrefix)) return namespace;
  const original = namespace.slice(toolNamespacePrefix.length);
  return toOpenAINamespace(original) === namespace ? original : namespace;
}

function mapToolCallNamespace<T extends ResponseInputItem | ResponseOutputItem>(
  item: T,
  mapNamespace: (namespace: string) => string,
): T {
  if ((item.type !== 'function_call' && item.type !== 'custom_tool_call') || typeof item.namespace !== 'string')
    return item;
  const namespace = mapNamespace(item.namespace);
  return namespace === item.namespace ? item : { ...item, namespace };
}
