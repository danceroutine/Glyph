import type { SubagentModelPreference } from '#src/chat/SubagentModelPreference.js';
import type { GlyphAccountSummary } from '#src/desktop/protocol/events/GlyphAccountSummary.js';
import type { GlyphModelSummary } from '#src/desktop/protocol/events/GlyphModelSummary.js';
import type { GlyphModeSwapPolicy } from '#src/desktop/protocol/events/GlyphModeSwap.js';
import type { GlyphFollowUpBehavior } from './GlyphFollowUpBehavior.ts';

export const OPEN_GLYPH_SETTINGS = 'glyph.openSettings';

export interface GlyphProviderSettings {
  readonly id: string;
  readonly name: string;
  readonly accounts: readonly GlyphAccountSummary[];
  readonly subagentModel?: SubagentModelPreference;
}

export interface GlyphSettingsState {
  readonly providers: readonly GlyphProviderSettings[];
  readonly canLoadModels: boolean;
  readonly maxLiveSubagents: number;
  readonly followUpBehavior: GlyphFollowUpBehavior;
  readonly modeSwitchPolicy: GlyphModeSwapPolicy;
  readonly preferIntegratedBrowser: boolean;
}

export interface GlyphSettingsActions {
  readonly loadAccountModels: (provider: string, accountId: string) => Promise<readonly GlyphModelSummary[]>;
  readonly setSubagentModel: (provider: string, model: SubagentModelPreference | undefined) => void;
  readonly setMaxLiveSubagents: (limit: number) => void;
  readonly setFollowUpBehavior: (value: GlyphFollowUpBehavior) => void;
  readonly setModeSwitchAutoApprove: (value: boolean) => void;
  readonly setModeSwitchTimeoutSeconds: (value: number) => void;
  readonly setPreferIntegratedBrowser: (value: boolean) => void;
  readonly openEditorSettings: () => void;
  readonly openConfiguration?: () => void;
  readonly openImport?: () => void;
}

export type GlyphSettingsMount = (
  container: HTMLElement,
  state: GlyphSettingsState,
  actions: GlyphSettingsActions,
) => { update(state: GlyphSettingsState): void; dispose(): void };
