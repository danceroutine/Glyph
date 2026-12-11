import type { GlyphInstructionSource } from '#src/desktop/protocol/events/GlyphInstructionSource.js';
import type { GlyphSkill } from '#src/desktop/protocol/events/GlyphSkill.js';
import type { GlyphSkillsManagement } from './GlyphSkillsManagement.ts';

export interface GlyphConfigurationView {
  readonly skills: readonly GlyphSkill[];
  readonly sources: readonly GlyphInstructionSource[];
  readonly skillManagement?: GlyphSkillsManagement;
  readonly ruleManagement?: GlyphRuleManagement;
  readonly openSkill: (skill: GlyphSkill) => void;
  readonly openSource: (source: GlyphInstructionSource) => Promise<void>;
  readonly refreshCatalog?: (catalog: 'skills' | 'rules') => Promise<void>;
}

export interface GlyphRuleManagement {
  readonly createUserRule: (
    name: string,
    activation: NonNullable<GlyphInstructionSource['activation']>,
    condition?: string,
  ) => void | Promise<void>;
  readonly setUserRuleEnabled: (source: GlyphInstructionSource, enabled: boolean) => void | Promise<void>;
  readonly deleteUserRule: (source: GlyphInstructionSource) => void | Promise<void>;
}

export type GlyphConfigurationMount = (
  container: HTMLElement,
  view: GlyphConfigurationView,
) => { update(view: GlyphConfigurationView): void; dispose(): void };
