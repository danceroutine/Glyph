export const OPEN_GLYPH_IMPORT = 'glyph.importConfiguration';

export type GlyphImportKind =
  'settings' | 'keybindings' | 'mcp' | 'skill' | 'extension' | 'snippet' | 'profile' | 'task' | 'prompt';
export type GlyphImportApp = 'vscode' | 'vscode-insiders' | 'copilot' | 'claude' | 'codex' | 'cursor';

export interface GlyphImportItem {
  readonly id: string;
  readonly kind: GlyphImportKind;
  readonly label: string;
  readonly detail?: string;
  readonly icon?: string;
  readonly choices?: readonly GlyphImportChoice[];
}

export interface GlyphImportChoice {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
}

export interface GlyphImportSelection {
  readonly id: string;
  readonly choices?: readonly string[];
}

export interface GlyphImportGroup {
  readonly id: string;
  readonly label: string;
  readonly items: readonly GlyphImportItem[];
  readonly notes: readonly string[];
}

export interface GlyphImportSource extends GlyphImportGroup {
  readonly app: GlyphImportApp;
  readonly profiles?: readonly GlyphImportGroup[];
}

export interface GlyphImportResult {
  readonly id: string;
  readonly label: string;
  readonly status: 'imported' | 'queued' | 'skipped' | 'failed';
  readonly detail?: string;
}

export interface GlyphImportActions {
  readonly scan: () => Promise<readonly GlyphImportSource[]>;
  readonly apply: (
    selection: readonly GlyphImportSelection[],
    allowNativePrompts: () => void,
  ) => Promise<readonly GlyphImportResult[]>;
  readonly close: () => void;
}

export type GlyphImportMount = (container: HTMLElement, actions: GlyphImportActions) => { dispose(): void };
