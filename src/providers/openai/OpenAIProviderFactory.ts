import type OpenAI from 'openai';
import type { ChatProviderFactory } from '#src/chat/ChatProviderFactory.js';
import type { ChatProviderState } from '#src/chat/ChatProviderState.js';
import type { ConfigurationProvider } from '#src/configuration/ConfigurationProvider.js';
import { ProjectAgentInstructions } from '#src/project/prompts/ProjectAgentInstructions.js';
import type { ToolSource } from '#src/tools/ToolSource.js';
import { OpenAIProvider } from './OpenAIProvider.ts';
import type { TurnContextCoordinator } from '#src/context/turns/TurnContextCoordinator.js';
import type { OpenAIContextBudget } from './OpenAIModelCatalog.ts';

/** Account-bound services for a model adapter, resolved against current credentials. */
export interface OpenAIProviderAccess {
  readonly token: () => Promise<string>;
  readonly contextBudget: (signal: AbortSignal) => Promise<OpenAIContextBudget | undefined>;
}

export class OpenAIProviderFactory implements ChatProviderFactory<OpenAIProviderAccess> {
  constructor(
    private readonly configuration: ConfigurationProvider,
    private readonly tools: ToolSource,
    private readonly client?: OpenAI,
    private readonly turnContexts?: TurnContextCoordinator,
  ) {}

  create(model: string, access: OpenAIProviderAccess, state?: ChatProviderState): OpenAIProvider {
    return new OpenAIProvider(
      model,
      {
        ...this.configuration.chat,
        instructions: new ProjectAgentInstructions(this.configuration.chat.instructions).render(),
      },
      access.token,
      this.client,
      this.tools,
      state,
      this.turnContexts,
      access.contextBudget,
    );
  }
}
