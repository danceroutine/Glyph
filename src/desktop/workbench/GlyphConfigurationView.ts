import type { GlyphInstructionSource } from '../protocol/events/GlyphInstructionSource.ts';
import type { GlyphSkill } from '../protocol/events/GlyphSkill.ts';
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
