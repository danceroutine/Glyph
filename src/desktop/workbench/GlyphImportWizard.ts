export const OPEN_GLYPH_IMPORT = 'glyph.importConfiguration';

export type GlyphImportKind = 'settings' | 'keybindings' | 'mcp' | 'skill' | 'extension' | 'snippet' | 'profile';
export type GlyphImportApp = 'vscode' | 'vscode-insiders' | 'copilot' | 'claude' | 'codex' | 'cursor';

export interface GlyphImportItem {
  readonly id: string;
  readonly kind: GlyphImportKind;
  readonly label: string;
  readonly detail?: string;
  readonly icon?: string;
}

export interface GlyphImportSource {
  readonly id: string;
  readonly app: GlyphImportApp;
  readonly label: string;
  readonly items: readonly GlyphImportItem[];
  readonly notes: readonly string[];
}

export interface GlyphImportResult {
  readonly id: string;
  readonly label: string;
  readonly status: 'imported' | 'skipped' | 'failed';
  readonly detail?: string;
}

export interface GlyphImportActions {
  readonly scan: () => Promise<readonly GlyphImportSource[]>;
  readonly apply: (ids: readonly string[], allowNativePrompts: () => void) => Promise<readonly GlyphImportResult[]>;
  readonly close: () => void;
}

export type GlyphImportMount = (container: HTMLElement, actions: GlyphImportActions) => { dispose(): void };
