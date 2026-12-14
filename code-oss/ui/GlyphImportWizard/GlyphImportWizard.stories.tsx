import type { Meta, StoryObj } from '@storybook/preact-vite';
import { useMemo, useState } from 'preact/hooks';
import { userEvent, within } from 'storybook/test';
import { Button } from '#code-oss/ui/Button/Button.tsx';
import type { GlyphImportActions, GlyphImportSource } from '#src/desktop/workbench/GlyphImportWizard.js';
import { WiredGlyphImportWizard } from './GlyphImportWizard.wired.tsx';
import claudeIcon from './icons/claude.png';
import codexIcon from './icons/codex.png';
import copilotIcon from './icons/copilot.png';
import todoTreeIcon from './icons/todo-tree.png';

const vscodeExtensions = [
  { label: 'gruntfuggly.todo-tree', icon: todoTreeIcon },
  { label: 'esbenp.prettier-vscode' },
  { label: 'dbaeumer.vscode-eslint' },
  { label: 'github.copilot-chat', icon: copilotIcon },
  { label: 'anthropic.claude-code', icon: claudeIcon },
  { label: 'openai.chatgpt', icon: codexIcon },
  { label: 'ms-python.python' },
  { label: 'ms-toolsai.jupyter' },
  { label: 'eamodio.gitlens' },
  { label: 'redhat.vscode-yaml' },
  { label: 'rust-lang.rust-analyzer' },
].map(item => ({ id: `vscode/extension/${item.label}`, kind: 'extension' as const, ...item }));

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
      ...vscodeExtensions,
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
    items: [{ id: 'copilot/extension', kind: 'extension', label: 'github.copilot-chat', icon: copilotIcon }],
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
export const ExtensionPicker: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('checkbox', { name: 'Visual Studio Code' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Review selection' }));
    await userEvent.click(canvas.getByRole('button', { name: `Extensions 0 of ${vscodeExtensions.length} selected` }));
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Import esbenp.prettier-vscode' }));
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Import github.copilot-chat' }));
  },
};
export const NoSources: Story = { args: { scenario: 'empty' } };
export const Scanning: Story = { args: { scenario: 'scanning' } };
export const ScanError: Story = { args: { scenario: 'scan-error' } };
export const PartialImport: Story = { args: { scenario: 'partial' } };
