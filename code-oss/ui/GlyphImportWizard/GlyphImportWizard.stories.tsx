import type { Meta, StoryObj } from '@storybook/preact-vite';
import { useMemo, useState } from 'preact/hooks';
import { Button } from '#code-oss/ui/Button/Button.tsx';
import type { GlyphImportActions, GlyphImportSource } from '#src/desktop/workbench/GlyphImportWizard.js';
import { WiredGlyphImportWizard } from './GlyphImportWizard.wired.tsx';

const sources: readonly GlyphImportSource[] = [
  {
    id: 'vscode',
    app: 'vscode',
    label: 'Visual Studio Code',
    notes: [],
    items: [
      { id: 'vscode/settings', kind: 'settings', label: 'Editor settings', detail: '34 compatible settings' },
      { id: 'vscode/keybindings', kind: 'keybindings', label: 'Keyboard shortcuts', detail: '12 shortcuts' },
      { id: 'vscode/snippet', kind: 'snippet', label: 'typescript.json' },
      {
        id: 'vscode/extension',
        kind: 'extension',
        label: 'esbenp.prettier-vscode',
        detail: 'Install through Glyph’s extension registry',
      },
    ],
  },
  {
    id: 'vscode/work',
    app: 'vscode',
    label: 'Visual Studio Code · Work',
    notes: [],
    items: [
      { id: 'work/profile', kind: 'profile', label: 'Work', detail: 'Create a separate Glyph profile' },
      { id: 'work/settings', kind: 'settings', label: 'Editor settings', detail: '8 compatible settings' },
    ],
  },
  {
    id: 'copilot',
    app: 'copilot',
    label: 'GitHub Copilot',
    notes: [],
    items: [{ id: 'copilot/extension', kind: 'extension', label: 'github.copilot-chat' }],
  },
  {
    id: 'claude',
    app: 'claude',
    label: 'Claude Code',
    notes: [],
    items: [{ id: 'claude/skill', kind: 'skill', label: 'release-checklist', detail: 'User skill package' }],
  },
  {
    id: 'codex',
    app: 'codex',
    label: 'Codex',
    notes: [],
    items: [
      { id: 'codex/skill', kind: 'skill', label: 'review-diff', detail: 'User skill package' },
      { id: 'codex/mcp', kind: 'mcp', label: 'OpenAI developer docs', detail: 'Remote · developers.openai.com' },
    ],
  },
  {
    id: 'cursor',
    app: 'cursor',
    label: 'Cursor',
    notes: [],
    items: [{ id: 'cursor/mcp', kind: 'mcp', label: 'Figma', detail: 'Remote · mcp.figma.com' }],
  },
];

function Preview({ scenario }: { readonly scenario: 'all' | 'empty' | 'scanning' | 'scan-error' | 'partial' }) {
  const [open, setOpen] = useState(true);
  const actions = useMemo<GlyphImportActions>(
    () => ({
      scan: async () => {
        if (scenario === 'scanning') return new Promise(() => {});
        if (scenario === 'scan-error') throw new Error('Fixture scan failure');
        return scenario === 'empty' ? [] : sources;
      },
      apply: async ids =>
        ids.map(id => {
          const item = sources.flatMap(source => source.items).find(choice => choice.id === id)!;
          if (scenario === 'partial' && item.kind === 'extension')
            return {
              id,
              label: item.label,
              status: 'skipped',
              detail: 'A compatible version is unavailable in the Glyph extension registry.',
            };
          if (scenario === 'partial' && item.kind === 'skill')
            return { id, label: item.label, status: 'failed', detail: 'The skill changed during review. Try again.' };
          return { id, label: item.label, status: 'imported' };
        }),
      close: () => {
        setOpen(false);
      },
    }),
    [scenario],
  );
  return (
    <div style={{ minHeight: 'calc(100vh - 42px)', padding: 16 }}>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        Open import wizard
      </Button>
      {open && <WiredGlyphImportWizard actions={actions} />}
    </div>
  );
}

const meta = { title: 'Glyph/First Launch Import', component: Preview, args: { scenario: 'all' } } satisfies Meta<
  typeof Preview
>;
export default meta;

type Story = StoryObj<typeof meta>;
export const DetectedApps: Story = {};
export const NoSources: Story = { args: { scenario: 'empty' } };
export const Scanning: Story = { args: { scenario: 'scanning' } };
export const ScanError: Story = { args: { scenario: 'scan-error' } };
export const PartialImport: Story = { args: { scenario: 'partial' } };
